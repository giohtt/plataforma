import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "./bd";
import { sucursalesExclusivas } from "./alterar";
import { plazosDePrueba } from "../integracion/plazos-prueba";
import { cuentaRestringidaDePrueba, marcarRestringida } from "./catalogo-prueba";
import { cifrarContrasena } from "../../src/lib/contrasena";
import { cambiarCatalogo } from "../../src/lib/catalogo-egresos";
import { decidirGasto, entregarAnticipo } from "../../src/lib/gastos";
import { abrirTurno } from "../../src/lib/turnos";

/**
 * Varias partidas desde «Mis obligaciones» (21 dic 2026, 10:31; solo datos ficticios). Quien recibió el anticipo, sin
 * acceso, declara lo que compró y lo que puso de su bolsillo, sin ver el catálogo; Dirección general, con acceso, lo
 * clasifica sin modificar lo declarado. Varias partidas siguen bloqueadas: la solicitud con dos partidas se prepara en la
 * base apagando el bloqueo solo en esa transacción; la marca de la cuenta se simula solo en la cuenta de la prueba.
 */
const PRUEBAS = { entorno: "pruebas" as const };
const CLAVE = "frase para probar el desglose por clasificar 2026";
const MOTIVO = "Prueba ficticia de navegador: desglose por clasificar";
const id = () => randomUUID().slice(0, 6);
async function cuenta(nombre: string, rol: string, sucursal: string, general = false) {
  const correo = `pc-${randomUUID().slice(0, 8)}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena) values (${nombre}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${u.id}, ${rol}, ${sucursal}, 'Prueba de navegador')`;
  if (general) {
    await sql`insert into alcance_general (usuario_id, rol, motivo) values (${u.id}, 'direccion', 'Prueba de navegador')`;
    await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, sin_limite, motivo) values (${u.id}, 'autorizacion.gasto', true, true, 'Prueba de navegador')`;
  }
  return { id: u.id, correo };
}
async function entrar(page: Page, correo: string) {
  await page.context().clearCookies();
  await page.goto("/iniciar-sesion");
  await page.getByLabel("Correo").fill(correo);
  await page.getByLabel("Contraseña").fill(CLAVE);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page).toHaveURL(/\/$/);
}

test("declarar sin catálogo desde «Mis obligaciones» y clasificar con acceso", async ({ page }) => {
  test.setTimeout(120_000);
  const { propia: x } = await sucursalesExclusivas(sql, "PorClasificar");
  await plazosDePrueba(sql, x.id);
  const dg = await cuenta(`Dirección general PC ${id()}`, "direccion", x.id, true);
  const caja = await cuenta(`Recepción caja PC ${id()}`, "recepcion", x.id);
  const rec = await cuenta(`Recepción anticipo PC ${id()}`, "recepcion", x.id);
  const enc = await cuenta(`Encargado PC ${id()}`, "encargado", x.id);
  const { categoria: nomina, cuenta: cu } = await cuentaRestringidaDePrueba(dg.id, MOTIVO);
  // Segunda subcuenta en la cuenta de la prueba.
  const [{ codigo: codigoCuenta }] = await sql<{ codigo: string }[]>`select codigo from catalogo_cuenta where id = ${cu}`;
  const base = { accion: "crear_subcuenta", destino: codigoCuenta, nombre: "Bono ficticio", tipo: "", motivo: MOTIVO };
  const v = await cambiarCatalogo(sql, dg.id, { ...base, codigoEsperado: "", confirmar: false }, PRUEBAS);
  if (!v.ok) throw new Error(v.error);
  const r = await cambiarCatalogo(sql, dg.id, { ...base, codigoEsperado: v.previa.codigo, nombreEsperado: v.previa.nombreNuevo ?? "", confirmar: true }, PRUEBAS);
  if (!r.ok) throw new Error(r.error);
  const [{ clave: bono }] = await sql<{ clave: string }[]>`select clave from categoria_gasto where codigo = ${r.previa.codigo}`;
  const [{ nombreCuenta, codigoNomina }] = await sql<{ nombreCuenta: string; codigoNomina: string }[]>`
    select cu.nombre as "nombreCuenta", s.codigo as "codigoNomina" from categoria_gasto s join catalogo_cuenta cu on cu.id = s.cuenta_id where s.clave = ${nomina}`;
  const t = await abrirTurno(sql, caja.id, x.codigo, { bolsa: "1000.00", cajon: "0.00" }, PRUEBAS);
  if (!t.ok) throw new Error(t.error);
  const clave = await sql.begin(async (tx) => {
    await tx`alter table gasto_partida disable trigger una_partida_por_ahora`;
    const [g] = await tx<{ id: string; clave: string }[]>`insert into gasto (sucursal_id, sucursal_paga_id, solicitado_por, clave_envio, numero, clave)
                                                          values (${x.id}, ${x.id}, ${enc.id}, ${randomUUID()}, 0, '') returning id, clave`;
    await tx`insert into gasto_version (gasto_id, version, concepto, categoria, importe, proveedor, registrada_por)
             values (${g.id}, 1, 'Nómina ficticia con bono', ${nomina}, 800, ${`Proveedor secreto ${id()}`}, ${enc.id})`;
    await tx`insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta) values (${g.id}, 1, 1, ${nomina}, 500, '', '', '')`;
    await tx`insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta) values (${g.id}, 1, 2, ${bono}, 300, '', '', '')`;
    await tx`alter table gasto_partida enable trigger una_partida_por_ahora`;
    return g.clave;
  });
  expect(await decidirGasto(sql, dg.id, x.codigo, { clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
  expect(await entregarAnticipo(sql, caja.id, x.codigo, { clave, version: 1, lugar: "bolsa_visitas", recibe: rec.id }, PRUEBAS)).toEqual({ ok: true });
  await marcarRestringida(cu);
  await sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, todas_las_sucursales, otorgado_por, motivo) values (${dg.id}, true, true, ${dg.id}, ${MOTIVO})`;
  const [{ referencia }] = await sql<{ referencia: string }[]>`
    select o.referencia from obligacion o join anticipo_gasto a on a.id = o.anticipo_id join gasto g on g.id = a.gasto_id where g.clave = ${clave}`;

  // Quien recibió el anticipo declara lo que compró, sin ver subcuentas.
  await entrar(page, rec.correo);
  await page.goto("/obligaciones");
  await page.locator(`[data-referencia='${referencia}']`).getByTestId("obligacion-confirmar-recepcion").getByRole("button").click();
  await expect(page.getByRole("status")).toContainText("Quedó confirmado que recibiste el anticipo");
  const f = page.locator(`[data-referencia='${referencia}']`).getByTestId("obligacion-comprobar");
  await f.getByLabel("Cuánto se pagó al proveedor").fill("870");
  const declaradas = f.getByTestId("obligacion-declaradas");
  await expect(declaradas).toBeVisible();
  await f.getByLabel("Qué compraste (1)").fill("Pago de la semana");
  await f.getByLabel("Importe (1)").fill("600");
  await f.getByLabel("Qué compraste (2)").fill("Bono de puntualidad");
  await f.getByLabel("Importe (2)").fill("270");
  await f.getByLabel("De tu bolsillo (2)").fill("60");
  await f.getByTestId("obligacion-excedente").getByRole("checkbox").check();
  await f.getByLabel("Tipo de comprobante").selectOption("ticket");
  await f.getByRole("button", { name: "Comprobar anticipo" }).click();
  await expect(page.getByText("Lo que pusiste de tu bolsillo, por línea, debe sumar exactamente la diferencia con el anticipo.")).toBeVisible();
  const f2 = page.locator(`[data-referencia='${referencia}']`).getByTestId("obligacion-comprobar");
  await expect(f2.getByLabel("Qué compraste (2)")).toHaveValue("Bono de puntualidad");
  await f2.getByLabel("De tu bolsillo (2)").fill("70");
  await f2.getByTestId("obligacion-excedente").getByRole("checkbox").check();
  await f2.getByLabel("Tipo de comprobante").selectOption("ticket");
  await f2.getByRole("button", { name: "Comprobar anticipo" }).click();
  await expect(page.getByRole("status")).toContainText("Anticipo comprobado");
  await expect(page.locator("main")).not.toContainText(/Sueldos ficticios|Nómina ficticia|Bono ficticio|Proveedor secreto/);

  // Dirección general, con acceso: por clasificar (ya cuenta en el total); clasifica sin modificar lo declarado.
  await entrar(page, dg.correo);
  await page.goto(`/reportes/gastos?sucursal=${x.codigo}`);
  await expect(page.locator("main")).toContainText("Desglose por clasificar (lo declaró quien recibió el anticipo)");
  await page.goto(`/sucursales/${x.codigo}/gastos/${clave}`);
  const compra = page.getByTestId("desglose-compra");
  await expect(compra).toContainText("«Pago de la semana» · por clasificar: $600.00");
  await expect(compra).toContainText("«Bono de puntualidad» · por clasificar: $270.00 · excedente $70.00");
  await expect(page.getByTestId("por-clasificar")).toBeVisible();
  // Pregunta concreta a quien lo declaró (la ve y la responde) y nota interna (no la ve).
  const q = page.getByTestId("formulario-aclarar");
  await expect(q.getByTestId("aviso-pregunta-visible")).toContainText("Este texto lo recibirá tal cual la persona que declaró");
  await expect(q.getByTestId("aviso-pregunta-visible")).toContainText("esa revisión es solo una ayuda");
  await q.getByLabel("Sobre qué línea").selectOption({ label: "«Bono de puntualidad» · $270.00" });
  await q.getByLabel("Pregunta", { exact: true }).fill("¿Los $270 corresponden solo al bono de puntualidad o incluyen otro pago?");
  await q.getByRole("button", { name: "Enviar pregunta" }).click();
  await expect(page.getByRole("status")).toContainText("Pregunta enviada a quien lo declaró");
  const n = page.getByTestId("formulario-aclarar");
  await n.getByRole("radio", { name: /Nota interna/ }).check();
  await n.getByLabel("Nota interna", { exact: true }).fill("Revisar contra la nómina de la semana (nota interna ficticia)");
  await n.getByRole("button", { name: "Guardar nota interna" }).click();
  await expect(page.getByTestId("notas-internas")).toContainText("Revisar contra la nómina de la semana");
  await entrar(page, rec.correo);
  await page.goto("/obligaciones");
  const preguntas = page.locator(`[data-referencia='${referencia}']`).getByTestId("obligacion-preguntas");
  await expect(preguntas).toContainText("Sobre: «Bono de puntualidad» · $270.00");
  await expect(preguntas).toContainText("¿Los $270 corresponden solo al bono de puntualidad o incluyen otro pago?");
  await expect(page.locator("main")).not.toContainText(/nota interna ficticia|Nómina ficticia|Bono ficticio/);
  await preguntas.getByLabel("Tu respuesta").fill("Solo el bono de puntualidad");
  await preguntas.getByRole("button", { name: "Enviar respuesta" }).click();
  await expect(page.getByRole("status")).toContainText("Tu respuesta quedó registrada");
  await expect(page.locator(`[data-referencia='${referencia}']`).getByTestId("obligacion-respuesta")).toContainText("Respondiste: «Solo el bono de puntualidad»");
  await entrar(page, dg.correo);
  await page.goto(`/sucursales/${x.codigo}/gastos/${clave}`);
  await expect(page.getByTestId("preguntas-desglose")).toContainText("Respuesta: «Solo el bono de puntualidad»");
  const c = page.getByTestId("formulario-clasificar");
  await c.getByLabel(/«Pago de la semana»/).selectOption({ label: `${codigoNomina} · ${nombreCuenta} › Nómina ficticia` });
  await c.getByLabel(/«Bono de puntualidad»/).selectOption({ label: `${r.previa.codigo} · ${nombreCuenta} › Bono ficticio` });
  await c.getByRole("button", { name: "Guardar clasificación" }).click();
  await expect(page.getByRole("status")).toContainText("Clasificación guardada");
  await expect(page.getByTestId("por-clasificar")).toHaveCount(0);
  await expect(page.getByTestId("desglose-compra")).toContainText("«Pago de la semana» · ");
  await expect(page.getByTestId("desglose-compra")).toContainText("Nómina ficticia: $600.00");
  await expect(page.getByTestId("desglose-pagado")).toContainText("Nómina ficticia: $600.00");
  await expect(page.getByTestId("desglose-pagado")).toContainText("Bono ficticio: $200.00");
  await expect(page.getByTestId("variacion").first()).toContainText("solicitado $500.00 (variación +$100.00)");
  await expect(page.getByTestId("formulario-clasificar")).toHaveCount(0);
});

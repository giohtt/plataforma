import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "./bd";
import { sucursalesExclusivas } from "./alterar";
import { plazosDePrueba } from "../integracion/plazos-prueba";
import { cuentaRestringidaDePrueba, marcarRestringida } from "./catalogo-prueba";
import { cifrarContrasena } from "../../src/lib/contrasena";
import { entregaEnCurso, recibirTurno, registrarEntrega } from "../../src/lib/entregas";
import { decidirGasto, entregarAnticipo, solicitarGasto } from "../../src/lib/gastos";
import { abrirTurno, estadoTurno } from "../../src/lib/turnos";

/**
 * «Mis obligaciones» (8 dic 2026, 15:22; solo datos ficticios): quien recibió un anticipo de un egreso restringido sin
 * acceso lo confirma y lo comprueba; la responsable vigente recibe el cambio en partes; tras el relevo, la pantalla
 * abierta ya no permite recibirlo. Ninguna pantalla muestra el egreso. La marca se simula solo en una cuenta del
 * catálogo creada para la prueba, con una sucursal exclusiva.
 */
const PRUEBAS = { entorno: "pruebas" as const };
const NADIE = { hubo: false as const };
const CLAVE = "frase para probar mis obligaciones 2026";
const MOTIVO = "Prueba ficticia de navegador: obligaciones";
const id = () => randomUUID().slice(0, 6);

async function cuenta(nombre: string, rol: string, sucursal: string, general = false) {
  const correo = `ob-${randomUUID().slice(0, 8)}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena) values (${nombre}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${u.id}, ${rol}, ${sucursal}, 'Prueba de navegador')`;
  if (general) {
    await sql`insert into alcance_general (usuario_id, rol, motivo) values (${u.id}, 'direccion', 'Prueba de navegador')`;
    await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, sin_limite, motivo) values (${u.id}, 'autorizacion.gasto', true, true, 'Prueba de navegador')`;
  }
  return { id: u.id, correo, nombre };
}
async function entrar(page: Page, correo: string) {
  await page.context().clearCookies();
  await page.goto("/iniciar-sesion");
  await page.getByLabel("Correo").fill(correo);
  await page.getByLabel("Contraseña").fill(CLAVE);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page).toHaveURL(/\/$/);
}

test("anticipo de un egreso restringido sin acceso: confirmar, comprobar, devolver en partes y relevo con la pantalla abierta", async ({ page }) => {
  test.setTimeout(120_000);
  const { propia: x } = await sucursalesExclusivas(sql, "Obligaciones");
  await plazosDePrueba(sql, x.id);
  const dg = await cuenta(`Dirección general OB ${id()}`, "direccion", x.id, true);
  const caja = await cuenta(`Recepción caja OB ${id()}`, "recepcion", x.id);
  const relevo = await cuenta(`Recepción relevo OB ${id()}`, "recepcion", x.id);
  const rec = await cuenta(`Recepción anticipo OB ${id()}`, "recepcion", x.id);
  const enc = await cuenta(`Encargado OB ${id()}`, "encargado", x.id);
  const { categoria, cuenta: cu } = await cuentaRestringidaDePrueba(dg.id, MOTIVO);
  const t = await abrirTurno(sql, caja.id, x.codigo, { bolsa: "1000.00", cajon: "0.00" }, PRUEBAS);
  if (!t.ok) throw new Error(t.error);
  const s = await solicitarGasto(sql, enc.id, x.codigo, { concepto: "Nómina ficticia en anticipo", categoria, importe: "100", proveedor: "Proveedor secreto", nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
  if (!s.ok) throw new Error(s.error);
  expect(await decidirGasto(sql, dg.id, x.codigo, { clave: s.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
  expect(await entregarAnticipo(sql, caja.id, x.codigo, { clave: s.clave, version: 1, lugar: "bolsa_visitas", recibe: rec.id }, PRUEBAS)).toEqual({ ok: true });
  await marcarRestringida(cu);
  const [{ referencia }] = await sql<{ referencia: string }[]>`
    select o.referencia from obligacion o join anticipo_gasto a on a.id = o.anticipo_id join gasto g on g.id = a.gasto_id where g.clave = ${s.clave}`;
  const sinDatos = async (p: Page) => {
    await expect(p.locator("main")).not.toContainText(s.clave);
    await expect(p.locator("main")).not.toContainText(/Nómina ficticia|Sueldos ficticios|Proveedor secreto/);
  };

  // Quien recibió el anticipo: aviso en Inicio, su tarjeta sin datos del egreso; el gasto no lo encuentra.
  await entrar(page, rec.correo);
  await expect(page.getByTestId("mis-obligaciones")).toContainText("Mis obligaciones (1)");
  await page.getByTestId("mis-obligaciones").getByRole("link").click();
  const tarjeta = page.locator(`[data-referencia='${referencia}']`);
  await expect(tarjeta.getByTestId("referencia-obligacion")).toHaveText(referencia);
  await sinDatos(page);
  const gasto = await page.context().newPage();
  await gasto.goto(`/sucursales/${x.codigo}/gastos/${s.clave}`);
  await expect(gasto.getByRole("heading", { name: "No encontrada" })).toBeVisible();
  await gasto.close();
  await tarjeta.getByTestId("obligacion-confirmar-recepcion").getByRole("button").click();
  await expect(page.getByRole("status")).toContainText("Quedó confirmado que recibiste el anticipo");
  const f = page.locator(`[data-referencia='${referencia}']`).getByTestId("obligacion-comprobar");
  await f.getByLabel("Cuánto se pagó al proveedor").fill("70");
  await expect(f.getByTestId("obligacion-diferencia")).toContainText("Sobran $30.00");
  await f.getByLabel("Tipo de comprobante").selectOption("ticket");
  await f.getByRole("button", { name: "Comprobar anticipo" }).click();
  await expect(page.getByRole("status")).toContainText("El cambio queda por devolver");
  await expect(page.locator(`[data-referencia='${referencia}']`).getByTestId("obligacion-pendiente")).toHaveText("$30.00");
  await sinDatos(page);
  // Declarar que sobra no registra ninguna entrada a caja.
  expect(await sql`select 1 from movimiento_efectivo where tipo = 'entrada_cambio_anticipo' and turno_id = ${t.turnoId}`).toHaveLength(0);

  // La responsable vigente: ve quién lo entrega y recibe una parte; un doble envío no duplica la entrada.
  await entrar(page, caja.correo);
  await page.goto("/obligaciones");
  const c = page.locator(`[data-referencia='${referencia}']`);
  await expect(c.getByTestId("obligacion-entrega")).toHaveText(rec.nombre);
  await sinDatos(page);
  await c.getByLabel(/Cuánto contaste/).fill("10");
  await c.getByRole("button", { name: "Recibir cambio" }).dblclick();
  await expect(page.getByRole("status")).toContainText("Cambio recibido");
  const entradas = async () => (await sql<{ n: number; s: string }[]>`
    select count(*)::int as n, coalesce(sum(importe), 0)::numeric(12, 2)::text as s from movimiento_efectivo where tipo = 'entrada_cambio_anticipo' and turno_id = ${t.turnoId}`)[0];
  expect(await entradas()).toEqual({ n: 1, s: "10.00" });
  await expect(page.locator(`[data-referencia='${referencia}']`).getByTestId("obligacion-pendiente")).toHaveText("$20.00");

  // Relevo mientras la pantalla sigue abierta: ya no puede recibir; nada entra a caja.
  const esperado = (await estadoTurno(sql, caja.id, x.codigo))!.turno!.lugares.find((l) => l.tipo === "bolsa_visitas")!.esperado!;
  const ent = await registrarEntrega(sql, caja.id, x.codigo, { turnoId: t.turnoId, conteo: { bolsa: esperado, cajon: "0" }, recibe: relevo.id, nota: "", apoyo: NADIE }, PRUEBAS);
  if (!ent.ok) throw new Error(ent.error);
  const enCurso = (await entregaEnCurso(sql, t.turnoId))!;
  const r = await recibirTurno(sql, relevo.id, x.codigo, { entregaId: enCurso.id, version: enCurso.version, conteo: { bolsa: esperado, cajon: "0" }, aclaracion: "", apoyo: NADIE }, PRUEBAS);
  if (!r.ok) throw new Error(JSON.stringify(r));
  const c2 = page.locator(`[data-referencia='${referencia}']`);
  await c2.getByLabel(/Cuánto contaste/).fill("20");
  await c2.getByRole("button", { name: "Recibir cambio" }).click();
  await expect(page.locator("p.aviso-error[role=alert]")).toContainText("ya no está pendiente para ti");
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from anticipo_cambio c join anticipo_gasto a on a.id = c.anticipo_id join gasto g on g.id = a.gasto_id where g.clave = ${s.clave}`;
  expect(n).toBe(1);
  await page.reload();
  await expect(page.getByTestId("sin-obligaciones")).toBeVisible();

  // Quien recibió el turno sí la ve y la termina.
  await entrar(page, relevo.correo);
  await page.goto("/obligaciones");
  const c3 = page.locator(`[data-referencia='${referencia}']`);
  await c3.getByLabel(/Cuánto contaste/).fill("20");
  await c3.getByRole("button", { name: "Recibir cambio" }).click();
  await expect(page.getByRole("status")).toContainText("Cambio recibido");
  await expect(page.getByTestId("sin-obligaciones")).toBeVisible();

  // Dirección con acceso ve la relación con la referencia en el detalle del gasto.
  await sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, todas_las_sucursales, otorgado_por, motivo) values (${dg.id}, true, true, ${dg.id}, ${MOTIVO})`;
  await entrar(page, dg.correo);
  await page.goto(`/sucursales/${x.codigo}/gastos/${s.clave}`);
  await expect(page.getByTestId("referencias-obligacion")).toContainText(`${referencia} (anticipo)`);
});

test("excedente sin acceso al egreso: confirma la diferencia exacta, espera la autorización y registra su pago con dinero personal", async ({ page }) => {
  test.setTimeout(120_000);
  const { propia: x } = await sucursalesExclusivas(sql, "Excedente");
  await plazosDePrueba(sql, x.id);
  const dg = await cuenta(`Dirección general EX ${id()}`, "direccion", x.id, true);
  const caja = await cuenta(`Recepción caja EX ${id()}`, "recepcion", x.id);
  const rec = await cuenta(`Recepción anticipo EX ${id()}`, "recepcion", x.id);
  const enc = await cuenta(`Encargado EX ${id()}`, "encargado", x.id);
  const { categoria, cuenta: cu } = await cuentaRestringidaDePrueba(dg.id, MOTIVO);
  const t = await abrirTurno(sql, caja.id, x.codigo, { bolsa: "1000.00", cajon: "0.00" }, PRUEBAS);
  if (!t.ok) throw new Error(t.error);
  const s = await solicitarGasto(sql, enc.id, x.codigo, { concepto: "Nómina ficticia con excedente", categoria, importe: "100", proveedor: "Proveedor secreto", nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
  if (!s.ok) throw new Error(s.error);
  expect(await decidirGasto(sql, dg.id, x.codigo, { clave: s.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
  expect(await entregarAnticipo(sql, caja.id, x.codigo, { clave: s.clave, version: 1, lugar: "bolsa_visitas", recibe: rec.id }, PRUEBAS)).toEqual({ ok: true });
  await marcarRestringida(cu);
  const [{ referencia, raiz }] = await sql<{ referencia: string; raiz: string }[]>`
    select o.referencia, g.id as raiz from obligacion o join anticipo_gasto a on a.id = o.anticipo_id join gasto g on g.id = a.gasto_id where g.clave = ${s.clave}`;

  await entrar(page, rec.correo);
  await page.goto("/obligaciones");
  await page.locator(`[data-referencia='${referencia}']`).getByTestId("obligacion-confirmar-recepcion").getByRole("button").click();
  await expect(page.getByRole("status")).toContainText("Quedó confirmado");
  const f = page.locator(`[data-referencia='${referencia}']`).getByTestId("obligacion-comprobar");
  await f.getByLabel("Cuánto se pagó al proveedor").fill("170");
  await f.getByLabel("Tipo de comprobante").selectOption("nota");
  // Sin confirmar la diferencia no se registra nada.
  await f.getByRole("button", { name: "Comprobar anticipo" }).click();
  await expect(page.getByText("Confirma la diferencia exacta que cubriste con dinero personal.")).toBeVisible();
  const f2 = page.locator(`[data-referencia='${referencia}']`).getByTestId("obligacion-comprobar");
  await f2.getByLabel("Cuánto se pagó al proveedor").fill("170");
  await f2.getByLabel("Tipo de comprobante").selectOption("nota");
  await f2.getByLabel("Estos $70.00 los cubrí con dinero personal").check();
  await f2.getByRole("button", { name: "Comprobar anticipo" }).click();
  await expect(page.getByRole("status")).toContainText("quedó pedida como otra solicitud de la misma compra");
  await expect(page.locator(`[data-referencia='${referencia}']`).getByTestId("obligacion-excedente-por-autorizar")).toContainText("$70.00");
  await expect(page.locator("main")).not.toContainText(/Nómina ficticia|Proveedor secreto/);
  await expect(page.locator("main")).not.toContainText(s.clave);
  const [ex] = await sql<{ clave: string }[]>`select clave from gasto where compra_de = ${raiz}`;
  expect(ex).toBeTruthy();
  // Lo autoriza quien tiene acceso y facultad; después, quien puso el dinero registra el pago.
  await sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, todas_las_sucursales, otorgado_por, motivo) values (${dg.id}, true, true, ${dg.id}, ${MOTIVO})`;
  expect(await decidirGasto(sql, dg.id, x.codigo, { clave: ex.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
  await page.reload();
  await page.locator(`[data-referencia='${referencia}']`).getByTestId("obligacion-registrar-excedente").getByRole("button", { name: "Registro que pagué $70.00 con dinero personal" }).click();
  await expect(page.getByRole("status")).toContainText("Quedó registrado que pagaste el excedente con dinero personal");
  const pagos = await sql<{ origen: string; importe: string; pagado_por: string }[]>`
    select p.origen, p.importe::text, p.pagado_por from pago_gasto p join gasto g on g.id = p.gasto_id where g.id = ${raiz} or g.compra_de = ${raiz} order by p.importe`;
  expect(pagos).toEqual([{ origen: "dinero_personal", importe: "70.00", pagado_por: rec.id }, { origen: "anticipo", importe: "100.00", pagado_por: rec.id }]);
});

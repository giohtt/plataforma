import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "./bd";
import { sucursalesExclusivas } from "./alterar";
import { plazosDePrueba } from "../integracion/plazos-prueba";
import { cifrarContrasena } from "../../src/lib/contrasena";
import { confirmarAnticipo, decidirGasto, entregarAnticipo, registrarPago } from "../../src/lib/gastos";
import { abrirTurno } from "../../src/lib/turnos";

/**
 * Circuito completo con varias partidas desde las pantallas (PR 6, desbloqueo; solo datos ficticios): solicitud con dos
 * subcuentas, corrección que conserva la versión anterior, autorización, anticipo comprobado con la parte del excedente
 * por línea, excedente autorizado después y pagado con dinero personal, y reporte con cada importe una sola vez.
 */
const PRUEBAS = { entorno: "pruebas" as const };
const CLAVE = "frase para probar el circuito con partidas 2026";
const id = () => randomUUID().slice(0, 6);
async function cuenta(nombre: string, rol: string, sucursal: string, general = false) {
  const correo = `cp-${randomUUID().slice(0, 8)}@prueba.fitnessland.invalid`;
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

test("circuito completo con varias partidas desde las pantallas", async ({ page }) => {
  test.setTimeout(150_000);
  const { propia: x } = await sucursalesExclusivas(sql, "Circuito");
  await plazosDePrueba(sql, x.id);
  const dg = await cuenta(`Dirección general CP ${id()}`, "direccion", x.id, true);
  const enc = await cuenta(`Encargado CP ${id()}`, "encargado", x.id);
  const caja = await cuenta(`Recepción caja CP ${id()}`, "recepcion", x.id);
  const rec = await cuenta(`Recepción anticipo CP ${id()}`, "recepcion", x.id);
  const t = await abrirTurno(sql, caja.id, x.codigo, { bolsa: "2000.00", cajon: "0.00" }, PRUEBAS);
  if (!t.ok) throw new Error(t.error);

  // Solicitud con dos subcuentas: el importe es la suma.
  await entrar(page, enc.correo);
  await page.goto(`/sucursales/${x.codigo}/gastos`);
  await page.getByTestId("abrir-solicitud").click();
  const s = page.getByTestId("formulario-solicitud");
  await s.getByLabel("Qué se va a comprar o pagar").fill("Insumos ficticios de limpieza y papelería");
  await s.getByTestId("dividir-partidas").click();
  await s.getByLabel("Subcuenta (1)").selectOption({ label: "Limpieza (de prueba)" });
  await s.getByLabel("Importe (1)").fill("500");
  await s.getByLabel("Subcuenta (2)").selectOption({ label: "Papelería (de prueba)" });
  await s.getByLabel("Importe (2)").fill("300");
  await expect(s.getByTestId("total-partidas")).toContainText("$800.00");
  await s.getByLabel("Proveedor o a quién se paga (opcional)").fill(`Proveedor ficticio ${id()}`);
  await s.getByRole("button", { name: "Enviar solicitud" }).click();
  await expect(page.getByRole("status")).toContainText("Solicitud registrada");
  await expect(page.getByTestId("importe-gasto")).toHaveText("$800.00");
  await expect(page.getByTestId("partidas-solicitadas")).toContainText("Limpieza (de prueba): $500.00");
  const clave = page.url().split("/").pop()!.split("?")[0];

  // Corrección: versión nueva con sus partidas; la anterior se conserva.
  await page.getByTestId("abrir-correccion").click();
  const c = page.getByTestId("formulario-correccion");
  await expect(c.getByTestId("partidas")).toBeVisible();
  await c.getByLabel("Importe (1)").fill("550");
  await expect(c.getByTestId("total-partidas")).toContainText("$850.00");
  await c.getByLabel("Motivo de la corrección (obligatorio)").fill("Subió el precio del limpiador (ficticio)");
  await c.getByRole("button", { name: "Guardar corrección" }).click();
  await expect(page.getByRole("status")).toContainText("Corrección guardada como versión nueva");
  await expect(page.getByTestId("partidas-version")).toHaveCount(2);
  await expect(page.getByTestId("partidas-version").first()).toContainText("Limpieza (de prueba): $500.00");
  await expect(page.getByTestId("partidas-version").last()).toContainText("Limpieza (de prueba): $550.00");

  // Autorización por la compra completa.
  await entrar(page, dg.correo);
  await page.goto(`/sucursales/${x.codigo}/gastos/${clave}`);
  await page.getByTestId("formulario-decision").getByRole("button", { name: "Autorizar" }).click();
  await expect(page.getByRole("status")).toContainText("Autoriz");

  // Anticipo de $850; costó $880: la parte del excedente de cada línea suma $30.
  expect(await entregarAnticipo(sql, caja.id, x.codigo, { clave, version: 2, lugar: "bolsa_visitas", recibe: rec.id }, PRUEBAS)).toEqual({ ok: true });
  expect(await confirmarAnticipo(sql, rec.id, x.codigo, { clave }, PRUEBAS)).toEqual({ ok: true });
  await entrar(page, rec.correo);
  await page.goto(`/sucursales/${x.codigo}/gastos/${clave}`);
  const a = page.getByTestId("formulario-comprobar-anticipo");
  await a.getByLabel("Cuánto se pagó al proveedor").fill("880");
  await expect(a.getByTestId("desglose-indicacion")).toContainText("exactamente $30.00");
  await a.getByTestId("desglose-partida-1").fill("580");
  await a.getByTestId("desglose-excedente-1").fill("30");
  await a.getByTestId("desglose-partida-2").fill("300");
  await a.getByLabel("Tipo de comprobante").selectOption("nota");
  await a.getByRole("button", { name: "Comprobar anticipo" }).click();
  await expect(page.getByRole("status")).toContainText("Se pidió autorización por el excedente");
  await expect(page.getByTestId("desglose-compra")).toContainText("Limpieza (de prueba): $580.00 · excedente $30.00");
  const [{ exc }] = await sql<{ exc: string }[]>`
    select e.clave as exc from anticipo_comprobado k join anticipo_gasto an on an.id = k.anticipo_id join gasto g on g.id = an.gasto_id
    join gasto e on e.id = k.excedente_gasto_id where g.clave = ${clave}`;

  // El excedente se autoriza después y se registra su pago con dinero personal (sus partidas reales).
  expect(await decidirGasto(sql, dg.id, x.codigo, { clave: exc, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
  expect(await registrarPago(sql, rec.id, x.codigo, { clave: exc, version: 1, origen: "dinero_personal", importe: "30", aQuien: "", pagadoEl: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date()),
                                                        cuenta: "", referencia: "", tipo: "nota", folio: "", motivoSin: "" }, PRUEBAS)).toEqual({ ok: true });

  // Reporte: $850 del anticipo y $30 del excedente, una sola vez.
  await entrar(page, dg.correo);
  await page.goto(`/reportes/gastos?sucursal=${x.codigo}`);
  await expect(page.getByTestId("total-gastado")).toHaveText("$880.00");
  await page.goto(`/sucursales/${x.codigo}/gastos/${exc}`);
  await expect(page.getByTestId("ruta-partida")).toContainText("Limpieza (de prueba)");
  await expect(page.getByTestId("importe-pagado")).toHaveText("$30.00");
});

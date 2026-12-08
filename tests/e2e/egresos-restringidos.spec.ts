import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import ExcelJS from "exceljs";
import { sql } from "./bd";
import { sucursalesExclusivas } from "./alterar";
import { cuentaRestringidaDePrueba, marcarRestringida } from "./catalogo-prueba";
import { cifrarContrasena } from "../../src/lib/contrasena";
import { registrarGastoPagado } from "../../src/lib/gastos";

/**
 * Egresos restringidos, PR 4b-1 (8 dic 2026, 13:27 y 14:26; solo datos ficticios): recorridos en el navegador de
 * acceso parcial y de revocación con una pantalla ya abierta. Marcar cuentas sigue bloqueado en la base: aquí la marca
 * se simula saltándose los disparadores, solo en una cuenta del catálogo creada para cada prueba, con sucursales
 * exclusivas de la prueba.
 */
const PRUEBAS = { entorno: "pruebas" as const };
const CLAVE = "frase para probar egresos restringidos 2026";
const MOTIVO = "Prueba ficticia de navegador: egresos restringidos";
const id = () => randomUUID().slice(0, 6);
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());

async function cuenta(nombre: string, asignaciones: [string, string][], general: boolean) {
  const correo = `er-${randomUUID().slice(0, 8)}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena) values (${nombre}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  for (const [rol, s] of asignaciones) await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${u.id}, ${rol}, ${s}, 'Prueba de navegador')`;
  if (general) await sql`insert into alcance_general (usuario_id, rol, motivo) values (${u.id}, 'direccion', 'Prueba de navegador')`;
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
async function cuentaRestringida(dg: string) {
  const r = await cuentaRestringidaDePrueba(dg, MOTIVO);
  await marcarRestringida(r.cuenta);
  return r;
}
async function pagado(u: string, codigo: string, categoria: string, concepto: string, pagaId = "") {
  const r = await registrarGastoPagado(sql, u, codigo, {
    concepto, categoria, importe: "120", proveedor: "", nota: "", pagaId, origen: "dinero_personal", pagadoPor: u, pagadoEl: hoy(), turno: "",
    aQuien: "", cuenta: "", referencia: "", motivoPagado: "Prueba ficticia: urgente", tipo: "sin", folio: "", motivoSin: "Prueba ficticia: no dieron ticket", envio: randomUUID(),
  }, PRUEBAS);
  if (!r.ok) throw new Error(r.error);
  return r.clave;
}
const otorgar = async (usuario: string, por: string, cuentas: string[] | null, sucursales: string[] | null) => (await sql<{ id: string }[]>`
  insert into acceso_restringido (usuario_id, todas_las_cuentas, cuentas, todas_las_sucursales, sucursales, otorgado_por, motivo)
  values (${usuario}, ${cuentas === null}, ${cuentas ?? []}, ${sucursales === null}, ${sucursales ?? []}, ${por}, ${MOTIVO}) returning id`)[0].id;

test("acceso parcial: con acceso solo en la sucursal beneficiada no ve lo que paga otra; ni la lista, el detalle ni el reporte lo revelan", async ({ page }) => {
  test.setTimeout(90_000);
  const { propia: x, ajena: y } = await sucursalesExclusivas(sql, "Restringidos");
  const dg = await cuenta(`Dirección general ER ${id()}`, [["direccion", x.id]], true);
  const { cuenta: c, categoria } = await cuentaRestringida(dg.id);
  await otorgar(dg.id, dg.id, null, null);
  const propio = await pagado(dg.id, x.codigo, categoria, "Nómina ficticia de la sucursal");
  const otraPaga = await pagado(dg.id, x.codigo, categoria, "Nómina ficticia que paga otra sucursal", y.id);
  const normal = await pagado(dg.id, x.codigo, "prueba_limpieza", "Cloro ficticio");
  const parcial = await cuenta(`Dirección parcial ER ${id()}`, [["direccion", x.id]], true);
  await otorgar(parcial.id, dg.id, [c], [x.id]);

  await entrar(page, parcial.correo);
  await page.goto(`/sucursales/${x.codigo}/gastos`);
  await expect(page.getByText(normal, { exact: true })).toBeVisible();
  await expect(page.getByText(propio, { exact: true })).toBeVisible();
  await expect(page.getByText(otraPaga, { exact: true })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("Nómina ficticia que paga otra sucursal");
  // Entrar directo con la clave: no encontrada (la misma respuesta que si no existiera).
  const r = await page.goto(`/sucursales/${x.codigo}/gastos/${otraPaga}`);
  expect(r?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "No encontrada" })).toBeVisible();
  await page.goto(`/sucursales/${x.codigo}/gastos/${propio}`);
  await expect(page.getByTestId("clave-gasto")).toHaveText(propio);
  // Reporte de gastos (todas sus sucursales): leyenda fija; lo de la sucursal que paga sin acceso no aparece.
  await page.goto("/reportes/gastos");
  await expect(page.getByTestId("leyenda-restringidos")).toHaveText("No incluye egresos de acceso restringido.");
  await expect(page.locator("body")).not.toContainText(otraPaga);
  await expect(page.locator("body")).not.toContainText("Nómina ficticia que paga otra sucursal");
  // Quien otorgó (acceso en todo) sí lo ve.
  await entrar(page, dg.correo);
  await page.goto(`/sucursales/${x.codigo}/gastos/${otraPaga}`);
  await expect(page.getByTestId("clave-gasto")).toHaveText(otraPaga);
});

test("revocación con la pantalla abierta: no puede actuar ni descargar lo restringido; al recargar ya no lo encuentra", async ({ page }) => {
  test.setTimeout(90_000);
  const { propia: x } = await sucursalesExclusivas(sql, "Revocación");
  const dg = await cuenta(`Dirección general ER ${id()}`, [["direccion", x.id]], true);
  const { categoria } = await cuentaRestringida(dg.id);
  await otorgar(dg.id, dg.id, null, null);
  const clave = await pagado(dg.id, x.codigo, categoria, "Nómina ficticia por revisar");
  const normal = await pagado(dg.id, x.codigo, "prueba_limpieza", "Cloro ficticio por revisar");
  const revisor = await cuenta(`Dirección revisora ER ${id()}`, [["direccion", x.id]], true);
  await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, motivo) values (${revisor.id}, 'reporte.gastos_descargar', ${x.id}, 'Prueba de navegador')`;
  const acceso = await otorgar(revisor.id, dg.id, null, null);
  const [{ gasto }] = await sql<{ gasto: string }[]>`select id as gasto from gasto where clave = ${clave}`;

  await entrar(page, revisor.correo);
  // Dos pantallas abiertas antes de quitar el acceso: el detalle (con su formulario) y el reporte (con su descarga).
  const reporte = await page.context().newPage();
  await reporte.goto(`/reportes/gastos?sucursal=${x.codigo}`);
  await expect(reporte.locator("body")).toContainText(clave);
  await page.goto(`/sucursales/${x.codigo}/gastos/${clave}`);
  const f = page.getByTestId("formulario-revision-autorizacion");
  await expect(f).toBeVisible();

  // Dirección general quita el acceso (revocación, con motivo).
  await sql`update acceso_restringido set revocado_en = now(), revocado_por = ${dg.id}, motivo_revocacion = ${MOTIVO} where id = ${acceso}`;

  // Actuar desde la pantalla abierta: no encontrada; no queda ninguna revisión.
  await f.getByLabel(/Revisado con observación · pendiente/).check();
  await f.getByLabel("Motivo (obligatorio)").fill("Prueba: revisión después de perder el acceso");
  await f.getByRole("button", { name: "Guardar revisión" }).click();
  await expect(page.getByText("No encontrada.")).toBeVisible();
  expect(await sql`select 1 from revision_gasto where gasto_id = ${gasto}`).toHaveLength(0);
  // Al recargar ya no lo encuentra.
  const r = await page.reload();
  expect(r?.status()).toBe(404);

  // Descargar desde el reporte abierto antes: el archivo no incluye lo restringido; lo demás sí.
  if (!(await reporte.getByTestId("descargar").isVisible())) await reporte.getByTestId("abrir-descarga").click();
  const d = reporte.getByTestId("descargar");
  await d.getByLabel("Excel (.xlsx)", { exact: false }).check();
  await d.getByLabel(/Con detalle/).check();
  const [descarga] = await Promise.all([reporte.waitForEvent("download"), d.getByTestId("boton-descargar").click()]);
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load((await readFile((await descarga.path())!)) as unknown as ArrayBuffer);
  const lineas: string[] = [];
  libro.eachSheet((h) => h.eachRow((fila) => lineas.push((fila.values as unknown[]).slice(1).map((v) => String(v ?? "")).join(" | "))));
  const texto = lineas.join("\n");
  expect(texto).toContain(normal);
  expect(texto).toContain("No incluye egresos de acceso restringido");
  expect(texto).not.toContain(clave);
  expect(texto).not.toContain("Nómina ficticia");
  // Y el reporte recargado tampoco lo muestra.
  await reporte.reload();
  await expect(reporte.locator("body")).not.toContainText(clave);
  await reporte.close();
});

test("Dirección general marca y desmarca una cuenta desde el catálogo: vista previa con efectos, motivo, confirmación expresa e historial", async ({ page }) => {
  test.setTimeout(120_000);
  const { propia: x } = await sucursalesExclusivas(sql, "Marcar");
  const dg = await cuenta(`Dirección general marca ${id()}`, [["direccion", x.id]], true);
  const otro = await cuenta(`Dirección sin acceso marca ${id()}`, [["direccion", x.id]], true);
  const { cuenta: c, categoria } = await cuentaRestringidaDePrueba(dg.id, MOTIVO);
  const [{ codigo }] = await sql<{ codigo: string }[]>`select codigo from catalogo_cuenta where id = ${c}`;
  const clave = await pagado(dg.id, x.codigo, categoria, "Nómina ficticia por marcar");
  await otorgar(dg.id, dg.id, [c], null);

  await entrar(page, dg.correo);
  await page.goto("/catalogo-egresos");
  const f = page.getByTestId("formulario-restringir");
  await f.locator("select[name=destino]").selectOption(codigo);
  await f.getByLabel("Motivo (obligatorio)").fill("Prueba ficticia de navegador: sueldos restringidos");
  await f.getByRole("button", { name: "Ver vista previa" }).click();
  const v = page.getByTestId("vista-previa-restringir");
  await expect(v.getByTestId("previa-restriccion")).toContainText("1 gasto(s) registrado(s)");
  await expect(v.getByTestId("previa-con-acceso")).toContainText(`Dirección general marca`);
  await expect(v.getByTestId("previa-obligaciones")).toContainText("0 obligación(es)");
  await v.getByRole("button", { name: "Confirmar y guardar" }).click();
  await expect(page.getByTestId("aviso-catalogo")).toContainText(`Cambio guardado con tu motivo (${codigo})`);
  await expect(page.locator(`tr[data-codigo='${codigo}']`).getByTestId("cuenta-restringida")).toHaveText("Restringida");
  await expect(page.getByTestId("historial-catalogo")).toContainText(`Marcó como restringida la cuenta principal ${codigo}`);

  // Quien no tiene acceso ya no lo encuentra.
  const otra = await (await page.context().browser()!.newContext()).newPage();
  await entrar(otra, otro.correo);
  await otra.goto(`/sucursales/${x.codigo}/gastos`);
  await expect(otra.locator("main")).not.toContainText(clave);

  // Desmarcar exige marcar la confirmación expresa.
  const q = page.getByTestId("formulario-quitar_restriccion");
  await q.locator("select[name=destino]").selectOption(codigo);
  await q.getByLabel("Motivo (obligatorio)").fill("Prueba ficticia de navegador: ya no es confidencial");
  await q.getByRole("button", { name: "Ver vista previa" }).click();
  const vq = page.getByTestId("vista-previa-quitar_restriccion");
  await expect(vq.getByTestId("previa-restriccion")).toContainText("volverán a verse");
  await vq.getByRole("button", { name: "Confirmar y guardar" }).click();
  await expect(page.getByText("marca que entiendes que esos egresos volverán a verse")).toBeVisible();
  const vq2 = page.getByTestId("vista-previa-quitar_restriccion");
  await vq2.getByTestId("confirmar-quitar").getByRole("checkbox").check();
  await vq2.getByRole("button", { name: "Confirmar y guardar" }).click();
  await expect(page.getByTestId("aviso-catalogo")).toContainText(`(${codigo})`);
  await expect(page.locator(`tr[data-codigo='${codigo}']`).getByTestId("cuenta-restringida")).toHaveCount(0);
  await expect(page.getByTestId("historial-catalogo")).toContainText(`Quitó la restricción de la cuenta principal ${codigo}`);
  await otra.reload();
  await expect(otra.getByText(clave, { exact: true })).toBeVisible();
  await otra.context().close();
});

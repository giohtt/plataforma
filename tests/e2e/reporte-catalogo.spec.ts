import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import ExcelJS from "exceljs";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "./bd";
import { sucursalesExclusivas } from "./alterar";
import { cambiarCatalogo } from "../../src/lib/catalogo-egresos";
import { cifrarContrasena } from "../../src/lib/contrasena";
import { decidirGasto, registrarPago, solicitarGasto } from "../../src/lib/gastos";

/**
 * Reporte por tipo, grupo, cuenta y subcuenta (PR 7; 21 dic 2026, 18:23; solo datos ficticios): comparación de dos
 * sucursales, renombre después del corte, vista «de hoy» y descargas con las sucursales que tienen permiso.
 */
const PRUEBAS = { entorno: "pruebas" as const };
const CLAVE = "frase para probar el reporte por catálogo 2026";
const MOTIVO = "Prueba ficticia de navegador del reporte por catálogo";
const id = () => randomUUID().slice(0, 6);
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
async function cuenta(nombre: string, asignaciones: [string, string][], general = false) {
  const correo = `rcat-${randomUUID().slice(0, 8)}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena) values (${nombre}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  for (const [rol, s] of asignaciones) await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${u.id}, ${rol}, ${s}, 'Prueba de navegador')`;
  if (general) {
    await sql`insert into alcance_general (usuario_id, rol, motivo) values (${u.id}, 'direccion', 'Prueba de navegador')`;
    await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, sin_limite, motivo) values (${u.id}, 'autorizacion.gasto', true, true, 'Prueba de navegador')`;
    await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, motivo) values (${u.id}, 'reporte.gastos_descargar', true, 'Prueba de navegador')`;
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

test("reporte por catálogo: dos sucursales, renombre después del corte y descargas", async ({ page }) => {
  test.setTimeout(150_000);
  const { propia: x, ajena: y } = await sucursalesExclusivas(sql, "Catálogo");
  const dg = await cuenta(`Dirección general RCat ${id()}`, [["direccion", x.id]], true);
  const adm = await cuenta(`Administración RCat ${id()}`, [["administracion", x.id], ["administracion", y.id]]);
  await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, otorgada_por, motivo) values (${adm.id}, 'reporte.gastos_descargar', ${x.id}, ${dg.id}, 'Prueba de navegador')`;
  const catalogo = async (p: { accion: string; destino?: string; nombre?: string; tipo?: string }) => {
    const base = { destino: "", nombre: "", tipo: "", motivo: MOTIVO, ...p };
    const v = await cambiarCatalogo(sql, dg.id, { ...base, codigoEsperado: "", confirmar: false }, PRUEBAS);
    if (!v.ok) throw new Error(v.error);
    const r = await cambiarCatalogo(sql, dg.id, { ...base, codigoEsperado: v.previa.codigo, nombreEsperado: v.previa.nombreNuevo ?? "", confirmar: true }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    return r.previa.codigo;
  };
  const sufijo = id();
  const grupo = await catalogo({ accion: "crear_grupo", tipo: "operativo", nombre: `Operación RCat ${sufijo}` });
  const cuentaL = await catalogo({ accion: "crear_cuenta", destino: grupo, nombre: "Limpieza RCat" });
  const utensilios = await catalogo({ accion: "crear_subcuenta", destino: cuentaL, nombre: "Utensilios RCat" });
  const jabon = await catalogo({ accion: "crear_subcuenta", destino: cuentaL, nombre: "Jabón RCat" });
  const clave = async (c: string) => (await sql<{ clave: string }[]>`select clave from categoria_gasto where codigo = ${c}`)[0].clave;
  const gasto = async (s: { codigo: string }, categoria: string, importe: string) => {
    const r = await solicitarGasto(sql, dg.id, s.codigo, { concepto: "Compra ficticia RCat", categoria, importe, proveedor: `Proveedor ${id()}`, nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    const d = await decidirGasto(sql, dg.id, s.codigo, { clave: r.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS);
    if (!d.ok) throw new Error(d.error);
    const p = await registrarPago(sql, dg.id, s.codigo, { clave: r.clave, version: 1, origen: "transferencia", importe, aQuien: "", pagadoEl: hoy(), cuenta: "Cuenta ficticia",
      referencia: `TRF-${id()}`, tipo: "ticket", folio: "", motivoSin: "" }, PRUEBAS);
    if (!p.ok) throw new Error(p.error);
  };
  await gasto(x, await clave(utensilios), "500");
  await gasto(x, await clave(jabon), "120");
  await gasto(y, await clave(utensilios), "200");
  await new Promise((r) => setTimeout(r, 50));
  const corte = new Date();
  await new Promise((r) => setTimeout(r, 50));
  // Renombre después del corte: no cambia la vista histórica ni sus archivos.
  await catalogo({ accion: "renombrar", destino: utensilios, nombre: "Utensilios renombrados RCat" });

  await entrar(page, dg.correo);
  await page.goto(`/reportes/gastos?sucursal=${x.codigo}`);
  await expect(page.getByTestId("enlace-catalogo")).toBeVisible();
  await page.goto(`/reportes/gastos/catalogo?${new URLSearchParams([["s", x.codigo], ["s", y.codigo], ["desde", hoy()], ["hasta", hoy()], ["corte", corte.toISOString()]])}`);
  const tabla = page.getByTestId("tabla-catalogo");
  const filaUt = tabla.locator(`[data-testid="nodo-subcuenta"][data-codigo="${utensilios}"]`);
  await expect(filaUt).toContainText("Utensilios RCat");
  await expect(filaUt).not.toContainText("renombrados");
  await expect(filaUt).toContainText("$500.00");
  await expect(filaUt).toContainText("$200.00");
  await expect(filaUt).toContainText("$700.00");
  await expect(tabla.locator(`[data-testid="nodo-cuenta"][data-codigo="${cuentaL}"]`)).toContainText("$820.00");
  await expect(page.getByTestId("total-catalogo")).toContainText("$820.00");
  await expect(page.getByTestId("nota-subtotales")).toBeVisible();
  await expect(page.getByTestId("nota-conteo")).toBeVisible();
  // Los botones de descarga van en su lugar, sin quedar encima de la tabla (revisión del 22 dic 2026).
  const caja = (await page.getByTestId("descargar-catalogo").boundingBox())!;
  const siguiente = (await page.getByTestId("vistas-catalogo").boundingBox())!;
  expect(caja.y + caja.height).toBeLessThanOrEqual(siguiente.y);

  // Descargas: la histórica lleva el nombre con que se registró y el mismo total.
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByTestId("descargar-catalogo").getByRole("button", { name: "Descargar Excel" }).click()]);
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load((await readFile((await d.path())!)) as unknown as ArrayBuffer);
  const filas: string[][] = [];
  libro.getWorksheet("Por catálogo")!.eachRow((f) => filas.push((f.values as unknown[]).slice(1).map((v) => String(v ?? ""))));
  const total = filas.find((f) => f[2]?.startsWith("Total gastado"))!;
  expect(total.slice(3, 5).map(Number).sort((a, b) => a - b)).toEqual([200, 620]);
  expect(Number(total[5])).toBe(820);
  const fila = filas.find((f) => f[1] === utensilios)!;
  expect(fila[2].trim()).toBe("Utensilios RCat");
  const [p] = await Promise.all([page.waitForEvent("download"), page.getByTestId("descargar-catalogo").getByRole("button", { name: "Descargar PDF" }).click()]);
  expect(p.suggestedFilename()).toMatch(/\.pdf$/);
  expect((await readFile((await p.path())!)).subarray(0, 4).toString()).toBe("%PDF");

  // «Con la clasificación de hoy»: vista distinta, con el nombre actual y el mismo total.
  await page.getByTestId("vista-hoy").click();
  await expect(page.getByTestId("aviso-vista-hoy")).toBeVisible();
  await expect(tabla.locator(`[data-testid="nodo-subcuenta"][data-codigo="${utensilios}"]`)).toContainText("Utensilios renombrados RCat");
  await expect(page.getByTestId("total-catalogo")).toContainText("$820.00");

  // Administración consulta las dos, pero descarga solo en la que tiene el permiso.
  await entrar(page, adm.correo);
  await page.goto(`/reportes/gastos/catalogo?${new URLSearchParams([["s", x.codigo], ["s", y.codigo], ["desde", hoy()], ["hasta", hoy()], ["corte", corte.toISOString()]])}`);
  await expect(page.getByTestId("total-catalogo")).toContainText("$820.00");
  await expect(page.getByTestId("sin-descarga-catalogo")).toContainText(y.codigo);
  const [e] = await Promise.all([page.waitForEvent("download"), page.getByTestId("descargar-catalogo").getByRole("button", { name: "Descargar Excel" }).click()]);
  const libro2 = new ExcelJS.Workbook();
  await libro2.xlsx.load((await readFile((await e.path())!)) as unknown as ArrayBuffer);
  const filas2: string[][] = [];
  libro2.getWorksheet("Por catálogo")!.eachRow((f) => filas2.push((f.values as unknown[]).slice(1).map((v) => String(v ?? ""))));
  const total2 = filas2.find((f) => f[2]?.startsWith("Total gastado"))!;
  expect(total2.slice(3, 5).map(Number)).toEqual([620, 620]);
});

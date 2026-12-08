import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import ExcelJS from "exceljs";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "./bd";
import { cifrarContrasena } from "../../src/lib/contrasena";
import { decidirGasto, registrarGastoPagado, registrarPago, solicitarGasto, entregarAnticipo } from "../../src/lib/gastos";
import { abrirTurno } from "../../src/lib/turnos";
import { plazosDePrueba } from "../integracion/plazos-prueba";

/**
 * Bloque 6, PR 9 (28 nov 2026; solo datos ficticios; límites ficticios solo para la prueba): Dirección consulta el
 * reporte de gastos (cada gasto una vez, vistas, aparte, detalle por clave) y lo descarga; la caja muestra la sección
 * de gastos con fuera de caja y pendientes, cada gasto una vez en el total.
 */
const PRUEBAS = { entorno: "pruebas" as const };
const CLAVE = "frase para probar el reporte de gastos 2026";
const id = () => randomUUID().slice(0, 8);
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
const ayer = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date(Date.now() - 86_400_000));
function textoPdf(b: Buffer) {
  const crudo = b.toString("latin1");
  const partes: string[] = [];
  for (const m of crudo.matchAll(/\/Length (\d+)[^>]*>>\s*stream\r?\n/g)) {
    const datos = crudo.slice(m.index! + m[0].length, m.index! + m[0].length + Number(m[1]));
    let flujo: string;
    try { flujo = inflateSync(Buffer.from(datos, "latin1")).toString("latin1"); } catch { flujo = datos; }
    for (const t of flujo.matchAll(/<([0-9A-Fa-f]+)> Tj/g)) partes.push(Buffer.from(t[1], "hex").toString("latin1"));
  }
  return partes.join(" ");
}
async function textoExcel(b: Buffer) {
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(b as unknown as ArrayBuffer);
  const l: string[] = [];
  libro.eachSheet((h) => h.eachRow((f) => l.push((f.values as unknown[]).slice(1).map((v) => String(v ?? "")).join(" | "))));
  return l.join("\n");
}
const capturar = async (page: Page, nombre: string) => {
  if (process.env.CAPTURAR) await page.screenshot({ path: `${process.env.CAPTURAR}/${nombre}-${test.info().project.name}.png`, fullPage: true });
};
async function cuenta(nombre: string, rol: string, sucursal: string | null) {
  const correo = `rgastos-${id()}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena) values (${nombre}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  if (sucursal) await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${u.id}, ${rol}, ${sucursal}, 'Prueba del reporte de gastos')`;
  else await sql`insert into alcance_general (usuario_id, rol, motivo) values (${u.id}, ${rol}, 'Prueba del reporte de gastos')`;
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

test("reporte de gastos: total una vez, vistas, aparte, detalle y descarga; la caja con fuera de caja y pendientes", async ({ page }) => {
  test.setTimeout(150_000);
  const codigo = `R${Array.from({ length: 4 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789"[Math.floor(Math.random() * 34)]).join("")}`;
  const [s] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${"Reporte gastos " + codigo}, ${codigo}) returning id`;
  await plazosDePrueba(sql, s.id); // sin plazos no se entregan anticipos (5 dic 2026)
  const rec = await cuenta(`Recepción ${id()}`, "recepcion", s.id);
  const enc = await cuenta(`Encargado ${id()}`, "encargado", s.id);
  const adm = await cuenta(`Administración ${id()}`, "administracion", s.id);
  const dir = await cuenta(`Dirección ${id()}`, "direccion", null);
  await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, limite_monto, limite_diario, motivo) values (${enc.id}, 'autorizacion.gasto', ${s.id}, 1000, 9000, 'Prueba')`;
  await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, motivo) values (${dir.id}, 'reporte.caja', ${s.id}, 'Prueba')`;
  const t = await abrirTurno(sql, rec.id, codigo, { bolsa: "1000.00", cajon: "0.00" }, PRUEBAS);
  if (!t.ok) throw new Error(t.error);
  const solicitar = async (concepto: string, importe: string) => {
    const r = await solicitarGasto(sql, adm.id, codigo, { concepto, categoria: "prueba_limpieza", importe, proveedor: "", nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    const d = await decidirGasto(sql, enc.id, codigo, { clave: r.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS);
    if (!d.ok) throw new Error(d.error);
    return r.clave;
  };
  // G1: bolsa, comprobado. G2: tarjeta el mismo día sin hora y por comprobar (dos pendientes). G3: anticipo sin comprobar.
  const g1 = await solicitar("Garrafones ficticios", "200");
  const p1 = await registrarPago(sql, rec.id, codigo, { clave: g1, version: 1, origen: "bolsa_visitas", importe: "200", aQuien: "", pagadoEl: "", cuenta: "", referencia: "",
    tipo: "ticket", folio: "", motivoSin: "" }, PRUEBAS);
  if (!p1.ok) throw new Error(p1.error);
  const g2 = await solicitar("Focos ficticios", "300");
  const p2 = await registrarPago(sql, adm.id, codigo, { clave: g2, version: 1, origen: "tarjeta", importe: "300", aQuien: "", pagadoEl: hoy(), cuenta: "Tarjeta ficticia",
    referencia: "", tipo: "", folio: "", motivoSin: "" }, PRUEBAS);
  if (!p2.ok) throw new Error(p2.error);
  const g3 = await solicitar("Material por comprar", "100");
  const a3 = await entregarAnticipo(sql, rec.id, codigo, { clave: g3, version: 1, lugar: "bolsa_visitas", recibe: adm.id }, PRUEBAS);
  if (!a3.ok) throw new Error(a3.error);
  // G4: ya pagado AYER con dinero personal y registrado hoy (reembolso pendiente).
  const g4 = await registrarGastoPagado(sql, enc.id, codigo, { concepto: "Cloro ficticio", categoria: "prueba_limpieza", importe: "50", proveedor: "", nota: "", pagaId: "",
    origen: "dinero_personal", pagadoPor: enc.id, pagadoEl: ayer(), turno: "", aQuien: "", cuenta: "", referencia: "", motivoPagado: "Prueba ficticia: urgente",
    tipo: "ticket", folio: "", motivoSin: "", envio: randomUUID() }, PRUEBAS);
  if (!g4.ok) throw new Error(g4.error);
  // G5: solicitud sin autorizar (aparte, con su clave; no se suma).
  const g5 = await solicitarGasto(sql, adm.id, codigo, { concepto: "Papel por autorizar", categoria: "prueba_limpieza", importe: "80", proveedor: "", nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
  if (!g5.ok) throw new Error(g5.error);

  await entrar(page, dir.correo);
  await page.getByTestId("ir-reporte-gastos").click();
  await page.goto(`/reportes/gastos?sucursal=${codigo}`);
  await expect(page.getByTestId("total-gastado")).toHaveText("$550.00");
  // Leyenda fija (8 dic 2026): siempre visible, haya o no egresos restringidos.
  await expect(page.getByTestId("leyenda-restringidos")).toHaveText("No incluye egresos de acceso restringido.");
  await expect(page.getByTestId("renglones-estado").getByTestId("renglon-vista")).toHaveCount(2);
  await expect(page.getByTestId("renglones-estado")).toContainText("Pagado sin autorización previa o no comprobada");
  await expect(page.getByTestId("aparte-anticipos")).toContainText("$100.00");
  // «Aparte» por clave: cada partida con clave, concepto, estado e importe, sin sumarse al total.
  const aparte = page.getByTestId("fila-aparte-gasto");
  await expect(aparte).toHaveCount(2);
  await expect(aparte.filter({ hasText: g5.clave })).toContainText("Papel por autorizar");
  await expect(aparte.filter({ hasText: g5.clave })).toContainText("Por autorizar");
  await expect(aparte.filter({ hasText: g5.clave })).toContainText("$80.00");
  await expect(aparte.filter({ hasText: g3 })).toContainText("Anticipo entregado, falta que lo confirme quien lo recibe");
  await expect(page.getByTestId("total-gastado")).toHaveText("$550.00");
  await expect(page.getByTestId("fila-gasto")).toHaveCount(3);
  await expect(page.getByTestId("detalle-gastos")).toContainText("Autorización previa no comprobada · por revisar · Dirección · Por comprobar");
  // Descargar exige el permiso independiente: Dirección no lo tiene por su perfil.
  await expect(page.getByTestId("sin-permiso-descarga")).toBeVisible();
  await expect(page.getByTestId("abrir-descarga")).toHaveCount(0);
  await capturar(page, "reporte-gastos");
  await page.getByTestId("vista-origen").click();
  await expect(page.getByTestId("renglones-origen")).toContainText("Tarjeta");
  await expect(page.getByTestId("total-gastado")).toHaveText("$550.00");
  await page.getByTestId("detalle-gastos").getByRole("link", { name: g1 }).click();
  await expect(page.getByTestId("clave-gasto")).toHaveText(g1);
  await page.goBack();

  // Se le otorga expresamente «Descargar el reporte de gastos» en esta sucursal (consulta vigente por su perfil).
  await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, motivo) values (${dir.id}, 'reporte.gastos_descargar', ${s.id}, 'Prueba')`;
  await page.reload();
  await expect(page.getByTestId("sin-permiso-descarga")).toHaveCount(0);
  // Descarga (Excel con las hojas; PDF).
  const descargar = async (formato: string, detalle = false) => {
    if (!(await page.getByTestId("descargar").isVisible())) await page.getByTestId("abrir-descarga").click();
    const f = page.getByTestId("descargar");
    await f.getByLabel(formato, { exact: false }).check();
    await f.getByLabel(detalle ? /Con detalle/ : "Resumen").check();
    const [d] = await Promise.all([page.waitForEvent("download"), f.getByTestId("boton-descargar").click()]);
    return d;
  };
  const xlsx = await descargar("Excel (.xlsx)", true);
  expect(xlsx.suggestedFilename()).toMatch(new RegExp(`^gastos-${codigo}-.*\\.xlsx$`));
  expect((await readFile((await xlsx.path())!)).subarray(0, 2).toString()).toBe("PK");
  const pdf = await descargar("PDF");
  expect((await readFile((await pdf.path())!)).subarray(0, 5).toString()).toBe("%PDF-");

  // Periodo y corte: el pago de ayer registrado hoy aparece en el periodo de ayer con el corte de ahora; con un corte
  // anterior a su registro, no. Igual en pantalla, Excel y PDF.
  const [{ registro }] = await sql<{ registro: Date }[]>`select p.en as registro from pago_gasto p join gasto g on g.id = p.gasto_id where g.clave = ${g4.clave}`;
  const verPeriodoAyer = async (corte: Date | null) => {
    await page.goto(`/reportes/gastos?${new URLSearchParams({ sucursal: codigo, desde: ayer(), hasta: ayer(), ...(corte ? { corte: corte.toISOString() } : {}) })}`);
  };
  for (const [corte, aparece] of [[null, true], [new Date(registro.getTime() + 1000), true], [new Date(registro.getTime() - 1000), false]] as const) {
    await verPeriodoAyer(corte);
    await expect(page.getByTestId("corte-invalido")).toHaveCount(0);
    await expect(page.getByTestId("fila-gasto")).toHaveCount(aparece ? 1 : 0);
    if (aparece) await expect(page.getByTestId("detalle-gastos")).toContainText(g4.clave);
    if (corte && !aparece) await capturar(page, "reporte-gastos-corte-anterior");
    for (const formato of ["Excel (.xlsx)", "PDF"]) {
      const d = await descargar(formato);
      const b = await readFile((await d.path())!);
      const texto = formato === "PDF" ? textoPdf(b) : await textoExcel(b);
      if (aparece) expect(texto).toContain(g4.clave); else expect(texto).not.toContain(g4.clave);
    }
  }

  // Caja: sección de gastos con fuera de caja y pendientes; cada gasto una vez en el total.
  await page.goto(`/reportes/caja?sucursal=${codigo}`);
  await expect(page.getByTestId("fuera-de-caja-importe")).toHaveText("$100.00");
  await expect(page.getByTestId("gasto-pendiente-sin_autorizacion")).toContainText("$350.00");
  await expect(page.getByTestId("gastos-pendientes-total")).toContainText("Gastos con algún pendiente: 3 · $450.00");
  await capturar(page, "caja-gastos");
  await page.getByTestId("gasto-pendiente-reembolsos").locator("summary").click();
  await expect(page.getByTestId("gasto-pendiente-reembolsos").getByRole("link", { name: g4.clave })).toBeVisible();
  await page.goto(`/reportes/caja/mas?sucursal=${codigo}&vista=movimientos`);
  await expect(page.getByTestId("mov-gastos")).toContainText("−$200.00");
  await expect(page.getByTestId("mov-anticipos")).toContainText("−$100.00");
  // Siempre presente, en cero sin egresos restringidos ocultos (no revela si los hay).
  await expect(page.getByTestId("mov-restringidas")).toContainText("Salidas restringidas");
  await expect(page.getByTestId("mov-restringidas")).toContainText("$0.00");

  // Recepción no consulta el reporte de gastos.
  await entrar(page, rec.correo);
  await expect(page.getByTestId("ir-reporte-gastos")).toHaveCount(0);
  const r = await page.goto("/reportes/gastos");
  expect(r?.status()).toBe(404);
});

import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "./bd";
import { sucursalesExclusivas } from "./alterar";
import { cambiarCatalogo } from "../../src/lib/catalogo-egresos";
import { cifrarContrasena } from "../../src/lib/contrasena";
import { decidirGasto, registrarPago, solicitarGasto } from "../../src/lib/gastos";

/**
 * Reclasificación por Dirección y «Pendientes de clasificación y revisión» (PR 8; 22 dic 2026; solo datos ficticios).
 */
const PRUEBAS = { entorno: "pruebas" as const };
const CLAVE = "frase para probar la reclasificación 2026";
const MOTIVO = "Prueba ficticia de navegador de reclasificación";
const id = () => randomUUID().slice(0, 6);
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
async function cuenta(nombre: string, asignaciones: [string, string][], general = false) {
  const correo = `rcl-${randomUUID().slice(0, 8)}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena) values (${nombre}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  for (const [rol, s] of asignaciones) await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${u.id}, ${rol}, ${s}, 'Prueba de navegador')`;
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

test("reclasificar desde el gasto, con vista previa, y la bandeja de Dirección", async ({ page }) => {
  test.setTimeout(150_000);
  const { propia: x } = await sucursalesExclusivas(sql, "Reclasificar");
  const dg = await cuenta(`Dirección general RCL ${id()}`, [["direccion", x.id]], true);
  const quien = await cuenta(`Dirección con acceso a sueldos RCL ${id()}`, [], true);
  const catalogo = async (p: { accion: string; destino?: string; nombre?: string; tipo?: string }) => {
    const base = { destino: "", nombre: "", tipo: "", motivo: MOTIVO, ...p };
    const v = await cambiarCatalogo(sql, dg.id, { ...base, codigoEsperado: "", confirmar: false }, PRUEBAS);
    if (!v.ok) throw new Error(v.error);
    const r = await cambiarCatalogo(sql, dg.id, { ...base, codigoEsperado: v.previa.codigo, nombreEsperado: v.previa.nombreNuevo ?? "", confirmar: true }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    return r.previa.codigo;
  };
  const s = id();
  const grupo = await catalogo({ accion: "crear_grupo", tipo: "operativo", nombre: `Operación RCL ${s}` });
  const limpieza = await catalogo({ accion: "crear_cuenta", destino: grupo, nombre: "Limpieza RCL" });
  const utensilios = await catalogo({ accion: "crear_subcuenta", destino: limpieza, nombre: "Utensilios RCL" });
  const jabon = await catalogo({ accion: "crear_subcuenta", destino: limpieza, nombre: "Jabón RCL" });
  const rem = await catalogo({ accion: "crear_cuenta", destino: grupo, nombre: "Remuneraciones RCL" });
  const sueldos = await catalogo({ accion: "crear_subcuenta", destino: rem, nombre: "Sueldos RCL" });
  await catalogo({ accion: "restringir", destino: rem });
  const hon = await catalogo({ accion: "crear_cuenta", destino: grupo, nombre: "Honorarios RCL" });
  const honorarios = await catalogo({ accion: "crear_subcuenta", destino: hon, nombre: "Honorarios RCL" });
  await catalogo({ accion: "restringir", destino: hon });
  const [{ id: remId }] = await sql<{ id: string }[]>`select id from catalogo_cuenta where codigo = ${rem}`;
  await sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, todas_las_sucursales, otorgado_por, motivo) values (${dg.id}, true, true, ${dg.id}, ${MOTIVO})`;
  await sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, cuentas, todas_las_sucursales, otorgado_por, motivo) values (${quien.id}, false, ${[remId]}::uuid[], true, ${dg.id}, ${MOTIVO})`;
  const clave = async (c: string) => (await sql<{ clave: string }[]>`select clave from categoria_gasto where codigo = ${c}`)[0].clave;
  const gasto = async (categoria: string, importe: string) => {
    const r = await solicitarGasto(sql, dg.id, x.codigo, { concepto: `Compra ficticia RCL ${id()}`, categoria, importe, proveedor: `Proveedor ${id()}`, nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    const d = await decidirGasto(sql, dg.id, x.codigo, { clave: r.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS);
    if (!d.ok) throw new Error(d.error);
    const p = await registrarPago(sql, dg.id, x.codigo, { clave: r.clave, version: 1, origen: "transferencia", importe, aQuien: "", pagadoEl: hoy(), cuenta: "Cuenta ficticia",
      referencia: `TRF-${id()}`, tipo: "ticket", folio: "", motivoSin: "" }, PRUEBAS);
    if (!p.ok) throw new Error(p.error);
    return r.clave;
  };
  const g1 = await gasto(await clave(utensilios), "250");
  const g2 = await gasto(await clave(sueldos), "700");

  await entrar(page, dg.correo);
  const corte = new Date();
  await new Promise((r) => setTimeout(r, 50));
  // Reclasificar: vista previa (no guarda), luego confirmar.
  await page.goto(`/sucursales/${x.codigo}/gastos/${g1}`);
  const f = page.getByTestId("formulario-reclasificar");
  await f.getByLabel(new RegExp(`${utensilios.replaceAll(".", "\\.")} · `)).selectOption({ label: `${jabon} · Limpieza RCL › Jabón RCL` });
  await f.getByLabel("Motivo (obligatorio)").fill("Eran bolsas de jabón");
  await f.getByRole("button", { name: "Ver vista previa" }).click();
  const previa = page.getByTestId("previa-reclasificar");
  await expect(previa.getByTestId("previa-linea_1")).toContainText(`$250.00: ${utensilios}`);
  await expect(previa.getByTestId("previa-linea_1")).toContainText(`${jabon} · Operación RCL ${s} › Limpieza RCL › Jabón RCL`);
  await expect(previa.getByTestId("previa-total")).toContainText("Total pagado: $250.00, sin cambio");
  await expect(previa.getByTestId("previa-sin-acceso")).toBeVisible();
  await expect(page.getByTestId("reclasificaciones")).toHaveCount(0);
  await previa.getByRole("button", { name: "Confirmar reclasificación" }).click();
  await expect(page).toHaveURL(/aviso=reclasificado/);
  await expect(page.getByTestId("reclasificaciones")).toContainText(`${utensilios} · Operación RCL ${s} › Limpieza RCL › Utensilios RCL → ${jabon}`);
  await expect(page.getByTestId("reclasificaciones")).toContainText("$250.00, mismo importe · «Eran bolsas de jabón»");
  await expect(page.getByTestId("desglose-pagado")).toContainText(`${jabon} · Operación RCL ${s} › Limpieza RCL › Jabón RCL`);
  await expect(page.getByTestId("reclasificada")).toBeVisible();

  // Reporte por catálogo con el corte anterior: la histórica como estaba; la actual, agrupada con la clasificación más reciente; el mismo total.
  const consulta = (vista: string) => `/reportes/gastos/catalogo?${new URLSearchParams([["s", x.codigo], ["desde", hoy()], ["hasta", hoy()], ["corte", corte.toISOString()], ["vista", vista]])}`;
  await page.goto(consulta("historica"));
  await expect(page.locator(`[data-testid="nodo-subcuenta"][data-codigo="${utensilios}"]`)).toContainText("$250.00");
  await expect(page.locator(`[data-testid="nodo-subcuenta"][data-codigo="${jabon}"]`)).toHaveCount(0);
  const total = await page.getByTestId("total-catalogo").textContent();
  await page.goto(consulta("hoy"));
  await expect(page.getByTestId("aviso-vista-hoy")).toContainText("Movimientos al corte, presentados con la clasificación actual");
  await expect(page.locator(`[data-testid="nodo-subcuenta"][data-codigo="${jabon}"]`)).toContainText("$250.00");
  await expect(page.locator(`[data-testid="nodo-subcuenta"][data-codigo="${utensilios}"]`)).toHaveCount(0);
  await expect(page.getByTestId("total-catalogo")).toHaveText(total!);

  // Otra cuenta restringida: muestra quién pierde acceso y pide confirmación expresa.
  await page.goto(`/sucursales/${x.codigo}/gastos/${g2}`);
  const r = page.getByTestId("formulario-reclasificar");
  await r.getByLabel(new RegExp(`${sueldos.replaceAll(".", "\\.")} · `)).selectOption({ label: `${honorarios} · Honorarios RCL › Honorarios RCL` });
  await r.getByLabel("Motivo (obligatorio)").fill("Eran honorarios, no sueldo");
  await r.getByRole("button", { name: "Ver vista previa" }).click();
  await expect(page.getByTestId("previa-acceso")).toContainText("Pierden acceso:");
  await expect(page.getByTestId("previa-acceso")).toContainText("Dirección con acceso a sueldos RCL");
  await page.getByTestId("previa-reclasificar").getByRole("button", { name: "Confirmar reclasificación" }).click();
  await expect(page.getByTestId("error-reclasificar")).toContainText("confirma expresamente");
  await expect(page.getByTestId("previa-acceso")).toBeVisible();
  await page.getByTestId("confirmo-acceso").check();
  await page.getByTestId("previa-reclasificar").getByRole("button", { name: "Confirmar reclasificación" }).click();
  await expect(page).toHaveURL(/aviso=reclasificado/);
  await expect(page.getByTestId("reclasificaciones")).toContainText(`→ ${honorarios}`);

  // Quitar la restricción: la vista previa advierte que también verán el historial y lo antes restringido.
  const g4 = await gasto(await clave(sueldos), "90");
  await page.goto(`/sucursales/${x.codigo}/gastos/${g4}`);
  const q = page.getByTestId("formulario-reclasificar");
  await q.getByLabel(new RegExp(`${sueldos.replaceAll(".", "\\.")} · `)).selectOption({ label: `${jabon} · Limpieza RCL › Jabón RCL` });
  await q.getByLabel("Motivo (obligatorio)").fill("No era sueldo: se compró jabón y se registró mal");
  await q.getByRole("button", { name: "Ver vista previa" }).click();
  await expect(page.getByTestId("previa-acceso")).toContainText("Ganan acceso:");
  await expect(page.getByTestId("previa-advertencia")).toHaveText("Estas personas podrán consultar también el historial y las clasificaciones anteriormente restringidas.");
  await expect(page.getByTestId("previa-acceso")).toContainText("confirmo que podrán consultar también el historial");
  await page.getByTestId("previa-reclasificar").getByRole("button", { name: "Volver a editar" }).click();
  await expect(page.getByTestId("previa-reclasificar")).toHaveCount(0);

  // Quien perdió acceso ya no encuentra el gasto.
  await entrar(page, quien.correo);
  const resp = await page.goto(`/sucursales/${x.codigo}/gastos/${g2}`);
  expect(resp?.status()).toBe(404);

  // Bandeja de Dirección: «Otros · por clasificar» y «Cambio en lo comprado» por revisar.
  // El grupo 99 es uno solo: se usa el que exista (lo pudo crear la otra corrida en paralelo).
  const grupo99 = async () => (await sql<{ codigo: string }[]>`select codigo from catalogo_grupo where codigo = '99'`)[0]?.codigo;
  const otrosG = (await grupo99()) ?? (await catalogo({ accion: "crear_grupo", tipo: "por_clasificar", nombre: "Otros (de navegador)" }).catch(async () => (await grupo99())!));
  const otros = await catalogo({ accion: "crear_subcuenta", destino: await catalogo({ accion: "crear_cuenta", destino: otrosG, nombre: `Otros RCL ${s}` }), nombre: "Por clasificar RCL" });
  const g3 = await gasto(await clave(otros), "45");
  await entrar(page, dg.correo);
  await page.getByTestId("pendientes-clasificacion").getByRole("link").click();
  await expect(page.getByRole("heading", { name: "Pendientes de clasificación y revisión" })).toBeVisible();
  await expect(page.getByTestId("por-clasificar")).toContainText(g3);
  await expect(page.getByTestId("por-clasificar")).toContainText(`Registrado en ${otros}`);
  await expect(page.getByText("Reclasificar no resuelve esta revisión ni autoriza un excedente o reembolso.")).toBeVisible();
  // Se atiende desde su gasto: al reclasificarlo sale de la lista.
  await page.getByTestId("por-clasificar").getByRole("link", { name: g3 }).click();
  const o = page.getByTestId("formulario-reclasificar");
  await o.getByLabel(new RegExp(`${otros.replaceAll(".", "\\.")} · `)).selectOption({ label: `${jabon} · Limpieza RCL › Jabón RCL` });
  await o.getByLabel("Motivo (obligatorio)").fill("Ya se sabe qué fue: jabón");
  await o.getByRole("button", { name: "Ver vista previa" }).click();
  await page.getByTestId("previa-reclasificar").getByRole("button", { name: "Confirmar reclasificación" }).click();
  await expect(page).toHaveURL(/aviso=reclasificado/);
  await page.goto("/pendientes-clasificacion");
  await expect(page.getByRole("heading", { name: "Pendientes de clasificación y revisión" })).toBeVisible();
  await expect(page.getByText(g3)).toHaveCount(0);
});

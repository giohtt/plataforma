import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "./bd";
import { cifrarContrasena } from "../../src/lib/contrasena";

/** Abre un grupo del menú de la sucursal (vienen cerrados salvo «Efectivo y depósitos»). */
async function abrirGrupo(page: import("@playwright/test").Page, grupo: string) {
  const g = page.getByTestId(`grupo-${grupo}`);
  if ((await g.getAttribute("open")) === null) await page.getByTestId(`abrir-grupo-${grupo}`).click();
}

/** Tarea 7: reporte de usuarios y accesos por sucursal, de solo consulta. */

const CLAVE = "frase para probar el reporte 2026";

async function crearCuenta(asignaciones: [string, string][]) {
  const correo = `reporte-${randomUUID().slice(0, 8)}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena)
    values (${"Cuenta " + correo.slice(8, 16)}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  for (const [rol, codigo] of asignaciones) {
    await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo)
              select ${u.id}, ${rol}, id, 'Prueba de reporte' from sucursal where codigo = ${codigo}`;
  }
  return correo;
}

async function entrar(page: Page, correo: string) {
  await page.goto("/iniciar-sesion");
  await page.getByLabel("Correo").fill(correo);
  await page.getByLabel("Contraseña").fill(CLAVE);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page).toHaveURL(/\/$/);
}

/** Personas con acceso o facultad vigente en Tenango (incluye a quienes tienen alcance general). */
async function personasTenango() {
  const [{ total }] = await sql<{ total: number }[]>`
    select count(*)::int as total from usuario u, sucursal s
    where s.codigo = 'TEN' and u.activo and (
      exists (select 1 from perfiles_en_sucursal(u.id, s.id))
      or exists (select 1 from facultad_otorgada f where f.usuario_id = u.id and (f.sucursal_id = s.id or f.todas_las_sucursales)
                 and vigente(f.vigente_desde, f.vigente_hasta, f.revocada_en)))`;
  return total;
}

/**
 * El total del reporte debe ser igual al de la base. Las demás pruebas crean cuentas en Tenango y con alcance general
 * al mismo tiempo (3 dic 2026: 140 en pantalla contra 141 en la base), así que solo se compara cuando la base no cambió
 * mientras se cargaba la pantalla: se cuenta antes y después y, si cambió, se vuelve a cargar. Sin un momento estable en
 * 5 intentos, la prueba falla.
 */
async function totalCoincideConLaBase(page: Page, ruta: string) {
  for (let intento = 1; intento <= 5; intento++) {
    const antes = await personasTenango();
    await page.goto(ruta);
    const enPantalla = await page.getByTestId("total-personas").innerText();
    const despues = await personasTenango();
    if (antes === despues) {
      expect(enPantalla, `intento ${intento}`).toBe(String(antes));
      return;
    }
  }
  throw new Error("La base cambió en los 5 intentos: no hubo un momento estable para comparar el total");
}

/** Solicitud directa a la página del reporte, con la sesión del navegador. */
async function pedirHtml(page: Page, ruta: string) {
  return page.evaluate(async (r) => {
    const res = await fetch(r, { credentials: "same-origin" });
    return { status: res.status, cuerpo: await res.text() };
  }, ruta);
}

test("Recepción no puede abrir el reporte, ni de su sucursal ni con una solicitud directa", async ({ page }) => {
  await entrar(page, await crearCuenta([["recepcion", "TEN"]]));
  await page.goto("/sucursales/TEN");
  await expect(page.getByTestId("reporte-usuarios")).toHaveCount(0);
  for (const ruta of ["/reportes/usuarios", "/reportes/usuarios?sucursal=TEN", "/reportes/usuarios?sucursal=TEN&anteriores=1"]) {
    expect((await page.goto(ruta))?.status(), ruta).toBe(404);
    await expect(page.getByTestId("no-encontrada")).toBeVisible();
    const directa = await pedirHtml(page, ruta);
    expect(directa.status, ruta).toBe(404);
    expect(directa.cuerpo).not.toContain("Encargado Tenango (prueba)");
  }
});

test("Encargado de Tenango consulta Tenango, pero no Santiago, ni con una solicitud directa", async ({ page }) => {
  await entrar(page, await crearCuenta([["encargado", "TEN"]]));
  await page.goto("/sucursales/TEN");
  await abrirGrupo(page, "reportes");
  await page.getByTestId("reporte-usuarios").click();
  await expect(page).toHaveURL(/\/reportes\/usuarios\?sucursal=TEN$/);
  await expect(page.locator("#sucursal option")).toHaveText(["Tenango"]);
  await expect(page.getByTestId("locales")).toContainText("Recepción Tenango (prueba)");
  await expect(page.getByTestId("locales")).not.toContainText("Recepción Santiago (prueba)");

  for (const ruta of ["/reportes/usuarios?sucursal=STG", "/reportes/usuarios?sucursal=STG&anteriores=1", "/reportes/usuarios?sucursal=ZZZ"]) {
    expect((await page.goto(ruta))?.status(), ruta).toBe(404);
    await expect(page.getByTestId("no-encontrada")).toBeVisible();
    const directa = await pedirHtml(page, ruta);
    expect(directa.status, ruta).toBe(404);
    expect(directa.cuerpo).not.toContain("Recepción Santiago (prueba)");
  }
});

test("vigentes por defecto; «Incluir anteriores» agrega la vencida; quien tiene dos vías cuenta una vez", async ({ page }) => {
  await entrar(page, await crearCuenta([["encargado", "TEN"]]));
  await page.goto("/reportes/usuarios?sucursal=TEN");
  const locales = page.getByTestId("locales");
  await expect(locales).not.toContainText("Recepción con asignación vencida (prueba)");

  // Dirección general: asignación en Tenango y acceso general. Aparece en ambas listas, cuenta una vez.
  await expect(locales).toContainText("Dirección general (prueba)");
  await expect(page.getByTestId("generales")).toContainText("Dirección general (prueba)");
  // Facultades de prueba: Dirección (prueba) autoriza cancelaciones en Tenango hasta $150. Autorizar gastos ya no viene
  // cargado por omisión (27 nov 2026); otras pruebas de esta misma base pueden otorgarlo.
  await expect(page.getByTestId("facultades-sucursal")).toContainText("$150.00");

  await totalCoincideConLaBase(page, "/reportes/usuarios?sucursal=TEN");

  await page.getByLabel(/Incluir anteriores/).check();
  await page.getByRole("button", { name: "Ver" }).click();
  await expect(page).toHaveURL(/sucursal=TEN&anteriores=1/);
  const vencida = locales.getByRole("row", { name: /Recepción con asignación vencida/ });
  await expect(vencida).toContainText("Vencida");
  // Con «Incluir anteriores» el total sigue siendo el de las personas vigentes.
  await totalCoincideConLaBase(page, "/reportes/usuarios?sucursal=TEN&anteriores=1");
});

test("el reporte es de solo consulta: no ofrece formularios que cambien datos", async ({ page }) => {
  await entrar(page, await crearCuenta([["encargado", "TEN"]]));
  await page.goto("/reportes/usuarios?sucursal=TEN");
  // Solo el filtro (GET) y «Cerrar sesión».
  await expect(page.locator("main form")).toHaveCount(1);
  await expect(page.locator("main form")).toHaveAttribute("method", "get");
  await expect(page.locator("main button")).toHaveText(["Ver"]);
});

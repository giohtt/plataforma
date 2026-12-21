import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "./bd";
import { sucursalesExclusivas } from "./alterar";
import { cuentaRestringidaDePrueba } from "./catalogo-prueba";
import { cifrarContrasena } from "../../src/lib/contrasena";

/**
 * Catálogo de egresos, PR 6 (20 dic 2026; solo datos ficticios): Dirección general indica y quita «Va en solicitud
 * aparte» en una cuenta principal, con vista previa, motivo e historial; Dirección de una sucursal no ve la sección.
 */
const CLAVE = "frase para probar solicitud aparte 2026";
const MOTIVO = "Prueba ficticia de navegador: solicitud aparte";
const id = () => randomUUID().slice(0, 6);
async function cuenta(nombre: string, rol: string, sucursal: string, general = false) {
  const correo = `sa-${randomUUID().slice(0, 8)}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena) values (${nombre}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${u.id}, ${rol}, ${sucursal}, 'Prueba de navegador')`;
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

test("«Va en solicitud aparte» desde el catálogo", async ({ page }) => {
  test.setTimeout(120_000);
  const { propia: x } = await sucursalesExclusivas(sql, "Aparte");
  const dg = await cuenta(`Dirección general aparte ${id()}`, "direccion", x.id, true);
  const dir = await cuenta(`Dirección aparte ${id()}`, "direccion", x.id);
  const { cuenta: c } = await cuentaRestringidaDePrueba(dg.id, MOTIVO);
  const [{ cod }] = await sql<{ cod: string }[]>`select codigo as cod from catalogo_cuenta where id = ${c}`;

  await entrar(page, dg.correo);
  await page.goto("/catalogo-egresos");
  const f = page.getByTestId("formulario-marcar_aparte");
  await f.locator("select[name=destino]").selectOption(cod);
  await f.getByLabel("Motivo (obligatorio)").fill(MOTIVO);
  await f.getByRole("button", { name: "Ver vista previa" }).click();
  const v = page.getByTestId("vista-previa-marcar_aparte");
  await expect(v.getByTestId("previa-aparte")).toContainText("solo podrán ir con partidas de esta misma cuenta");
  await expect(v.getByTestId("previa-aparte")).toContainText("No la marca como restringida.");
  await expect(v.getByTestId("previa-aparte")).toContainText("No reescribe lo ya registrado: 0 solicitud(es) sin pagar");
  await v.getByRole("button", { name: "Confirmar y guardar" }).click();
  const fila = page.locator(`tr[data-codigo='${cod}']`);
  await expect(fila.getByTestId("cuenta-aparte")).toHaveText("Va en solicitud aparte");
  await expect(page.getByTestId("historial-catalogo")).toContainText(`Indicó «Va en solicitud aparte» en la cuenta principal ${cod}`);

  const q = page.getByTestId("formulario-quitar_aparte");
  await q.locator("select[name=destino]").selectOption(cod);
  await q.getByLabel("Motivo (obligatorio)").fill(MOTIVO);
  await q.getByRole("button", { name: "Ver vista previa" }).click();
  await page.getByTestId("vista-previa-quitar_aparte").getByRole("button", { name: "Confirmar y guardar" }).click();
  await expect(fila.getByTestId("cuenta-aparte")).toHaveCount(0);
  await expect(page.getByTestId("historial-catalogo")).toContainText(`Quitó «Va en solicitud aparte» de la cuenta principal ${cod}`);

  await entrar(page, dir.correo);
  await page.goto("/catalogo-egresos");
  await expect(page.getByTestId("seccion-aparte")).toHaveCount(0);
});

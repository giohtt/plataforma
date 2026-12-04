import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "./bd";
import { cifrarContrasena } from "../../src/lib/contrasena";

/**
 * Bloque 6 (aprobado el 4 dic 2026; solo datos ficticios): atajos «Solicitar gasto» y «Registrar gasto ya pagado» en el
 * inicio, según los permisos de cada persona. Con una sucursal abren directo el formulario; con varias, primero se elige.
 * No cambian permisos ni reglas.
 */
const CLAVE = "frase para probar los atajos de gastos 2026";
const id = () => randomUUID().slice(0, 8);
const codigoNuevo = (letra: string) => `${letra}${Array.from({ length: 4 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789"[Math.floor(Math.random() * 34)]).join("")}`;

async function sucursal(letra: string, estado: "activa" | "inactiva" = "activa") {
  const codigo = codigoNuevo(letra);
  const nombre = `Atajos ${codigo}`;
  const [s] = await sql<{ id: string }[]>`
    insert into sucursal (nombre, codigo, estado_operativo, desactivada_en)
    values (${nombre}, ${codigo}, ${estado}, ${estado === "inactiva" ? new Date() : null}) returning id`;
  return { id: s.id, codigo, nombre };
}
async function cuenta(nombre: string, asignaciones: [string, string][]) {
  const correo = `atajo-${id()}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena) values (${nombre}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  for (const [rol, s] of asignaciones) await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${u.id}, ${rol}, ${s}, 'Prueba de atajos')`;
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

test("una sucursal: los atajos abren directo el formulario; Recepción solo ve «Solicitar gasto»", async ({ page }) => {
  const s = await sucursal("A");
  const enc = await cuenta(`Encargado ${id()}`, [["encargado", s.id]]);
  const rec = await cuenta(`Recepción ${id()}`, [["recepcion", s.id]]);

  await entrar(page, enc.correo);
  await page.getByTestId("atajo-solicitar").click();
  await expect(page).toHaveURL(new RegExp(`/sucursales/${s.codigo}/gastos\\?abrir=solicitud`));
  await expect(page.getByTestId("solicitar-gasto")).toHaveAttribute("open", "");
  await expect(page.getByTestId("registrar-ya-pagado")).not.toHaveAttribute("open", "");
  await expect(page.getByTestId("solicitar-gasto").getByRole("textbox", { name: "Qué se va a comprar o pagar" })).toBeVisible();

  await page.goto("/");
  await page.getByTestId("atajo-ya-pagado").click();
  await expect(page).toHaveURL(new RegExp(`/sucursales/${s.codigo}/gastos\\?abrir=ya-pagado`));
  await expect(page.getByTestId("registrar-ya-pagado")).toHaveAttribute("open", "");
  await expect(page.getByTestId("solicitar-gasto")).not.toHaveAttribute("open", "");

  // Recepción solicita pero no registra gastos ya pagados: solo un atajo. Sin cambiar sus permisos.
  await entrar(page, rec.correo);
  await expect(page.getByTestId("atajo-solicitar")).toBeVisible();
  await expect(page.getByTestId("atajo-ya-pagado")).toHaveCount(0);
  await page.goto("/gastos/nuevo?tipo=ya-pagado");
  await expect(page.getByTestId("elegir-sucursal-gasto")).toHaveCount(0);
  await expect(page.getByText(/no encontrad/i).first()).toBeVisible();
});

test("varias sucursales: primero se elige la sucursal y luego se abre su formulario", async ({ page }) => {
  const s1 = await sucursal("B");
  const s2 = await sucursal("B");
  const inactiva = await sucursal("B", "inactiva");
  const otra = await sucursal("B");
  const enc = await cuenta(`Encargado ${id()}`, [["encargado", s1.id], ["encargado", s2.id], ["encargado", inactiva.id]]);

  await entrar(page, enc.correo);
  await page.getByTestId("atajo-solicitar").click();
  await expect(page).toHaveURL(/\/gastos\/nuevo\?tipo=solicitud/);
  const lista = page.getByTestId("elegir-sucursal-gasto");
  await expect(lista.getByRole("link", { name: s1.nombre })).toBeVisible();
  await expect(lista.getByRole("link", { name: s2.nombre })).toBeVisible();
  await expect(lista.getByRole("link", { name: otra.nombre })).toHaveCount(0);
  // Acordado el 4 dic 2026: las inactivas se incluyen, con la etiqueta «Inactiva»; las activas, sin ella.
  await expect(lista.getByRole("link", { name: inactiva.nombre }).getByTestId("sucursal-inactiva")).toHaveText("Inactiva");
  await expect(lista.getByRole("link", { name: s1.nombre }).getByTestId("sucursal-inactiva")).toHaveCount(0);
  await lista.getByRole("link", { name: s2.nombre }).click();
  await expect(page).toHaveURL(new RegExp(`/sucursales/${s2.codigo}/gastos\\?abrir=solicitud`));
  await expect(page.getByTestId("solicitar-gasto")).toHaveAttribute("open", "");

  await page.goto("/");
  await page.getByTestId("atajo-ya-pagado").click();
  await expect(page).toHaveURL(/\/gastos\/nuevo\?tipo=ya-pagado/);
  await page.getByTestId("elegir-sucursal-gasto").getByRole("link", { name: s1.nombre }).click();
  await expect(page.getByTestId("registrar-ya-pagado")).toHaveAttribute("open", "");

  // En la inactiva también se registra un gasto ya pagado, con los mismos permisos y reglas.
  await page.goto("/gastos/nuevo?tipo=ya-pagado");
  await expect(page.getByTestId("elegir-sucursal-gasto").getByRole("link", { name: inactiva.nombre }).getByTestId("sucursal-inactiva")).toHaveText("Inactiva");
  await page.getByTestId("elegir-sucursal-gasto").getByRole("link", { name: inactiva.nombre }).click();
  await expect(page).toHaveURL(new RegExp(`/sucursales/${inactiva.codigo}/gastos\\?abrir=ya-pagado`));
  await expect(page.getByTestId("registrar-ya-pagado")).toHaveAttribute("open", "");
});

test("sin permisos de gastos no aparecen los atajos", async ({ page }) => {
  const sin = await cuenta(`Sin perfil ${id()}`, []);
  await entrar(page, sin.correo);
  await expect(page.getByTestId("sin-sucursales")).toBeVisible();
  await expect(page.getByTestId("atajos-gasto")).toHaveCount(0);
});

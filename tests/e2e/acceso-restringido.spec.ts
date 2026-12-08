import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "./bd";
import { cifrarContrasena } from "../../src/lib/contrasena";

/**
 * Acceso a egresos restringidos, PR 4a (8 dic 2026; solo datos ficticios): Dirección general se lo otorga a sí misma
 * desde su ficha, eligiendo expresamente, con vista previa y motivo; lo ve en «Tus accesos vigentes» y en el historial.
 * Quien no es Dirección general no ve el formulario. Ninguna opción viene marcada.
 */
const CLAVE = "frase para probar el acceso restringido 2026";
async function cuenta(nombre: string, rol: string, general: boolean) {
  const correo = `ar-${randomUUID().slice(0, 8)}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena) values (${nombre}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) select ${u.id}, ${rol}, id, 'Prueba de navegador' from sucursal where codigo = 'TEN'`;
  if (general) await sql`insert into alcance_general (usuario_id, rol, motivo) values (${u.id}, ${rol}, 'Prueba de navegador')`;
  return { id: u.id, correo };
}
async function entrar(page: Page, correo: string) {
  await page.goto("/iniciar-sesion");
  await page.getByLabel("Correo").fill(correo);
  await page.getByLabel("Contraseña").fill(CLAVE);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page).toHaveURL(/\/$/);
}

test("Dirección general se otorga a sí misma el acceso, eligiendo expresamente, con vista previa y motivo", async ({ page }) => {
  const dg = await cuenta(`Dirección general AR ${randomUUID().slice(0, 4)}`, "direccion", true);
  await entrar(page, dg.correo);
  await expect(page.getByTestId("accesos-restringidos")).toHaveCount(0);
  await page.goto(`/usuarios/${dg.id}`);
  const sec = page.getByTestId("acceso-restringido");
  await expect(sec.getByTestId("acceso-restringido-sin")).toHaveText("Sin acceso: no ve egresos restringidos.");
  await sec.getByTestId("abrir-acceso_restringido").click();
  const f = sec.getByTestId("formulario-acceso_restringido");
  // Nada viene marcado: sin elegir cuentas ni sucursales no hay vista previa.
  await expect(f.getByRole("checkbox", { name: /Todas las cuentas restringidas/ })).not.toBeChecked();
  await f.getByLabel("Motivo").fill("Dirección general consulta todo (ficticio)");
  await f.getByRole("button", { name: "Revisar cómo quedará" }).click();
  await expect(sec.getByText("Elige las cuentas (una o varias) o «Todas las cuentas restringidas».")).toBeVisible();
  const f2 = sec.getByTestId("formulario-acceso_restringido");
  await f2.getByRole("checkbox", { name: /Todas las cuentas restringidas/ }).check();
  await f2.getByRole("radio", { name: /Todas las sucursales/ }).check();
  await f2.getByRole("button", { name: "Revisar cómo quedará" }).click();
  const vista = f2.getByTestId("vista-previa");
  await expect(vista).toContainText("Solo consultar: no permite solicitar, autorizar, pagar ni descargar");
  await expect(vista.getByTestId("gana")).toHaveText("Consultar egresos restringidos · Todas las cuentas restringidas (incluidas las que se marquen después) en todas las sucursales (incluidas las futuras)");
  await f2.getByRole("button", { name: "Confirmar y guardar" }).click();
  await expect(page.getByRole("status")).toHaveText("Cambio guardado. Quedó en el historial.");
  await expect(sec.getByTestId("acceso-restringido-vigente")).toContainText("Todas las cuentas restringidas");
  await expect(page.getByTestId("historial-persona")).toContainText("Dio acceso a egresos restringidos");
  await page.goto("/");
  await expect(page.getByTestId("accesos-restringidos")).toContainText("Acceso a egresos restringidos (solo consultar)");
});

test("quien no es Dirección general no puede darlo ni quitarlo desde la ficha", async ({ page }) => {
  const admin = await cuenta(`Administración general AR ${randomUUID().slice(0, 4)}`, "administracion", true);
  await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, motivo) values (${admin.id}, 'usuario.asignar', true, 'Prueba de navegador')`;
  const otra = await cuenta(`Recepción AR ${randomUUID().slice(0, 4)}`, "recepcion", false);
  await entrar(page, admin.correo);
  await page.goto(`/usuarios/${otra.id}`);
  const sec = page.getByTestId("acceso-restringido");
  await expect(sec.getByTestId("acceso-restringido-solo-direccion")).toHaveText("Solo Dirección con alcance general puede darlo o quitarlo.");
  await expect(sec.getByTestId("abrir-acceso_restringido")).toHaveCount(0);
});

import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { cifrarContrasena } from "../../src/lib/contrasena";
import { decidirGasto, solicitarGasto } from "../../src/lib/gastos";

/**
 * Bloque 6 (decidido el 1 dic 2026, 15:59; solo datos ficticios; límite ficticio solo para la prueba): marca «Nuevo
 * para ti» en la bandeja. Se quita al abrir el gasto, no al ver la lista; vuelve como «Actualizado» cuando otra persona
 * registra algo; Administración no la tiene.
 */
const sql = postgres(process.env.E2E_DATABASE_URL!, { max: 2, prepare: false, onnotice: () => {} });
test.afterAll(async () => sql.end({ timeout: 5 }));
const PRUEBAS = { entorno: "pruebas" as const };
const CLAVE = "frase para probar la marca de nuevo 2026";
const id = () => randomUUID().slice(0, 8);

async function cuenta(nombre: string, rol: string, sucursal: string | null) {
  const correo = `nuevo-${id()}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena) values (${nombre}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  if (sucursal) await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${u.id}, ${rol}, ${sucursal}, 'Prueba de la marca de nuevo')`;
  else await sql`insert into alcance_general (usuario_id, rol, motivo) values (${u.id}, ${rol}, 'Prueba de la marca de nuevo')`;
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

test("«Nuevo para ti»: se quita al abrir el gasto, vuelve como «Actualizado» con el paso de otra persona; Administración no la tiene", async ({ page }) => {
  test.setTimeout(90_000);
  const codigo = `N${Array.from({ length: 4 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789"[Math.floor(Math.random() * 34)]).join("")}`;
  const [s] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${"Marca nuevo " + codigo}, ${codigo}) returning id`;
  const enc = await cuenta(`Encargado ${id()}`, "encargado", s.id);
  const adm = await cuenta(`Administración ${id()}`, "administracion", s.id);
  const dir = await cuenta(`Dirección ${id()}`, "direccion", null);
  await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, limite_monto, limite_diario, motivo) values (${enc.id}, 'autorizacion.gasto', ${s.id}, 1000, 5000, 'Prueba')`;
  const r = await solicitarGasto(sql, adm.id, codigo, { concepto: "Escoba ficticia", categoria: "prueba_limpieza", importe: "90", proveedor: "", nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
  if (!r.ok) throw new Error(r.error);
  const fila = () => page.getByTestId("fila-bandeja").filter({ hasText: r.clave });

  // Dirección: el inicio cuenta lo nuevo y la bandeja lo marca. Ver la lista no lo quita.
  await entrar(page, dir.correo);
  await expect(page.getByTestId("nuevos-para-ti")).toContainText("para ti");
  await page.getByTestId("ir-bandeja-gastos").click();
  await expect(page.getByTestId("vista-nuevos")).toHaveAttribute("aria-current", "page");
  await expect(fila().getByTestId("marca-nuevo")).toHaveText("Nuevo para ti");
  await page.reload();
  await expect(fila().getByTestId("marca-nuevo")).toBeVisible();
  // Abrirlo la quita (no lo autoriza).
  await fila().getByRole("link", { name: r.clave }).click();
  await expect(page.getByTestId("clave-gasto")).toHaveText(r.clave);
  await expect(page.getByTestId("estado-gasto")).toContainText("Por autorizar");
  await page.goto("/gastos?vista=todos");
  await expect(fila()).toBeVisible();
  await expect(fila().getByTestId("marca-nuevo")).toHaveCount(0);
  await expect(fila().getByTestId("marca-actualizado")).toHaveCount(0);

  // Otra persona lo autoriza: vuelve como «Actualizado», con quién y qué.
  const d = await decidirGasto(sql, enc.id, codigo, { clave: r.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS);
  if (!d.ok) throw new Error(d.error);
  await page.goto("/gastos?vista=nuevos");
  await expect(fila().getByTestId("marca-actualizado")).toHaveText(`Actualizado · Autorizó · ${enc.nombre}`);
  await fila().getByRole("link", { name: r.clave }).click();
  await expect(page.getByTestId("clave-gasto")).toHaveText(r.clave);
  await page.goto("/gastos?vista=nuevos");
  await expect(fila()).toHaveCount(0);

  // Administración consulta los gastos, pero no tiene la marca.
  await entrar(page, adm.correo);
  await expect(page.getByTestId("nuevos-para-ti")).toHaveCount(0);
  await page.goto("/gastos?vista=todos");
  await expect(fila()).toBeVisible();
  await expect(fila().getByTestId("marca-nuevo")).toHaveCount(0);
  await expect(fila().getByTestId("marca-actualizado")).toHaveCount(0);
});

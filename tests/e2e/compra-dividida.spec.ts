import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "./bd";
import { cifrarContrasena } from "../../src/lib/contrasena";
import { solicitarGasto } from "../../src/lib/gastos";

/**
 * Bloque 6 (decidido el 5 dic 2026; solo datos ficticios; límites ficticios solo para la prueba): posible compra
 * dividida. Alerta sin ligar nada; sin resolver no se autoriza; resuelve quien tiene facultad para el total, con motivo;
 * la detección y la decisión quedan por separado en el historial.
 */
const PRUEBAS = { entorno: "pruebas" as const };
const CLAVE = "frase para probar la compra dividida 2026";
const id = () => randomUUID().slice(0, 8);

async function cuenta(nombre: string, rol: string, sucursal: string) {
  const correo = `compra-${id()}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena) values (${nombre}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${u.id}, ${rol}, ${sucursal}, 'Prueba de compra dividida')`;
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

test("posible compra dividida: el Encargado no la autoriza ni la resuelve; Dirección decide «Misma compra» con motivo", async ({ page }) => {
  test.setTimeout(90_000);
  const codigo = `C${Array.from({ length: 4 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789"[Math.floor(Math.random() * 34)]).join("")}`;
  const [s] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${"Compra dividida " + codigo}, ${codigo}) returning id`;
  const rec = await cuenta(`Recepción ${id()}`, "recepcion", s.id);
  const enc = await cuenta(`Encargado ${id()}`, "encargado", s.id);
  const dir = await cuenta(`Dirección ${id()}`, "direccion", s.id);
  await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, limite_monto, limite_diario, motivo) values (${enc.id}, 'autorizacion.gasto', ${s.id}, 500, 5000, 'Prueba')`;
  await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, sin_limite, motivo) values (${dir.id}, 'autorizacion.gasto', ${s.id}, true, 'Prueba')`;
  const pedir = async (importe: string, proveedor: string) => {
    const r = await solicitarGasto(sql, rec.id, codigo, { concepto: `Pintura ficticia ${importe}`, categoria: "prueba_otros", importe, proveedor, nota: "",
      pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    return r.clave;
  };
  const a = await pedir("400", "PRUEBA · Ferretería López");
  const b = await pedir("400", "prueba · ferreteria lopez");

  // Encargado: ve la alerta y el total; no puede autorizar ni resolver.
  await entrar(page, enc.correo);
  await page.goto(`/sucursales/${codigo}/gastos/${b}`);
  await expect(page.getByTestId("compra-dividida")).toContainText("Posible compra dividida");
  await expect(page.getByTestId("miembro-compra")).toHaveCount(2);
  await expect(page.getByTestId("total-compra-dividida")).toHaveText("$800.00");
  await expect(page.getByTestId("autorizar-bloqueado")).toBeVisible();
  await expect(page.getByTestId("formulario-decision").getByRole("button", { name: "Autorizar" })).toBeDisabled();
  await expect(page.getByTestId("formulario-compra-dividida")).toHaveCount(0);
  await expect(page.getByTestId("quien-resuelve-compra")).toBeVisible();

  // Dirección: motivo obligatorio; «Misma compra».
  await entrar(page, dir.correo);
  await page.goto(`/sucursales/${codigo}/gastos/${b}`);
  const f = page.getByTestId("formulario-compra-dividida");
  await f.getByLabel(/Misma compra/).check();
  await f.getByRole("button", { name: "Guardar decisión" }).click();
  await expect(page.getByTestId("formulario-compra-dividida").getByText("Escribe el motivo")).toBeVisible();
  await expect(page.getByTestId("formulario-compra-dividida").getByLabel(/Misma compra/)).toBeChecked();
  await page.getByTestId("formulario-compra-dividida").getByLabel("Motivo (obligatorio)").fill("Prueba: es la misma remodelación");
  await page.getByTestId("formulario-compra-dividida").getByRole("button", { name: "Guardar decisión" }).click();
  await expect(page.locator("p.aviso[role=status]")).toContainText("No cambia autorizaciones ni pagos anteriores");
  await expect(page.getByTestId("compra-dividida")).toContainText("Compra dividida: revisada");
  await expect(page.getByTestId("miembro-compra").filter({ hasText: a })).toContainText("Misma compra");
  // Historial: la detección (la plataforma) y la decisión (Dirección), por separado.
  await expect(page.getByTestId("compra-historial")).toHaveCount(2);
  await expect(page.getByTestId("compra-historial").first()).toContainText(`Posible compra dividida detectada con ${a}`);
  await expect(page.getByTestId("compra-historial").nth(1)).toContainText(`Decisión: misma compra con ${a} · total revisado $800.00 · «Prueba: es la misma remodelación»`);
  await expect(page.getByTestId("compra-historial").nth(1)).toContainText(dir.nombre);

  // El Encargado ya no puede autorizarla: el límite por compra va contra el total ($800 > $500).
  await entrar(page, enc.correo);
  await page.goto(`/sucursales/${codigo}/gastos/${b}`);
  await expect(page.getByTestId("formulario-decision")).toHaveCount(0);
});

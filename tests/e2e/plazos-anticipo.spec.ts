import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "./bd";
import { cifrarContrasena } from "../../src/lib/contrasena";
import { decidirGasto, solicitarGasto } from "../../src/lib/gastos";
import { abrirTurno } from "../../src/lib/turnos";

/**
 * Bloque 6 (decidido el 5 dic 2026; solo datos ficticios; horas ficticias solo para la prueba): plazos de anticipos en
 * la configuración de la sucursal (solo Dirección, vista previa, motivo, historial); sin plazos no se entrega; al
 * entregar se ven fecha y hora; vencido: marca y aviso, y Dirección amplía con motivo.
 */
const PRUEBAS = { entorno: "pruebas" as const };
const CLAVE = "frase para probar los plazos de anticipos 2026";
const id = () => randomUUID().slice(0, 8);

async function cuenta(nombre: string, rol: string, sucursal: string) {
  const correo = `plazo-${id()}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena) values (${nombre}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${u.id}, ${rol}, ${sucursal}, 'Prueba de plazos')`;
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

test("plazos de anticipos: sin plazos no se entrega; Dirección los configura; vencido se avisa y se amplía con motivo", async ({ page }) => {
  test.setTimeout(120_000);
  const codigo = `L${Array.from({ length: 4 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789"[Math.floor(Math.random() * 34)]).join("")}`;
  const [s] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${"Plazos " + codigo}, ${codigo}) returning id`;
  const rec = await cuenta(`Recepción ${id()}`, "recepcion", s.id);
  const enc = await cuenta(`Encargado ${id()}`, "encargado", s.id);
  const adm = await cuenta(`Administración ${id()}`, "administracion", s.id);
  const dir = await cuenta(`Dirección ${id()}`, "direccion", s.id);
  await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, limite_monto, limite_diario, motivo) values (${enc.id}, 'autorizacion.gasto', ${s.id}, 1000, 9000, 'Prueba')`;
  const t = await abrirTurno(sql, rec.id, codigo, { bolsa: "1000.00", cajon: "0.00" }, PRUEBAS);
  if (!t.ok) throw new Error(t.error);
  const r = await solicitarGasto(sql, rec.id, codigo, { concepto: "Material ficticio", categoria: "prueba_limpieza", importe: "200",
    proveedor: `Tlapalería ${id()}`, nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
  if (!r.ok) throw new Error(r.error);
  const d = await decidirGasto(sql, enc.id, codigo, { clave: r.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS);
  if (!d.ok) throw new Error(d.error);

  // Sin plazos: no se entrega.
  await entrar(page, rec.correo);
  await page.goto(`/sucursales/${codigo}/gastos/${r.clave}`);
  await expect(page.getByTestId("sin-plazo-anticipo")).toBeVisible();
  await expect(page.getByTestId("abrir-anticipo")).toHaveCount(0);

  // Dirección configura: vista previa, después confirmar.
  await entrar(page, dir.correo);
  await page.goto(`/sucursales/${codigo}`);
  // En la configuración de la sucursal (grupo «Gastos»).
  await expect(page.getByTestId("ir-plazos-anticipos")).toHaveAttribute("href", `/sucursales/${codigo}/plazos-anticipos`);
  await page.goto(`/sucursales/${codigo}/plazos-anticipos`);
  await expect(page.getByTestId("sin-plazos")).toBeVisible();
  const f = page.getByTestId("formulario-plazos");
  await f.getByLabel("Horas para comprobar la compra").fill("48");
  await f.getByLabel("Horas para devolver el cambio").fill("24");
  await f.getByLabel("Motivo (obligatorio)").fill("Prueba: plazos ficticios");
  await f.getByRole("button", { name: "Ver vista previa" }).click();
  await expect(page.getByTestId("vista-previa-plazos")).toContainText("Antes: Sin configurar");
  await expect(page.getByTestId("vista-previa-plazos")).toContainText("Después: 48 h para comprobar · 24 h para devolver el cambio");
  await page.getByTestId("vista-previa-plazos").getByRole("button", { name: "Confirmar y guardar" }).click();
  await expect(page.locator("p.aviso[role=status]")).toContainText("Plazos guardados");
  await expect(page.getByTestId("vigente-comprobar")).toHaveText("48 horas desde la entrega");
  await expect(page.getByTestId("historial-plazos")).toContainText("Prueba: plazos ficticios");

  // Recepción entrega: ve los plazos y, ya entregado, la fecha y hora para comprobar.
  await entrar(page, rec.correo);
  await page.goto(`/sucursales/${codigo}/gastos/${r.clave}`);
  await page.getByTestId("abrir-anticipo").click();
  await expect(page.getByTestId("plazo-al-entregar")).toContainText("48 h");
  await page.getByTestId("formulario-anticipo").getByLabel("Bolsa de visitas").check();
  await page.getByTestId("formulario-anticipo").getByLabel("Quién lo recibe para comprar").selectOption({ label: adm.nombre });
  await page.getByTestId("formulario-anticipo").getByRole("button", { name: "Entregar anticipo" }).click();
  await expect(page.getByTestId("plazo-comprobar")).toBeVisible();
  await expect(page.getByTestId("vencido-comprobar")).toHaveCount(0);

  // Pasa el plazo (simulado solo en la prueba).
  await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update anticipo_gasto set comprobar_antes = now() - interval '1 minute' where gasto_id = (select id from gasto where clave = ${r.clave})`;
  });
  // Quien lo recibió ve el aviso en su inicio.
  await entrar(page, adm.correo);
  await expect(page.getByTestId("anticipos-vencidos")).toContainText(`${r.clave} · Vencido · por comprobar · a tu cargo`);

  // Dirección: lo ve vencido y lo amplía con motivo; el vencimiento queda en el historial.
  await entrar(page, dir.correo);
  await expect(page.getByTestId("anticipos-vencidos")).toContainText(r.clave);
  await page.goto(`/sucursales/${codigo}/gastos/${r.clave}`);
  await expect(page.getByTestId("vencido-comprobar")).toHaveText("Vencido · por comprobar");
  await page.getByTestId("abrir-ampliar-plazo").click();
  const manana = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date(Date.now() + 86_400_000));
  const a = page.getByTestId("formulario-ampliar-plazo");
  await a.getByLabel("Nueva fecha").fill(manana);
  await a.getByLabel("Nueva hora").fill("18:00");
  await a.getByLabel("Motivo (obligatorio)").fill("Prueba: el proveedor entregó tarde");
  await a.getByRole("button", { name: "Guardar plazo nuevo" }).click();
  await expect(page.locator("p.aviso[role=status]")).toContainText("Plazo ampliado");
  await expect(page.getByTestId("vencido-comprobar")).toHaveCount(0);
  await expect(page.getByTestId("plazo-historial")).toHaveCount(2);
  await expect(page.getByTestId("plazo-historial").filter({ hasText: "Venció el plazo para comprobar" })).toHaveCount(1);
  await expect(page.getByTestId("plazo-historial").filter({ hasText: "Amplió el plazo para comprobar" })).toContainText(dir.nombre);
});

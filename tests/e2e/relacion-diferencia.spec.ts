import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "./bd";
import { cifrarContrasena } from "../../src/lib/contrasena";
import { entregaEnCurso, recibirTurno, registrarEntrega } from "../../src/lib/entregas";
import { registrarGastoPagado } from "../../src/lib/gastos";
import { abrirTurno } from "../../src/lib/turnos";

/**
 * Bloque 6 (decidido el 1 dic 2026, 15:59; solo datos ficticios): desde el pago de un turno cerrado, la plataforma
 * sugiere el faltante del mismo lugar sin ligarlo; Dirección decide con motivo y se ve también en el caso de la
 * diferencia. No cambia importes ni cierra la diferencia.
 */
const PRUEBAS = { entorno: "pruebas" as const };
const NADIE = { hubo: false as const };
const CLAVE = "frase para probar las relaciones 2026";
const id = () => randomUUID().slice(0, 8);
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());

async function cuenta(nombre: string, rol: string, sucursal: string | null) {
  const correo = `relacion-${id()}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena) values (${nombre}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  if (sucursal) await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${u.id}, ${rol}, ${sucursal}, 'Prueba de relaciones')`;
  else await sql`insert into alcance_general (usuario_id, rol, motivo) values (${u.id}, ${rol}, 'Prueba de relaciones')`;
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

test("faltante sugerido desde el pago de un turno cerrado: Dirección lo relaciona con motivo; se ve en el caso de la diferencia", async ({ page }) => {
  test.setTimeout(90_000);
  const codigo = `Q${Array.from({ length: 4 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789"[Math.floor(Math.random() * 34)]).join("")}`;
  const [s] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${"Relaciones " + codigo}, ${codigo}) returning id`;
  const sale = await cuenta(`Recepción ${id()}`, "recepcion", s.id);
  const entra = await cuenta(`Recepción ${id()}`, "recepcion", s.id);
  const enc = await cuenta(`Encargado ${id()}`, "encargado", s.id);
  const dir = await cuenta(`Dirección ${id()}`, "direccion", null);
  const t = await abrirTurno(sql, sale.id, codigo, { bolsa: "1000.00", cajon: "500.00" }, PRUEBAS);
  if (!t.ok) throw new Error(t.error);
  const r = await registrarEntrega(sql, sale.id, codigo, { turnoId: t.turnoId, conteo: { bolsa: "950", cajon: "500" }, recibe: entra.id, nota: "", apoyo: NADIE }, PRUEBAS);
  if (!r.ok) throw new Error(r.error);
  const x = (await entregaEnCurso(sql, t.turnoId))!;
  const ok = await recibirTurno(sql, entra.id, codigo, { entregaId: x.id, version: x.version, conteo: { bolsa: "950", cajon: "500" }, aclaracion: "", apoyo: NADIE }, PRUEBAS);
  if (!ok.ok) throw new Error(JSON.stringify(ok));
  const [{ clave: claveDif }] = await sql<{ clave: string }[]>`
    select k.clave from diferencia_efectivo d join clave_diferencia k on k.clase = 'turno' and k.caso_id = d.id where d.entrega_id = ${r.entregaId} and d.tipo = 'contra_esperado'`;
  const g = await registrarGastoPagado(sql, enc.id, codigo, {
    concepto: "Garrafones ficticios", categoria: "prueba_agua", importe: "50", proveedor: "", nota: "", pagaId: "", origen: "bolsa_visitas", pagadoPor: sale.id,
    pagadoEl: hoy(), turno: t.turnoId, aQuien: "", cuenta: "", referencia: "", motivoPagado: "Prueba ficticia: urgente", tipo: "ticket", folio: "", motivoSin: "", envio: randomUUID() }, PRUEBAS);
  if (!g.ok) throw new Error(g.error);

  // Encargado ve la sugerencia, sin opción de decidir.
  await entrar(page, enc.correo);
  await page.goto(`/sucursales/${codigo}/gastos/${g.clave}`);
  await expect(page.getByTestId("faltante-sugerido")).toContainText(claveDif);
  await expect(page.getByTestId(`formulario-relacion-${claveDif}`)).toHaveCount(0);

  // Dirección decide, con motivo obligatorio.
  await entrar(page, dir.correo);
  await page.goto(`/sucursales/${codigo}/gastos/${g.clave}`);
  const f = page.getByTestId(`formulario-relacion-${claveDif}`);
  await f.getByLabel(`Relacionado con ${claveDif}`).check();
  await f.getByRole("button", { name: "Guardar decisión" }).click();
  await expect(page.getByTestId(`formulario-relacion-${claveDif}`).getByText("Escribe el motivo")).toBeVisible();
  await page.getByTestId(`formulario-relacion-${claveDif}`).getByLabel(`Relacionado con ${claveDif}`).check();
  await page.getByTestId(`formulario-relacion-${claveDif}`).getByLabel("Motivo (obligatorio)").fill("Prueba: la recepcionista confirmó el pago de garrafones");
  await page.getByTestId(`formulario-relacion-${claveDif}`).getByRole("button", { name: "Guardar decisión" }).click();
  await expect(page.locator("p.aviso[role=status]")).toContainText("No cambia importes ni cierra la diferencia");
  await expect(page.getByTestId("decision-relacion")).toContainText("Relacionado con este pago");
  // 4 dic 2026: también en el historial del gasto, una sola vez, con cuenta y motivo.
  const filaHistorial = page.getByTestId("relacion-historial");
  await expect(filaHistorial).toHaveCount(1);
  await expect(filaHistorial).toContainText(`Decisión de Dirección · Relacionado con ${claveDif} · «Prueba: la recepcionista confirmó el pago de garrafones»`);
  await expect(filaHistorial).toContainText(dir.nombre);

  // En el caso de la diferencia: la decisión, sin cambiar su importe.
  await page.goto(`/sucursales/${codigo}/diferencias/${r.entregaId}`);
  await expect(page.getByTestId("relaciones-gasto")).toContainText(`${claveDif} · Relacionado con ${g.clave}`);
  const historialCaso = page.getByTestId("historial-caso").getByRole("row").filter({ hasText: `Decisión de Dirección · ${claveDif} relacionado con ${g.clave}` });
  await expect(historialCaso).toHaveCount(1);
  await expect(historialCaso).toContainText(dir.nombre);
  const [{ importe }] = await sql<{ importe: string }[]>`select importe::text from diferencia_efectivo where entrega_id = ${r.entregaId} and tipo = 'contra_esperado'`;
  expect(importe).toBe("-50.00");
});

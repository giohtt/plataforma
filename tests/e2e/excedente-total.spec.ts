import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "./bd";
import { sucursalesExclusivas } from "./alterar";
import { plazosDePrueba } from "../integracion/plazos-prueba";
import { cifrarContrasena } from "../../src/lib/contrasena";
import {
  comprobarAnticipo, confirmarAnticipo, decidirGasto, decidirReembolso, entregarAnticipo, pagarReembolso, registrarPago, solicitarGasto,
} from "../../src/lib/gastos";
import { abrirTurno } from "../../src/lib/turnos";

/**
 * Total gastado en pantalla con un excedente de anticipo (8 dic 2026, 17:38; solo datos ficticios): $170 una sola vez
 * desde la comprobación; autorizar, registrar y reembolsar no lo aumentan; un corte anterior ve lo de entonces.
 */
const PRUEBAS = { entorno: "pruebas" as const };
const CLAVE = "frase para probar el total con excedente 2026";
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());

async function cuenta(nombre: string, rol: string, sucursal: string, facultad = false) {
  const correo = `et-${randomUUID().slice(0, 8)}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena) values (${nombre}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${u.id}, ${rol}, ${sucursal}, 'Prueba de navegador')`;
  if (facultad) await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, sin_limite, motivo) values (${u.id}, 'autorizacion.gasto', ${sucursal}, true, 'Prueba de navegador')`;
  return { id: u.id, correo };
}
async function entrar(page: Page, correo: string) {
  await page.goto("/iniciar-sesion");
  await page.getByLabel("Correo").fill(correo);
  await page.getByLabel("Contraseña").fill(CLAVE);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page).toHaveURL(/\/$/);
}

test("el total gastado en pantalla incluye $170 una vez desde la comprobación y no cambia al autorizar, registrar ni reembolsar", async ({ page }) => {
  test.setTimeout(90_000);
  const { propia: x } = await sucursalesExclusivas(sql, "Total excedente");
  await plazosDePrueba(sql, x.id);
  const dir = await cuenta("Dirección total excedente", "direccion", x.id, true);
  const enc = await cuenta("Encargado total excedente", "encargado", x.id);
  const caja = await cuenta("Recepción caja total excedente", "recepcion", x.id);
  const rec = await cuenta("Recepción anticipo total excedente", "recepcion", x.id);
  const t = await abrirTurno(sql, caja.id, x.codigo, { bolsa: "1000.00", cajon: "0.00" }, PRUEBAS);
  if (!t.ok) throw new Error(t.error);
  const s = await solicitarGasto(sql, enc.id, x.codigo, { concepto: "Pintura ficticia", categoria: "prueba_otros", importe: "100", proveedor: "", nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
  if (!s.ok) throw new Error(s.error);
  expect(await decidirGasto(sql, dir.id, x.codigo, { clave: s.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
  expect(await entregarAnticipo(sql, caja.id, x.codigo, { clave: s.clave, version: 1, lugar: "bolsa_visitas", recibe: rec.id }, PRUEBAS)).toEqual({ ok: true });
  expect(await confirmarAnticipo(sql, rec.id, x.codigo, { clave: s.clave }, PRUEBAS)).toEqual({ ok: true });
  await entrar(page, dir.correo);
  const total = async (corte?: string) => {
    await page.goto(`/reportes/gastos?${new URLSearchParams({ sucursal: x.codigo, desde: hoy(), hasta: hoy(), ...(corte ? { corte } : {}) })}`);
    return page.getByTestId("total-gastado");
  };
  await expect(await total()).toHaveText("$0.00");
  const r = await comprobarAnticipo(sql, rec.id, x.codigo, { clave: s.clave, gastado: "170", pagadoEl: hoy(), aQuien: "", envio: randomUUID(), tipo: "nota", folio: "", motivoSin: "" }, PRUEBAS);
  if (!r.ok) throw new Error(r.error);
  await new Promise((x) => setTimeout(x, 50));
  const comprobado = new Date().toISOString();
  await new Promise((x) => setTimeout(x, 50));
  await expect(await total()).toHaveText("$170.00");
  await expect(page.locator("main")).toContainText("Declarado al comprobar el anticipo");
  expect(await decidirGasto(sql, dir.id, x.codigo, { clave: r.excedente!, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
  expect(await registrarPago(sql, rec.id, x.codigo, { clave: r.excedente!, version: 1, origen: "dinero_personal", importe: "70", aQuien: "", pagadoEl: hoy(), cuenta: "", referencia: "",
                                                     tipo: "", folio: "", motivoSin: "" }, PRUEBAS)).toEqual({ ok: true });
  await expect(await total()).toHaveText("$170.00");
  expect(await decidirReembolso(sql, dir.id, x.codigo, { clave: r.excedente!, decision: "autorizado", motivo: "Prueba: el comprobante está en la compra original" }, PRUEBAS)).toEqual({ ok: true });
  expect(await pagarReembolso(sql, caja.id, x.codigo, { clave: r.excedente!, origen: "bolsa_visitas", cuenta: "", referencia: "" }, PRUEBAS)).toEqual({ ok: true });
  await expect(await total()).toHaveText("$170.00");
  // Un corte justo después de la comprobación (antes de autorizar): también $170, con los $70 aún declarados.
  await expect(await total(comprobado)).toHaveText("$170.00");
  await expect(page.locator("main")).toContainText("Declarado al comprobar el anticipo");
});

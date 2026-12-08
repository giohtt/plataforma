import type postgres from "postgres";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gastosCaja } from "@/lib/gastos-caja";
import { decidirGasto, detalleGasto, registrarComprobante, registrarGastoPagado, registrarPago, revisarGasto, solicitarGasto } from "@/lib/gastos";
import { reporteGastos } from "@/lib/reporte-gastos";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";

/**
 * Bloque 6 (decidido el 1 dic 2026, 15:59; solo datos ficticios; facultades ficticias solo dentro de la prueba): qué
 * decide Dirección al revisar. Solo Dirección; cada asunto aparte; una observación pendiente no se cierra sola; pedir el
 * comprobante deja el pendiente abierto; revisar no acepta la falta de comprobante ni autoriza el reembolso; la marca de
 * «sin autorización previa» se conserva.
 */
let sql: postgres.Sql;
let cerrar: () => Promise<void>;
const PRUEBAS = { entorno: "pruebas" as const };
const D = "@prueba.fitnessland.invalid";
let S: { id: string; codigo: string };
const u: Record<string, string> = {};
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
const espera = () => new Promise((r) => setTimeout(r, 25));

async function cuenta(nombre: string, rol: string, sucursalId: string | null) {
  const [x] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values (${nombre}, ${`r-${randomUUID().slice(0, 8)}${D}`}, true) returning id`;
  if (sucursalId) await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${x.id}, ${rol}, ${sucursalId}, 'Prueba')`;
  else await sql`insert into alcance_general (usuario_id, rol, motivo) values (${x.id}, ${rol}, 'Prueba')`;
  return x.id;
}
async function yaPagado(concepto: string, importe: string, sinComprobante = true) {
  const r = await registrarGastoPagado(sql, u.enc, S.codigo, {
    concepto, categoria: "prueba_limpieza", importe, proveedor: "", nota: "", pagaId: "", origen: "dinero_personal", pagadoPor: u.enc, pagadoEl: hoy(),
    turno: "", aQuien: "", cuenta: "", referencia: "", motivoPagado: "Prueba ficticia: urgente",
    tipo: sinComprobante ? "sin" : "ticket", folio: "", motivoSin: sinComprobante ? "Prueba ficticia: no dieron ticket" : "", envio: randomUUID() }, PRUEBAS);
  if (!r.ok) throw new Error(r.error);
  return r.clave;
}
const revisar = (quien: string, clave: string, asunto: string, resultado: string, motivo = "") =>
  revisarGasto(sql, quien, S.codigo, { clave, asunto, resultado, motivo }, PRUEBAS);
const detalle = async (clave: string, quien = u.dir) => (await detalleGasto(sql, quien, S.codigo, clave))!;
const fila = async (clave: string, corte?: Date) =>
  (await reporteGastos(sql, u.dir, { codigo: S.codigo, desde: hoy(), hasta: hoy(), corte: corte?.toISOString() }))!.filas.find((f) => f.clave === clave)!;

describe.skipIf(!URL_ADMIN)("revisión de Dirección", () => {
  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 3 }));
    await cargarDatosPrueba(sql, { entorno: "pruebas" });
    const codigo = `R${randomUUID().replace(/[^0-9]/g, "").slice(0, 3)}`;
    const [{ id }] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${`Revisión ${codigo}`}, ${codigo}) returning id`;
    S = { id, codigo };
    u.dir = await cuenta("Dirección RV", "direccion", null);
    u.ges = await cuenta("Gestión RV", "gestion_administrativa", S.id);
    u.enc = await cuenta("Encargado RV", "encargado", S.id);
    u.adm = await cuenta("Administración RV", "administracion", S.id);
    await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, limite_monto, limite_diario, motivo)
              values (${u.ges}, 'autorizacion.gasto', ${S.id}, 1000, 5000, 'Límite ficticio de prueba')`;
  });
  afterAll(async () => cerrar?.());

  it("solo Dirección; cada asunto aparte; la observación pendiente no se cierra sola; la marca y el reembolso no cambian", async () => {
    const clave = await yaPagado("Cloro ficticio", "150");
    // Gestión administrativa, Encargado y Administración no revisan.
    for (const quien of [u.ges, u.enc, u.adm]) {
      expect((await detalle(clave, quien)).revisar).toEqual({ autorizacion: [], comprobante: [] });
      expect(await revisar(quien, clave, "autorizacion", "procede")).toEqual({ ok: false, error: "no_direccion" });
    }
    expect((await detalle(clave)).revisar).toEqual({
      autorizacion: ["procede", "observacion_pendiente", "observacion_atendida"], comprobante: ["aceptado_sin_comprobante", "comprobante_pedido"],
    });
    // Las observaciones llevan motivo.
    expect(await revisar(u.dir, clave, "autorizacion", "observacion_pendiente")).toEqual({ ok: false, error: "motivo_revision" });
    const antes = new Date();
    await espera();
    expect(await revisar(u.dir, clave, "autorizacion", "observacion_pendiente", "Prueba: falta explicar por qué no se pidió antes")).toEqual({ ok: true });
    let d = await detalle(clave);
    // La marca se conserva; la comprobación y el reembolso no cambian por revisar el pago.
    expect(d.gasto).toMatchObject({ estado: "sin_autorizacion_previa", autorizacionPrevia: "sin_autorizacion_previa", revisionAutorizacion: "observacion_pendiente",
      comprobacion: "sin_comprobante", revisionComprobante: null, reembolso: "por_decidir" });
    expect(d.revisar.autorizacion).toEqual(["procede", "observacion_atendida"]);
    // Al corte anterior, sin revisión; ahora, observación pendiente, todavía pendiente.
    expect((await fila(clave, antes)).pendientes[0]).toBe("Pagado sin autorización previa · por revisar · Dirección");
    expect((await fila(clave)).pendientes).toContain("Pagado sin autorización previa · revisado con observación · pendiente");
    // Pedir el comprobante deja ese pendiente abierto.
    expect(await revisar(u.dir, clave, "comprobante", "comprobante_pedido")).toEqual({ ok: true });
    expect(await revisar(u.dir, clave, "comprobante", "comprobante_pedido")).toEqual({ ok: false, error: "revision_no_aplica" });
    let f = await fila(clave);
    expect(f.pendientes).toContain("Sin comprobante · comprobante pedido por Dirección");
    expect(f.grupo).toBe("sin_autorizacion");
    // Dirección marca atendida la observación: deja de ser pendiente, la marca se conserva.
    expect(await revisar(u.dir, clave, "autorizacion", "observacion_atendida", "Prueba: Encargado explicó la urgencia")).toEqual({ ok: true });
    f = await fila(clave);
    expect(f.grupo).toBe("sin_autorizacion");
    expect(f.autorizacionPrevia).toBe("sin_autorizacion_previa");
    expect(f.pendientes.some((p) => p.startsWith("Pagado sin autorización previa"))).toBe(false);
    expect(f.revisado).toEqual(["Pagado sin autorización previa · revisado con observación · atendida"]);
    expect(f.pendientes).toEqual(["Reembolso por decidir · Dirección", "Sin comprobante · comprobante pedido por Dirección"]);
    expect(await revisar(u.dir, clave, "autorizacion", "procede")).toEqual({ ok: false, error: "revision_no_aplica" });
    // Llega el comprobante: queda comprobado sin borrar la revisión; ya no se revisa ese asunto.
    expect(await registrarComprobante(sql, u.enc, S.codigo, { clave, tipo: "ticket", folio: "", motivoSin: "" }, PRUEBAS)).toEqual({ ok: true });
    d = await detalle(clave);
    expect(d.gasto.comprobacion).toBe("comprobado");
    expect(d.revisar.comprobante).toEqual([]);
    expect(d.revisiones.map((r) => r.resultado)).toEqual(["observacion_pendiente", "comprobante_pedido", "observacion_atendida"]);
    // Las revisiones van al historial de la descarga y marcan «Actualizado» a otras personas.
    const [{ m }] = await sql<{ m: string | null }[]>`select marca_gasto(${u.enc}, g.id) as m from gasto g where g.clave = ${clave}`;
    expect(m).toBe("nuevo");
  });

  it("aceptar sin comprobante cierra ese pendiente (también en caja); no autoriza el reembolso; la base lo respalda", async () => {
    const clave = await yaPagado("Jabón ficticio", "70");
    expect(await revisar(u.dir, clave, "comprobante", "aceptado_sin_comprobante")).toEqual({ ok: false, error: "motivo_revision" });
    expect(await revisar(u.dir, clave, "comprobante", "aceptado_sin_comprobante", "Prueba: compra en tianguis, sin ticket")).toEqual({ ok: true });
    const d = await detalle(clave);
    expect(d.gasto).toMatchObject({ comprobacion: "sin_comprobante", revisionComprobante: "aceptado_sin_comprobante", reembolso: "por_decidir", revisionAutorizacion: null });
    expect(d.revisar).toEqual({ autorizacion: ["procede", "observacion_pendiente", "observacion_atendida"], comprobante: [] });
    const caja = await sql.begin((tx) => gastosCaja(tx, u.dir, S.id, new Date(Date.now() - 86_400_000), new Date().toISOString()));
    const lista = (k: string) => caja.pendientes.find((p) => p.clave === k)!.lista.map((x) => x.clave);
    expect(lista("comprobante")).not.toContain(clave);
    expect(lista("sin_autorizacion")).toContain(clave);
    expect(lista("reembolsos")).toContain(clave);
    // La base: solo Dirección, sin editar ni borrar.
    const [{ id }] = await sql<{ id: string }[]>`select id from gasto where clave = ${clave}`;
    await expect(sql`insert into revision_gasto (gasto_id, asunto, resultado, por) values (${id}, 'autorizacion', 'procede', ${u.ges})`).rejects.toThrow(/Solo Dirección/);
    await expect(sql`update revision_gasto set motivo = 'cambiado' where gasto_id = ${id}`).rejects.toThrow();
    await expect(sql`delete from revision_gasto where gasto_id = ${id}`).rejects.toThrow();
  });

  it("también se revisa la autorización previa no comprobada; sin pago no hay nada que revisar", async () => {
    const r = await solicitarGasto(sql, u.adm, S.codigo, { concepto: "Papel ficticio", categoria: "prueba_otros", importe: "40", proveedor: "", nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    const [{ id }] = await sql<{ id: string }[]>`select id from gasto where clave = ${r.clave}`;
    // Sin pago: nada que revisar (tampoco directo en la base).
    expect((await detalle(r.clave)).revisar).toEqual({ autorizacion: [], comprobante: [] });
    await expect(sql`insert into revision_gasto (gasto_id, asunto, resultado, por) values (${id}, 'autorizacion', 'procede', ${u.dir})`).rejects.toThrow(/Solo se revisa/);
    expect(await decidirGasto(sql, u.ges, S.codigo, { clave: r.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
    // Tarjeta el mismo día, sin hora: «autorización previa no comprobada».
    expect(await registrarPago(sql, u.dir, S.codigo, { clave: r.clave, version: 1, origen: "tarjeta", importe: "40", aQuien: "", pagadoEl: hoy(), cuenta: "Tarjeta ficticia",
      referencia: "", hora: "", tipo: "ticket", folio: "", motivoSin: "" }, PRUEBAS)).toMatchObject({ ok: true });
    const d = await detalle(r.clave);
    expect(d.gasto.autorizacionPrevia).toBe("no_comprobada");
    expect(d.revisar.autorizacion).toEqual(["procede", "observacion_pendiente", "observacion_atendida"]);
    expect(await revisar(u.dir, r.clave, "autorizacion", "procede")).toEqual({ ok: true });
    expect((await detalle(r.clave)).gasto).toMatchObject({ autorizacionPrevia: "no_comprobada", revisionAutorizacion: "procede" });
    expect((await fila(r.clave)).revisado).toEqual(["Autorización previa no comprobada · revisado por Dirección: procede"]);
  });
});

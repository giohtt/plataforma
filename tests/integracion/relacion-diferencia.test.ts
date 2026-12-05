import type postgres from "postgres";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { detalleDiferencias } from "@/lib/diferencias";
import { entregaEnCurso, recibirTurno, registrarEntrega } from "@/lib/entregas";
import { detalleGasto, registrarGastoPagado, relacionarDiferencia } from "@/lib/gastos";
import { detalleCaja, prepararDescarga } from "@/lib/reporte-caja";
import { prepararDescargaGastos } from "@/lib/reporte-gastos";
import { abrirTurno } from "@/lib/turnos";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";

/**
 * Bloque 6 (decidido el 1 dic 2026, 15:59; solo datos ficticios): diferencias relacionadas con el pago de un turno
 * cerrado. Solo sugerencias del mismo lugar, desde el pago hasta el siguiente cierre; nada se liga solo; Dirección decide
 * con motivo; no cambia importes ni cierra la diferencia; una decisión por faltante.
 */
let sql: postgres.Sql;
let cerrar: () => Promise<void>;
const PRUEBAS = { entorno: "pruebas" as const };
const NADIE = { hubo: false as const };
const D = "@prueba.fitnessland.invalid";
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
const e: Record<string, string> = {};

async function cuenta(nombre: string, rol: string, sucursalId: string | null) {
  const [x] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values (${nombre}, ${`rd-${randomUUID().slice(0, 8)}${D}`}, true) returning id`;
  if (sucursalId) await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${x.id}, ${rol}, ${sucursalId}, 'Prueba')`;
  else await sql`insert into alcance_general (usuario_id, rol, motivo) values (${x.id}, ${rol}, 'Prueba')`;
  return x.id;
}

describe.skipIf(!URL_ADMIN)("diferencias relacionadas con el pago de un turno cerrado", () => {
  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 4 }));
    await cargarDatosPrueba(sql, { entorno: "pruebas" });
    e.codigo = `Q${randomUUID().replace(/[^0-9]/g, "").slice(0, 3)}`;
    [{ id: e.s }] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${"Relaciones " + e.codigo}, ${e.codigo}) returning id`;
    e.sale = await cuenta("Recepción sale", "recepcion", e.s);
    e.entra = await cuenta("Recepción entra", "recepcion", e.s);
    e.enc = await cuenta("Encargado RD", "encargado", e.s);
    e.dir = await cuenta("Dirección RD", "direccion", null);
    const t = await abrirTurno(sql, e.sale, e.codigo, { bolsa: "1000.00", cajon: "500.00" }, PRUEBAS);
    if (!t.ok) throw new Error(t.error);
    e.turno = t.turnoId;
    // Cambio de turno: faltan $50 en la bolsa (y nada en el cajón).
    const r = await registrarEntrega(sql, e.sale, e.codigo, { turnoId: e.turno, conteo: { bolsa: "950", cajon: "500" }, recibe: e.entra, nota: "", apoyo: NADIE }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    e.entrega = r.entregaId;
    const x = (await entregaEnCurso(sql, e.turno))!;
    const ok = await recibirTurno(sql, e.entra, e.codigo, { entregaId: x.id, version: x.version, conteo: { bolsa: "950", cajon: "500" }, aclaracion: "", apoyo: NADIE }, PRUEBAS);
    if (!ok.ok) throw new Error(JSON.stringify(ok));
    [{ id: e.dif, clave: e.claveDif }] = await sql<{ id: string; clave: string }[]>`
      select d.id, k.clave from diferencia_efectivo d join clave_diferencia k on k.clase = 'turno' and k.caso_id = d.id
      where d.entrega_id = ${e.entrega} and d.tipo = 'contra_esperado'`;
    // Después se registra que de ese turno (ya cerrado) salieron $50 para un proveedor.
    const g = await registrarGastoPagado(sql, e.enc, e.codigo, {
      concepto: "Garrafones ficticios", categoria: "prueba_agua", importe: "50", proveedor: "", nota: "", pagaId: "", origen: "bolsa_visitas", pagadoPor: e.sale,
      pagadoEl: hoy(), turno: e.turno, aQuien: "", cuenta: "", referencia: "", motivoPagado: "Prueba ficticia: urgente", tipo: "ticket", folio: "", motivoSin: "", envio: randomUUID() }, PRUEBAS);
    if (!g.ok) throw new Error(g.error);
    e.clave = g.clave;
  });
  afterAll(async () => cerrar?.());

  it("sugiere el faltante del mismo lugar sin ligarlo; solo Dirección decide, con motivo, una vez; no cambia importes ni cierra la diferencia", async () => {
    const d = (await detalleGasto(sql, e.dir, e.codigo, e.clave))!;
    expect(d.faltantes.map((f) => [f.clave, f.importe, f.decision])).toEqual([[e.claveDif, "-50.00", null]]);
    expect(d.puedeRelacionar).toBe(true);
    // Nada se ligó solo.
    expect((await sql`select 1 from relacion_gasto_diferencia`).length).toBe(0);
    // Encargado ve la sugerencia, pero no decide.
    const de = (await detalleGasto(sql, e.enc, e.codigo, e.clave))!;
    expect(de.faltantes).toHaveLength(1);
    expect(de.puedeRelacionar).toBe(false);
    const decidir = (u: string, decision: string, motivo: string, caso = e.dif) =>
      relacionarDiferencia(sql, u, e.codigo, { clave: e.clave, clase: "turno", caso, decision, motivo }, PRUEBAS);
    expect(await decidir(e.enc, "relacionado", "Prueba: coincide el importe")).toEqual({ ok: false, error: "no_direccion" });
    expect(await decidir(e.dir, "relacionado", "")).toEqual({ ok: false, error: "motivo" });
    expect(await decidir(e.dir, "relacionado", "Prueba: otro caso", randomUUID())).toEqual({ ok: false, error: "relacion_no_aplica" });
    const [antes] = await sql`select importe::text from diferencia_efectivo where id = ${e.dif}`;
    const revAntes = (await sql`select count(*)::int as n from revision_diferencia where diferencia_id = ${e.dif}`)[0].n;
    const antesDeDecidir = (await sql<{ t: Date }[]>`select clock_timestamp() as t`)[0].t.toISOString();
    await new Promise((r) => setTimeout(r, 5));
    expect(await decidir(e.dir, "relacionado", "Prueba: la recepcionista confirmó que pagó los garrafones")).toEqual({ ok: true });
    expect(await decidir(e.dir, "sin_relacion", "Prueba: cambio de opinión")).toEqual({ ok: false, error: "ya_relacionado" });
    // No cambia importes ni la revisión de la diferencia.
    expect((await sql`select importe::text from diferencia_efectivo where id = ${e.dif}`)[0]).toEqual(antes);
    expect((await sql`select count(*)::int as n from revision_diferencia where diferencia_id = ${e.dif}`)[0].n).toBe(revAntes);
    const d2 = (await detalleGasto(sql, e.dir, e.codigo, e.clave))!;
    expect(d2.faltantes[0].decision).toMatchObject({ decision: "relacionado", por: "Dirección RD" });
    // Se ve en el caso de la diferencia y en el historial de la descarga con detalle.
    const c = (await detalleDiferencias(sql, e.dir, e.codigo, e.entrega))!;
    expect(c.relacionesGasto).toMatchObject([{ claveDiferencia: e.claveDif, claveGasto: e.clave, decision: "relacionado" }]);
    await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, motivo) values (${e.dir}, 'reporte.gastos_descargar', ${e.s}, 'Prueba')`;
    const x = await prepararDescargaGastos(sql, e.dir, { codigo: e.codigo, desde: hoy(), hasta: hoy(), formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    if (!x.ok) throw new Error(x.error);
    expect(x.archivo.historial!.map((h) => h.evento)).toContain(`Relacionado con ${e.claveDif} · «Prueba: la recepcionista confirmó que pagó los garrafones»`);
    // 4 dic 2026: la decisión queda también en el historial del caso, una sola vez, con cuenta, motivo, fecha y hora.
    const textoCaso = `Decisión de Dirección · ${e.claveDif} relacionado con ${e.clave}. Motivo: «Prueba: la recepcionista confirmó que pagó los garrafones» · no cambia importes ni cierra la diferencia`;
    expect(c.historial.filter((h) => h.que === textoCaso)).toEqual([expect.objectContaining({ cuenta: "Dirección RD" })]);
    // Detalle de caja con corte: antes de decidir queda como posterior al corte (en gris); después, una sola vez.
    await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, motivo) values (${e.dir}, 'reporte.caja', ${e.s}, 'Prueba'), (${e.dir}, 'reporte.caja_descargar', ${e.s}, 'Prueba')`;
    const textoCaja = `Decisión de Dirección: ${e.claveDif} relacionado con ${e.clave} · «Prueba: la recepcionista confirmó que pagó los garrafones» · no cambia importes ni cierra la diferencia`;
    const conCorte = (await detalleCaja(sql, e.dir, { codigo: e.codigo, tipo: "diferencia", id: e.dif, corte: antesDeDecidir }))!.detalle;
    expect(conCorte.eventos.filter((x) => x.texto === textoCaja).map((x) => x.despues)).toEqual([true]);
    const ahora = (await detalleCaja(sql, e.dir, { codigo: e.codigo, tipo: "diferencia", id: e.dif }))!.detalle;
    expect(ahora.eventos.filter((x) => x.texto === textoCaja)).toEqual([expect.objectContaining({ persona: "Dirección RD", despues: false })]);
    // Descargas con detalle: con un corte anterior a la decisión no aparece; con el corte actual, una sola fila.
    const eventosCaja = async (corte?: string) => {
      const a = await prepararDescarga(sql, e.dir, { codigo: e.codigo, corte, formato: "xlsx", contenido: "detalle" }, PRUEBAS);
      if (!a.ok) throw new Error(a.error);
      return [...a.archivo.detalles.values()].flat().flatMap((d) => d.eventos).filter((x) => x.texto === textoCaja);
    };
    expect(await eventosCaja(antesDeDecidir)).toHaveLength(0);
    expect(await eventosCaja()).toHaveLength(1);
    const xg = await prepararDescargaGastos(sql, e.dir, { codigo: e.codigo, desde: hoy(), hasta: hoy(), corte: antesDeDecidir, formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    if (!xg.ok) throw new Error(xg.error);
    expect(xg.archivo.historial!.filter((h) => h.evento.startsWith("Relacionado con"))).toHaveLength(0);
    expect(x.archivo.historial!.filter((h) => h.evento.startsWith("Relacionado con"))).toHaveLength(1);
    // La base: sin editar ni borrar, y solo Dirección.
    await expect(sql`update relacion_gasto_diferencia set motivo = 'cambiado'`).rejects.toThrow();
    await expect(sql`delete from relacion_gasto_diferencia`).rejects.toThrow();
  });
});

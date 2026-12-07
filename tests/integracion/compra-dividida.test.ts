import type postgres from "postgres";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { corregirGasto, decidirGasto, detalleGasto, registrarPago, resolverCompraDividida, solicitarGasto } from "@/lib/gastos";
import { prepararDescargaGastos } from "@/lib/reporte-gastos";
import { aplicarCambio, type Alcance, type CambioAcceso } from "@/lib/usuarios";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";

/**
 * Bloque 6 (decidido el 5 dic 2026; solo datos ficticios; límites ficticios solo para la prueba): posible compra
 * dividida. Alerta por mismo día, mismo proveedor (nombre completo, nunca vacío ni genérico) y alguna sucursal en común.
 * No liga nada sola; mientras no se resuelva no se autoriza; resuelve quien tiene facultad para el total.
 */
let sql: postgres.Sql;
let cerrar: () => Promise<void>;
const PRUEBAS = { entorno: "pruebas" as const };
const s: Record<string, string> = {};
const D = "@prueba.fitnessland.invalid";
let general: string;
let rec: string, rec2: string, enc: string, ges: string, dir: string;

const hoyMx = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
const cambiar = (persona: string, c: CambioAcceso) => aplicarCambio(sql, general, persona, c, PRUEBAS);
const solo = (...codigos: string[]): Alcance => ({ todas: false, sucursales: codigos.map((c) => s[c]) });
const facultad = (persona: string, alcance: Alcance, limite: string, diario: string) =>
  cambiar(persona, { tipo: "facultad_gasto", alcance, sinLimite: false, limite, diario, hasta: "", motivo: "Límites ficticios de prueba" });

async function cuenta(nombre: string, asignaciones: [string, string][]) {
  const [x] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values (${nombre}, ${`cd-${randomUUID().slice(0, 8)}${D}`}, true) returning id`;
  for (const [rol, codigo] of asignaciones) await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${x.id}, ${rol}, ${s[codigo]}, 'Prueba')`;
  return x.id;
}
async function solicitar(u: string, codigo: string, importe: string, proveedor: string, extra: { pagaId?: string; compraDe?: string } = {}) {
  const r = await solicitarGasto(sql, u, codigo, {
    concepto: `Compra ficticia ${importe}`, categoria: "prueba_otros", importe, proveedor, nota: "",
    pagaId: extra.pagaId ?? "", compraDe: extra.compraDe ?? "", envio: randomUUID(),
  }, PRUEBAS);
  if (!r.ok) throw new Error(r.error);
  return r.clave;
}
const decidir = (u: string, codigo: string, clave: string, decision: string, motivo = "", version = 1) =>
  decidirGasto(sql, u, codigo, { clave, version, decision, motivo }, PRUEBAS);
const resolver = (u: string, codigo: string, clave: string, decision: string, motivo = "Prueba ficticia de compra dividida") =>
  resolverCompraDividida(sql, u, codigo, { clave, decision, motivo }, PRUEBAS);
const alerta = async (codigo: string, clave: string) => (await detalleGasto(sql, dir, codigo, clave))!.compraDividida;
const idDe = async (clave: string) => (await sql<{ id: string }[]>`select id from gasto where clave = ${clave}`)[0].id;
// Un proveedor distinto por prueba, para que no se crucen entre pruebas del mismo día.
const prov = (x: string) => `PRUEBA · Ferretería ${x}`;

describe.skipIf(!URL_ADMIN)("posible compra dividida", () => {
  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 4 }));
    await cargarDatosPrueba(sql, { entorno: "pruebas" });
    for (const x of await sql<{ id: string; codigo: string }[]>`select id, codigo from sucursal`) s[x.codigo] = x.id;
    [{ id: general }] = await sql<{ id: string }[]>`select id from usuario where correo = ${`direccion.general${D}`}`;
    rec = await cuenta("Recepción CD", [["recepcion", "TEN"], ["recepcion", "STG"]]);
    rec2 = await cuenta("Recepción CD dos", [["recepcion", "TEN"]]);
    enc = await cuenta("Encargado CD", [["encargado", "TEN"]]);
    ges = await cuenta("Gestión CD", [["gestion_administrativa", "TEN"], ["gestion_administrativa", "STG"]]);
    dir = await cuenta("Dirección CD", [["direccion", "TEN"], ["direccion", "STG"]]);
    expect(await facultad(enc, solo("TEN"), "500", "5000")).toEqual({ ok: true });
    expect(await facultad(ges, solo("TEN", "STG"), "1000", "5000")).toEqual({ ok: true });
  });
  afterAll(async () => cerrar?.());

  it("detecta mismo día, mismo proveedor (sin mayúsculas, acentos ni espacios de más) y misma sucursal; no liga nada", async () => {
    const a = await solicitar(rec, "TEN", "400", prov("López"));
    const b = await solicitar(rec2, "TEN", "400", "  prueba ·  ferreteria   LOPEZ ");
    const x = (await alerta("TEN", b))!;
    expect(x).toMatchObject({ pendiente: true, total: "800.00" });
    expect(x.miembros.map((m) => [m.clave, m.pendiente])).toEqual([[a, true], [b, false]]);
    expect((await alerta("TEN", a))!.pendiente).toBe(true);
    // Nada se liga solo: cada una sigue siendo su propia compra.
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from gasto where clave in (${a}, ${b}) and compra_de is not null`;
    expect(n).toBe(0);
  });

  it("nunca coincide por proveedor vacío o genérico (nombre completo); un nombre que solo contiene la palabra sí", async () => {
    for (const p of ["", "Varios", "varios ", "Público en general", "N/A", "Tienda"]) {
      const a = await solicitar(rec, "TEN", "100", p);
      await solicitar(rec2, "TEN", "100", p);
      expect(await alerta("TEN", a)).toBeNull();
    }
    const a = await solicitar(rec, "TEN", "100", "Ferretería Varios PRUEBA");
    await solicitar(rec2, "TEN", "100", "Ferretería Varios PRUEBA");
    expect((await alerta("TEN", a))!.pendiente).toBe(true);
  });

  it("compara la sucursal que paga o la beneficiada", async () => {
    const a = await solicitar(rec, "TEN", "200", prov("Sucursales"));
    const otra = await solicitar(rec, "STG", "200", prov("Sucursales"), { pagaId: s.TEN });
    expect((await alerta("TEN", a))!.miembros.map((m) => m.clave)).toEqual([a, otra]);
    const sola = await solicitar(rec, "STG", "200", prov("Sucursales"));
    expect((await alerta("STG", sola))!.miembros.map((m) => m.clave)).toEqual([otra, sola]);
    const lejos = await solicitar(rec, "STG", "200", prov("Solo Santiago"));
    await solicitar(rec2, "TEN", "200", prov("Solo Santiago"));
    expect(await alerta("STG", lejos)).toBeNull();
  });

  it("sin resolver no se autoriza (rechazar sí); resuelve solo quien tiene facultad para el total; «misma compra» aplica el límite al total", async () => {
    const a = await solicitar(rec, "TEN", "400", prov("Misma"));
    const b = await solicitar(rec2, "TEN", "400", prov("Misma"));
    expect(await decidir(enc, "TEN", b, "autorizado")).toEqual({ ok: false, error: "compra_dividida" });
    await expect(sql`insert into decision_gasto (gasto_id, version, decision, importe, por, facultad_id, sin_limite, limite_monto, limite_diario)
      select ${await idDe(b)}, 1, 'autorizado', 400, ${enc}, f.facultad_id, f.sin_limite, f.limite_monto, f.limite_diario from facultad_gasto(${enc}, ${s.TEN}) f`)
      .rejects.toThrow(/compra dividida/);
    expect(await resolver(enc, "TEN", b, "misma")).toEqual({ ok: false, error: "no_resuelve_compra" });
    expect((await detalleGasto(sql, enc, "TEN", b))!.compraDividida!.puedeResolver).toBe(false);
    expect(await resolver(ges, "TEN", b, "misma", "")).toEqual({ ok: false, error: "motivo" });
    expect(await resolver(ges, "TEN", b, "misma", "Prueba: es la misma remodelación")).toEqual({ ok: true });
    expect(await resolver(ges, "TEN", b, "misma", "Prueba: otra vez")).toEqual({ ok: false, error: "sin_alerta" });
    const x = (await alerta("TEN", b))!;
    expect(x).toMatchObject({ pendiente: false, total: "800.00" });
    expect((await alerta("TEN", a))!).toMatchObject({ pendiente: false, total: "800.00" });
    // El límite por compra va contra el total: el Encargado (500) ya no la autoriza; Gestión (1000) sí.
    expect(await decidir(enc, "TEN", b, "autorizado")).toEqual({ ok: false, error: "limite" });
    expect(await decidir(ges, "TEN", b, "autorizado")).toEqual({ ok: true });
    // Rechazar no depende de la alerta (otra pareja sin resolver).
    const c = await solicitar(rec, "TEN", "50", prov("Rechazo"));
    await solicitar(rec2, "TEN", "50", prov("Rechazo"));
    expect(await decidir(enc, "TEN", c, "rechazado", "Prueba: no procede")).toEqual({ ok: true });
  });

  it("«compras independientes»: cada una sola; vale para las versiones revisadas y se reevalúa si cambia el importe o el proveedor", async () => {
    const a = await solicitar(rec, "TEN", "300", prov("Independiente"));
    const b = await solicitar(rec2, "TEN", "300", prov("Independiente"));
    expect(await resolver(ges, "TEN", a, "independientes", "Prueba: pintura de pesas y chapas de vestidores")).toEqual({ ok: true });
    expect((await alerta("TEN", b))!.pendiente).toBe(false);
    const cor = await corregirGasto(sql, rec2, "TEN", { clave: b, version: 1, motivo: "Prueba: cambió el importe", concepto: "Compra ficticia 300",
      categoria: "prueba_otros", importe: "350", proveedor: prov("Independiente"), nota: "" }, PRUEBAS);
    expect(cor).toEqual({ ok: true });
    expect((await alerta("TEN", b))!.pendiente).toBe(true);
    expect(await decidir(enc, "TEN", a, "autorizado")).toEqual({ ok: false, error: "compra_dividida" });
    expect(await resolver(ges, "TEN", b, "independientes", "Prueba: siguen siendo pedidos distintos")).toEqual({ ok: true });
    // Independientes: cada una se revisa sola contra el límite (500).
    expect(await decidir(enc, "TEN", a, "autorizado")).toEqual({ ok: true });
    expect(await decidir(enc, "TEN", b, "autorizado", "", 2)).toEqual({ ok: true });
  });

  it("si la primera ya estaba autorizada y pagada: no se toca; la nueva exige facultad para el total; el diario suma solo lo nuevo", async () => {
    const a = await solicitar(rec, "TEN", "400", prov("Pagada"));
    expect(await decidir(enc, "TEN", a, "autorizado")).toEqual({ ok: true });
    expect(await registrarPago(sql, dir, "TEN", { clave: a, version: 1, origen: "tarjeta", importe: "400", aQuien: "", pagadoEl: hoyMx(), cuenta: "Tarjeta ficticia",
      referencia: "", tipo: "ticket", folio: "", motivoSin: "" }, PRUEBAS)).toEqual({ ok: true });
    const antes = await sql`select (select count(*) from decision_gasto where gasto_id = ${await idDe(a)})::int as d, (select count(*) from pago_gasto where gasto_id = ${await idDe(a)})::int as p`;
    const b = await solicitar(rec2, "TEN", "400", prov("Pagada"));
    const x = (await alerta("TEN", b))!;
    expect(x.miembros.find((m) => m.clave === a)).toMatchObject({ estado: "autorizado", pagado: true, pendiente: true });
    expect(x.total).toBe("800.00");
    // Renglón informativo en la ya autorizada, sin cambiar su estado.
    const da = (await detalleGasto(sql, dir, "TEN", a))!;
    expect(da.eventosCompra.map((e) => e.texto)).toEqual([expect.stringContaining(`Posible compra dividida detectada con ${b}`)]);
    expect(da.gasto.estado).toBe("autorizado");
    const [{ diario }] = await sql<{ diario: string }[]>`select autorizado_hoy(${ges}, ${s.TEN})::text as diario`;
    expect(await resolver(ges, "TEN", b, "misma", "Prueba: es la misma compra de la mañana")).toEqual({ ok: true });
    expect(await decidir(enc, "TEN", b, "autorizado")).toEqual({ ok: false, error: "limite" });
    expect(await decidir(ges, "TEN", b, "autorizado")).toEqual({ ok: true });
    const [{ despues }] = await sql<{ despues: string }[]>`select autorizado_hoy(${ges}, ${s.TEN})::text as despues`;
    expect(Number(despues) - Number(diario)).toBe(400);
    expect(await sql`select (select count(*) from decision_gasto where gasto_id = ${await idDe(a)})::int as d, (select count(*) from pago_gasto where gasto_id = ${await idDe(a)})::int as p`).toEqual(antes);
  });

  it("una solicitud ya ligada como parte cuenta una vez; si la nueva ya es parte de la compra, no hay alerta", async () => {
    const g9 = await solicitar(rec, "TEN", "300", prov("Grupo"));
    const g10 = await solicitar(rec, "TEN", "400", prov("Grupo"), { compraDe: await idDe(g9) });
    expect(await alerta("TEN", g10)).toBeNull();
    const g11 = await solicitar(rec2, "TEN", "400", prov("Grupo"));
    const x = (await alerta("TEN", g11))!;
    expect(x.total).toBe("1100.00");
    expect(x.miembros.map((m) => m.clave).sort()).toEqual([g9, g10, g11].sort());
    const g12 = await solicitar(rec, "TEN", "100", prov("Grupo"), { compraDe: await idDe(g9) });
    expect((await alerta("TEN", g12))!.miembros.map((m) => m.clave).sort()).toEqual([g9, g10, g11, g12].sort());
  });

  it("historial: detección y decisión por separado; en la descarga con detalle se respeta el corte", async () => {
    await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, motivo) values (${dir}, 'reporte.gastos_descargar', ${s.TEN}, 'Prueba')`;
    const a = await solicitar(rec, "TEN", "250", prov("Historial"));
    const b = await solicitar(rec2, "TEN", "250", prov("Historial"));
    await new Promise((r) => setTimeout(r, 5));
    const [{ t }] = await sql<{ t: Date }[]>`select clock_timestamp() as t`;
    await new Promise((r) => setTimeout(r, 5));
    expect(await resolver(ges, "TEN", b, "independientes", "Prueba: son pedidos distintos")).toEqual({ ok: true });
    const textos = (await detalleGasto(sql, dir, "TEN", a))!.eventosCompra;
    expect(textos.map((e) => [e.texto.split(" · ")[0].replace(/ con .*| de .*/, ""), e.por])).toEqual([
      ["Posible compra dividida detectada", null], ["Decisión: compras independientes", "Gestión CD"]]);
    const filas = async (corte?: string) => {
      const x = await prepararDescargaGastos(sql, dir, { codigo: "TEN", desde: hoyMx(), hasta: hoyMx(), corte, formato: "xlsx", contenido: "detalle" }, PRUEBAS);
      if (!x.ok) throw new Error(x.error);
      return x.archivo.historial!.filter((h) => h.clave === a && /compra/.test(h.evento)).map((h) => h.evento.split(" ")[0]);
    };
    expect(await filas(t.toISOString())).toEqual(["Posible"]);
    expect(await filas()).toEqual(["Posible", "Decisión:"]);
  });
});

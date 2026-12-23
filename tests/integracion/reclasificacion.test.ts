import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { excelCatalogo, pdfCatalogo } from "@/lib/archivo-catalogo";
import { cambiarCatalogo } from "@/lib/catalogo-egresos";
import { corregirGasto, decidirGasto, detalleGasto, registrarPago, revisarCambioComprado, solicitarGasto, type LineaDesglose } from "@/lib/gastos";
import { inflateSync } from "node:zlib";
import { ADVERTENCIA_GANAN, pendientesClasificacion, reclasificarPartidas, reclasificacionesDe } from "@/lib/reclasificacion";
import { prepararDescargaCatalogo, reporteCatalogo, type Nodo, type ReporteCatalogo } from "@/lib/reporte-catalogo";
import { prepararDescargaGastos, reporteGastos } from "@/lib/reporte-gastos";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";
import { plazosDePrueba } from "./plazos-prueba";

/**
 * Reclasificación por Dirección y «Pendientes de clasificación y revisión» (PR 8; acordado el 21 dic 2026, 11:24 y el
 * 22 dic, 10:20; solo datos ficticios).
 */
const PRUEBAS = { entorno: "pruebas" as const };
const D = "@prueba.fitnessland.invalid";
const MOTIVO = "Prueba ficticia de reclasificación";
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
const espera = () => new Promise((r) => setTimeout(r, 25));
function textoPdf(b: Buffer) {
  const crudo = b.toString("latin1");
  const partes: string[] = [];
  for (const m of crudo.matchAll(/\/Length (\d+)[^>]*>>\s*stream\r?\n/g)) {
    const datos = crudo.slice(m.index! + m[0].length, m.index! + m[0].length + Number(m[1]));
    let flujo: string;
    try { flujo = inflateSync(Buffer.from(datos, "latin1")).toString("latin1"); } catch { flujo = datos; }
    for (const t of flujo.matchAll(/<([0-9A-Fa-f]+)> Tj/g)) partes.push(new TextDecoder("windows-1252").decode(Buffer.from(t[1], "hex")));
  }
  return partes.join(" ").replace(/\s+/g, " ");
}
const buscar = (r: ReporteCatalogo, codigo: string): Nodo | undefined => {
  const v = (n: Nodo): Nodo | undefined => n.codigo === codigo ? n : n.hijos.map(v).find(Boolean);
  return r.tipos.map(v).find(Boolean);
};

describe.skipIf(!URL_ADMIN)("reclasificación por Dirección", () => {
  let sql: postgres.Sql;
  let cerrar: () => Promise<void>;
  const e: Record<string, string> = {};
  const suc: { id: string; codigo: string }[] = [];
  const usuario = async (nombre: string, asignaciones: [string, string][], general = false) => {
    const [x] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values (${nombre}, ${`rx-${randomUUID().slice(0, 8)}${D}`}, true) returning id`;
    for (const [rol, s] of asignaciones) await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${x.id}, ${rol}, ${s}, 'Prueba')`;
    if (general) {
      await sql`insert into alcance_general (usuario_id, rol, motivo) values (${x.id}, 'direccion', 'Prueba')`;
      await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, sin_limite, motivo) values (${x.id}, 'autorizacion.gasto', true, true, 'Prueba')`;
      await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, motivo) values (${x.id}, 'reporte.gastos_descargar', true, 'Prueba')`;
    }
    return x.id;
  };
  const catalogo = async (p: { accion: string; destino?: string; nombre?: string; tipo?: string; requierePeriodo?: boolean }) => {
    const base = { destino: "", nombre: "", tipo: "", motivo: MOTIVO, ...p };
    const v = await cambiarCatalogo(sql, e.dg, { ...base, codigoEsperado: "", confirmar: false }, PRUEBAS);
    if (!v.ok) throw new Error(v.error);
    const r = await cambiarCatalogo(sql, e.dg, { ...base, codigoEsperado: v.previa.codigo, nombreEsperado: v.previa.nombreNuevo ?? "",
                                                requierePeriodoEsperado: p.requierePeriodo, confirmar: true }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    return r.previa.codigo;
  };
  const clave = async (codigo: string) => (await sql<{ clave: string }[]>`select clave from categoria_gasto where codigo = ${codigo}`)[0].clave;
  /** Solicita, autoriza y paga por transferencia; con varias partidas, el desglose real igual a lo solicitado (o el dado). */
  const gasto = async (s: { codigo: string; id: string }, partidas: [string, string][], x: { paga?: string; desglose?: LineaDesglose[] } = {}) => {
    const r = await solicitarGasto(sql, e.dg, s.codigo, { concepto: "Compra ficticia para reclasificar", categoria: partidas[0][0], importe: partidas[0][1],
      proveedor: `Proveedor ${randomUUID().slice(0, 6)}`, nota: "", pagaId: x.paga ?? "", compraDe: "", envio: randomUUID(),
      partidas: partidas.length > 1 ? partidas.map(([categoria, importe]) => ({ categoria, importe })) : undefined }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    const d = await decidirGasto(sql, e.dg, s.codigo, { clave: r.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS);
    if (!d.ok) throw new Error(d.error);
    const total = partidas.reduce((n, [, i]) => n + Number(i), 0).toFixed(2);
    const p = await registrarPago(sql, e.dg, s.codigo, { clave: r.clave, version: 1, origen: "transferencia", importe: total, aQuien: "", pagadoEl: hoy(), cuenta: "Cuenta ficticia",
      referencia: `TRF-${randomUUID().slice(0, 6)}`, tipo: "ticket", folio: "", motivoSin: "",
      desglose: x.desglose ? { lineas: x.desglose, confirmo: true } : partidas.length > 1 ? { lineas: partidas.map(([, importe], i) => ({ partida: i + 1, importe })), confirmo: true } : undefined }, PRUEBAS);
    if (!p.ok) throw new Error(p.error);
    return r.clave;
  };
  /** Vista previa y confirmación, como en la pantalla. */
  const reclasificar = async (u: string, s: { codigo: string }, c: string, lineas: { orden: number; categoria: string; periodoDesde?: string; periodoHasta?: string }[],
                              x: { confirmoAcceso?: boolean; motivo?: string } = {}) => {
    const motivo = x.motivo ?? "Se registró en otra subcuenta por error";
    const v = await reclasificarPartidas(sql, u, s.codigo, { clave: c, lineas, motivo, confirmar: false }, PRUEBAS);
    if (!v.ok) return v;
    return reclasificarPartidas(sql, u, s.codigo, { clave: c, lineas, motivo, confirmar: true, huella: v.previa.huella, confirmoAcceso: x.confirmoAcceso }, PRUEBAS);
  };
  const catalogoRep = (u: string, sucursales: string[], corte?: Date) =>
    reporteCatalogo(sql, u, { sucursales, desde: hoy(), hasta: hoy(), corte: corte?.toISOString() }).then((r) => r!);
  const historialDe = async (u: string, s: { codigo: string }, c: string, corte?: Date) => {
    const d = await prepararDescargaGastos(sql, u, { codigo: s.codigo, desde: hoy(), hasta: hoy(), corte: corte?.toISOString(), formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    if (!d.ok) throw new Error(d.error);
    return d.archivo.historial!.filter((h) => h.clave === c).map((h) => h.evento);
  };
  const intactos = (c: string) => sql`
    select p.importe::text, p.pagado_el::text, p.origen, p.referencia, v.proveedor, v.importe::text as solicitado,
           (select count(*) from decision_gasto d where d.gasto_id = g.id)::int as decisiones,
           (select json_agg(json_build_object('o', x.orden, 'c', x.categoria, 'i', x.importe::text) order by x.orden) from pago_partida x where x.pago_id = p.id) as original
    from gasto g join pago_gasto p on p.gasto_id = g.id join gasto_version v on v.gasto_id = g.id and v.version = p.version where g.clave = ${c}`;

  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 3 }));
    await cargarDatosPrueba(sql, PRUEBAS);
    for (let i = 0; i < 2; i++) {
      const codigo = `Q${i}${randomUUID().replace(/[^0-9]/g, "").slice(0, 2)}`;
      const [{ id }] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${`Reclasificación ${i + 1}`}, ${codigo}) returning id`;
      await plazosDePrueba(sql, id);
      suc.push({ id, codigo });
    }
    e.dg = await usuario("Dirección general RX", [["direccion", suc[0].id]], true);
    e.adm = await usuario("Administración RX", [["administracion", suc[0].id], ["administracion", suc[1].id]]);
    e.dirA = await usuario("Dirección de una sucursal RX", [["direccion", suc[0].id]]);
    e.dirRem = await usuario("Dirección con acceso a remuneraciones RX", [], true);
    await sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, todas_las_sucursales, otorgado_por, motivo) values (${e.dg}, true, true, ${e.dg}, ${MOTIVO})`;
    const g = await catalogo({ accion: "crear_grupo", tipo: "operativo", nombre: "Operación RX" });
    const limpieza = await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Limpieza RX" });
    e.utensilios = await catalogo({ accion: "crear_subcuenta", destino: limpieza, nombre: "Utensilios RX" });
    e.jabon = await catalogo({ accion: "crear_subcuenta", destino: limpieza, nombre: "Jabón RX" });
    e.inactiva = await catalogo({ accion: "crear_subcuenta", destino: limpieza, nombre: "Escobas RX" });
    e.renta = await catalogo({ accion: "crear_subcuenta", destino: limpieza, nombre: "Renta de equipo RX", requierePeriodo: true });
    const pap = await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Papelería RX" });
    e.hojas = await catalogo({ accion: "crear_subcuenta", destino: pap, nombre: "Hojas RX" });
    e.rem = await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Remuneraciones RX" });
    e.sueldos = await catalogo({ accion: "crear_subcuenta", destino: e.rem, nombre: "Sueldos RX" });
    e.quincena = await catalogo({ accion: "crear_subcuenta", destino: e.rem, nombre: "Sueldo quincenal RX", requierePeriodo: true });
    await catalogo({ accion: "restringir", destino: e.rem });
    await catalogo({ accion: "marcar_aparte", destino: e.rem });
    e.hon = await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Honorarios RX" });
    e.honorarios = await catalogo({ accion: "crear_subcuenta", destino: e.hon, nombre: "Honorarios profesionales RX" });
    await catalogo({ accion: "restringir", destino: e.hon });
    const otros = await catalogo({ accion: "crear_grupo", tipo: "por_clasificar", nombre: "Otros RX" });
    e.otros = await catalogo({ accion: "crear_subcuenta", destino: await catalogo({ accion: "crear_cuenta", destino: otros, nombre: "Otros" }), nombre: "Por clasificar RX" });
    for (const k of ["utensilios", "jabon", "inactiva", "renta", "hojas", "sueldos", "quincena", "honorarios", "otros"]) e[`c_${k}`] = await clave(e[k]);
    const [{ id: remId }] = await sql<{ id: string }[]>`select id from catalogo_cuenta where codigo = ${e.rem}`;
    await sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, cuentas, todas_las_sucursales, otorgado_por, motivo) values (${e.dirRem}, false, ${[remId]}::uuid[], true, ${e.dg}, ${MOTIVO})`;
    await catalogo({ accion: "desactivar", destino: e.inactiva });
  });
  afterAll(async () => cerrar?.());

  it("redistribuye el mismo importe: cortes antes y después, historial, y nada más cambia", async () => {
    const c = await gasto(suc[0], [[e.c_utensilios, "500"], [e.c_hojas, "300"]]);
    const datos = await intactos(c);
    const antes = (await catalogoRep(e.dg, [suc[0].codigo]));
    expect(antes.total.total).toBe("800.00");
    await espera();
    const corte = new Date();
    await espera();
    // Vista previa: no guarda nada.
    const v = await reclasificarPartidas(sql, e.dg, suc[0].codigo, { clave: c, lineas: [{ orden: 2, categoria: e.c_jabon }], motivo: "Eran bolsas de jabón, no hojas", confirmar: false }, PRUEBAS);
    expect(v).toMatchObject({ ok: true, guardado: false, previa: { total: "800.00", pierden: [], ganan: [],
      lineas: [{ orden: 2, importe: "300.00", antes: { codigo: e.hojas }, despues: { codigo: e.jabon, ruta: "Operación RX › Limpieza RX › Jabón RX" } }] } });
    expect(await reclasificacionesDe(sql, (await sql<{ id: string }[]>`select id from gasto where clave = ${c}`)[0].id)).toEqual([]);
    // Si lo que se confirma no es lo que se vio, no se guarda.
    expect(await reclasificarPartidas(sql, e.dg, suc[0].codigo, { clave: c, lineas: [{ orden: 2, categoria: e.c_jabon }], motivo: "Otro motivo distinto", confirmar: true, huella: v.ok ? v.previa.huella : "" }, PRUEBAS))
      .toMatchObject({ ok: false, error: "previa_cambio" });
    expect(await reclasificarPartidas(sql, e.dg, suc[0].codigo, { clave: c, lineas: [{ orden: 2, categoria: e.c_jabon }], motivo: "Eran bolsas de jabón, no hojas", confirmar: true, huella: v.ok ? v.previa.huella : "" }, PRUEBAS))
      .toMatchObject({ ok: true, guardado: true });
    await espera();
    const despues = new Date();
    // Corte anterior: como estaba. Corte posterior: el mismo total, redistribuido; nada se suma dos veces.
    const r1 = await catalogoRep(e.dg, [suc[0].codigo], corte);
    const r2 = await catalogoRep(e.dg, [suc[0].codigo], despues);
    expect([buscar(r1, e.hojas)?.total, buscar(r1, e.jabon)?.total, r1.total.total]).toEqual(["300.00", undefined, "800.00"]);
    expect([buscar(r2, e.hojas), buscar(r2, e.jabon)?.total, buscar(r2, e.utensilios)?.total, r2.total]).toEqual([undefined, "300.00", "500.00", r1.total]);
    expect(buscar(r2, e.jabon.slice(0, 5))).toMatchObject({ total: "800.00", gastos: 1 });
    expect(r2.detalle.find((l) => l.codigo === e.jabon)!.nota).toBe("Reclasificada por Dirección hasta el corte (mismo importe)");
    const g2 = (await reporteGastos(sql, e.dg, { codigo: suc[0].codigo, desde: hoy(), hasta: hoy(), corte: despues.toISOString() }))!;
    expect(g2.total.importe).toBe((await reporteGastos(sql, e.dg, { codigo: suc[0].codigo, desde: hoy(), hasta: hoy(), corte: corte.toISOString() }))!.total.importe);
    expect(g2.filas.find((f) => f.clave === c)!.desglose.map((l) => [l.codigo, l.importe, Boolean(l.reclasificada)]))
      .toEqual([[e.utensilios, "500.00", false], [e.jabon, "300.00", true]]);
    // Historial: el pago conserva lo que se registró; la reclasificación es otro evento, desde su momento.
    const h1 = await historialDe(e.dg, suc[0], c, corte), h2 = await historialDe(e.dg, suc[0], c, despues);
    expect(h1.some((x) => x.startsWith("Reclasificó"))).toBe(false);
    expect(h2.find((x) => x.startsWith("Pago registrado"))).toBe(h1.find((x) => x.startsWith("Pago registrado")));
    expect(h2.find((x) => x.startsWith("Pago registrado"))).toContain(`${e.hojas} Hojas RX $300.00`);
    expect(h2.filter((x) => x.startsWith("Reclasificó"))).toEqual([
      `Reclasificó lo comprado: ${e.hojas} · Operación RX › Papelería RX › Hojas RX → ${e.jabon} · Operación RX › Limpieza RX › Jabón RX · mismo importe · «Eran bolsas de jabón, no hojas»`]);
    // «Movimientos al corte, presentados con la clasificación actual»: las filas del corte, agrupadas con la clasificación
    // más reciente (aunque sea posterior al corte) y los nombres actuales; el mismo total.
    const actual = await reporteCatalogo(sql, e.dg, { sucursales: [suc[0].codigo], desde: hoy(), hasta: hoy(), corte: corte.toISOString(), vista: "hoy" }).then((x) => x!);
    expect([buscar(actual, e.hojas), buscar(actual, e.jabon)?.total, actual.total]).toEqual([undefined, "300.00", r1.total]);
    expect(actual.detalle.find((l) => l.clave === c && l.codigo === e.jabon)!.nota).toBe(`Al corte: «${e.hojas} · Operación RX › Papelería RX › Hojas RX»`);
    for (const formato of ["xlsx", "pdf"]) {
      const a = await prepararDescargaCatalogo(sql, e.dg, { sucursales: [suc[0].codigo], desde: hoy(), hasta: hoy(), corte: corte.toISOString(), vista: "hoy", formato }, PRUEBAS);
      if (!a.ok) throw new Error(a.error);
      expect(a.archivo.reporte.total).toEqual(r1.total);
      if (formato === "xlsx") {
        const libro = new (await import("exceljs")).default.Workbook();
        await libro.xlsx.load((await excelCatalogo(a.archivo)) as unknown as ArrayBuffer);
        const celdas: string[] = [];
        libro.eachSheet((h) => h.eachRow((f) => (f.values as unknown[]).slice(1).forEach((x) => celdas.push(String(x ?? "")))));
        expect(celdas.join(" | ")).toContain("Movimientos al corte, presentados con la clasificación actual");
      } else {
        expect(textoPdf(await pdfCatalogo(a.archivo))).toContain("Movimientos al corte, presentados con la clasificación actual");
      }
    }
    // Jabón no estaba en lo solicitado: reclasificar un error de categoría no abre «Cambio en lo comprado».
    expect((await sql<{ c: boolean }[]>`select cambio_en_lo_comprado(p.id) as c from pago_gasto p join gasto g on g.id = p.gasto_id where g.clave = ${c}`)[0].c).toBe(false);
    expect(g2.filas.find((f) => f.clave === c)!.cambioComprado).toBeNull();
    // Una segunda reclasificación conserva la primera.
    expect(await reclasificar(e.dg, suc[0], c, [{ orden: 2, categoria: e.c_hojas }], { motivo: "Sí eran hojas: se revisó el ticket" })).toMatchObject({ ok: true, guardado: true });
    expect((await historialDe(e.dg, suc[0], c)).filter((x) => x.startsWith("Reclasificó"))).toHaveLength(2);
    expect(buscar(await catalogoRep(e.dg, [suc[0].codigo], despues), e.jabon)?.total).toBe("300.00");
    expect(buscar(await catalogoRep(e.dg, [suc[0].codigo]), e.hojas)?.total).toBe("300.00");
    // La vista actual con el corte intermedio ya refleja la segunda; la histórica, la que había a ese corte.
    const v2 = await reporteCatalogo(sql, e.dg, { sucursales: [suc[0].codigo], desde: hoy(), hasta: hoy(), corte: despues.toISOString(), vista: "hoy" }).then((x) => x!);
    expect([buscar(v2, e.hojas)?.total, buscar(v2, e.jabon), v2.total]).toEqual(["300.00", undefined, r2.total]);
    // Importes, fecha de pago, proveedor, autorizaciones, dinero y el registro original: igual.
    expect(await intactos(c)).toEqual(datos);
    // El detalle muestra la clasificación de hoy y las reclasificaciones con su motivo.
    const det = (await detalleGasto(sql, e.dg, suc[0].codigo, c))!;
    expect(det.reclasificaciones.map((x) => x.motivo)).toEqual(["Eran bolsas de jabón, no hojas", "Sí eran hojas: se revisó el ticket"]);
    // Excel y PDF del reporte por catálogo con corte posterior: el mismo total y la subcuenta vigente a ese corte.
    const a = await prepararDescargaCatalogo(sql, e.dg, { sucursales: [suc[0].codigo], desde: hoy(), hasta: hoy(), corte: despues.toISOString(), formato: "xlsx" }, PRUEBAS);
    if (!a.ok) throw new Error(a.error);
    expect(a.archivo.reporte.total).toEqual(r2.total);
    const libro = new (await import("exceljs")).default.Workbook();
    await libro.xlsx.load((await excelCatalogo(a.archivo)) as unknown as ArrayBuffer);
    const codigos: string[] = [];
    libro.getWorksheet("Por catálogo")!.eachRow((f) => codigos.push(String((f.values as unknown[])[2] ?? "")));
    expect(codigos).toContain(e.jabon);
    expect(codigos).not.toContain(e.hojas);
    expect((await pdfCatalogo({ ...a.archivo, formato: "pdf" })).subarray(0, 4).toString()).toBe("%PDF");
  });

  it("reglas: motivo, subcuenta activa, periodo, misma subcuenta, restringidas, quién reclasifica", async () => {
    const c = await gasto(suc[0], [[e.c_utensilios, "120"]]);
    const una = (categoria: string, x: { motivo?: string; desde?: string; hasta?: string; u?: string } = {}) =>
      reclasificar(x.u ?? e.dg, suc[0], c, [{ orden: 1, categoria, periodoDesde: x.desde, periodoHasta: x.hasta }], { motivo: x.motivo });
    expect(await una(e.c_jabon, { motivo: "no" })).toEqual({ ok: false, error: "motivo" });
    expect(await una(e.c_utensilios)).toEqual({ ok: false, error: "ya_tiene" });
    expect(await una(e.c_inactiva)).toEqual({ ok: false, error: "categoria" });
    expect(await una(e.c_renta)).toEqual({ ok: false, error: "periodo_requerido" });
    expect(await una(e.c_renta, { desde: "2026-12-10", hasta: "2026-12-01" })).toEqual({ ok: false, error: "periodo" });
    // Sin Dirección: no; Dirección en una sola de las dos sucursales del gasto: tampoco.
    expect(await una(e.c_jabon, { u: e.adm })).toEqual({ ok: false, error: "sin_permiso" });
    const ab = await gasto(suc[0], [[e.c_utensilios, "90"]], { paga: suc[1].id });
    expect(await reclasificar(e.dirA, suc[0], ab, [{ orden: 1, categoria: e.c_jabon }])).toEqual({ ok: false, error: "sin_permiso" });
    expect(await reclasificar(e.dg, suc[0], ab, [{ orden: 1, categoria: e.c_jabon }])).toMatchObject({ ok: true, guardado: true });
    // Con periodo, si lo requiere.
    expect(await una(e.c_renta, { desde: "2026-12-01", hasta: "2026-12-31" })).toMatchObject({ ok: true, guardado: true });
    expect((await reporteGastos(sql, e.dg, { codigo: suc[0].codigo, desde: hoy(), hasta: hoy() }))!.filas.find((f) => f.clave === c)!.desglose[0])
      .toMatchObject({ codigo: e.renta, periodo: { desde: "2026-12-01", hasta: "2026-12-31" }, reclasificada: true, importe: "120.00" });
    // Separación: todas las líneas restringidas o ninguna; remuneraciones («solicitud aparte») no se mezclan con otra cuenta.
    const m = await gasto(suc[0], [[e.c_utensilios, "60"], [e.c_hojas, "40"]]);
    expect(await reclasificar(e.dg, suc[0], m, [{ orden: 1, categoria: e.c_sueldos }])).toEqual({ ok: false, error: "desglose_mezcla" });
    expect(await reclasificar(e.dg, suc[0], m, [{ orden: 1, categoria: e.c_sueldos }, { orden: 2, categoria: e.c_honorarios }], { confirmoAcceso: true }))
      .toEqual({ ok: false, error: "desglose_aparte" });
    expect(await reclasificar(e.dg, suc[0], m, [{ orden: 1, categoria: e.c_sueldos }, { orden: 2, categoria: e.c_sueldos }], { confirmoAcceso: true }))
      .toMatchObject({ ok: true, guardado: true });
    // Las filas no se modifican ni se borran.
    await expect(sql`update reclasificacion_partida set motivo = 'Cambio indebido del motivo'`).rejects.toThrow(/no se modifica/);
    await expect(sql`delete from reclasificacion_partida`).rejects.toThrow(/no se modifica/);
    await expect(sql`truncate reclasificacion_partida`).rejects.toThrow();
  });

  it("si cambia la confidencialidad: la vista previa muestra quién pierde acceso y pide confirmación; protege también los cortes anteriores", async () => {
    const c = await gasto(suc[0], [[e.c_sueldos, "700"]]);
    const corte = new Date();
    await espera();
    expect((await catalogoRep(e.dirRem, [suc[0].codigo])).detalle.some((l) => l.clave === c)).toBe(true);
    const v = await reclasificarPartidas(sql, e.dg, suc[0].codigo, { clave: c, lineas: [{ orden: 1, categoria: e.c_honorarios }], motivo: "Eran honorarios, no sueldo", confirmar: false }, PRUEBAS);
    expect(v).toMatchObject({ ok: true, guardado: false, previa: { ganan: [], advertencia: null } });
    if (!v.ok) throw new Error(v.error);
    expect(v.previa.pierden).toContain("Dirección con acceso a remuneraciones RX");
    expect(v.previa.pierden).not.toContain("Administración RX"); // Nunca lo consultó.
    expect(await reclasificarPartidas(sql, e.dg, suc[0].codigo, { clave: c, lineas: [{ orden: 1, categoria: e.c_honorarios }], motivo: "Eran honorarios, no sueldo", confirmar: true, huella: v.previa.huella }, PRUEBAS))
      .toMatchObject({ ok: false, error: "confirmar_acceso" });
    expect((await catalogoRep(e.dirRem, [suc[0].codigo])).detalle.some((l) => l.clave === c)).toBe(true);
    expect(await reclasificarPartidas(sql, e.dg, suc[0].codigo, { clave: c, lineas: [{ orden: 1, categoria: e.c_honorarios }], motivo: "Eran honorarios, no sueldo", confirmar: true, huella: v.previa.huella, confirmoAcceso: true }, PRUEBAS))
      .toMatchObject({ ok: true, guardado: true });
    // Ya no lo consulta, ni con el corte anterior; quien tiene acceso a todo lo ve con la clasificación de cada corte.
    expect((await catalogoRep(e.dirRem, [suc[0].codigo])).detalle.some((l) => l.clave === c)).toBe(false);
    expect((await catalogoRep(e.dirRem, [suc[0].codigo], corte)).detalle.some((l) => l.clave === c)).toBe(false);
    expect(await detalleGasto(sql, e.dirRem, suc[0].codigo, c)).toBeNull();
    expect((await catalogoRep(e.dg, [suc[0].codigo], corte)).detalle.find((l) => l.clave === c)!.codigo).toBe(e.sueldos);
    expect((await catalogoRep(e.dg, [suc[0].codigo])).detalle.find((l) => l.clave === c)!.codigo).toBe(e.honorarios);

    // Retirar la restricción: no se hace en silencio; la vista previa muestra quién gana acceso y exige confirmación.
    const n = await gasto(suc[0], [[e.c_sueldos, "300"]]);
    const antesN = new Date();
    await espera();
    expect((await catalogoRep(e.adm, [suc[0].codigo])).detalle.some((l) => l.clave === n)).toBe(false);
    const w = await reclasificarPartidas(sql, e.dg, suc[0].codigo, { clave: n, lineas: [{ orden: 1, categoria: e.c_jabon }], motivo: "No era sueldo: era jabón", confirmar: false }, PRUEBAS);
    if (!w.ok) throw new Error(w.error);
    expect(w.previa.ganan).toContain("Administración RX");
    expect(w.previa.advertencia).toBe(ADVERTENCIA_GANAN);
    expect(ADVERTENCIA_GANAN).toBe("Estas personas podrán consultar también el historial y las clasificaciones anteriormente restringidas.");
    expect(w.previa.pierden).toEqual([]);
    expect(await reclasificarPartidas(sql, e.dg, suc[0].codigo, { clave: n, lineas: [{ orden: 1, categoria: e.c_jabon }], motivo: "No era sueldo: era jabón", confirmar: true, huella: w.previa.huella }, PRUEBAS))
      .toMatchObject({ ok: false, error: "confirmar_acceso" });
    expect((await catalogoRep(e.adm, [suc[0].codigo])).detalle.some((l) => l.clave === n)).toBe(false);
    expect(await reclasificarPartidas(sql, e.dg, suc[0].codigo, { clave: n, lineas: [{ orden: 1, categoria: e.c_jabon }], motivo: "No era sueldo: era jabón", confirmar: true, huella: w.previa.huella, confirmoAcceso: true }, PRUEBAS))
      .toMatchObject({ ok: true, guardado: true });
    // El acceso lo dan las restricciones vigentes; el historial se conserva (con el corte anterior, como estaba entonces).
    expect((await catalogoRep(e.adm, [suc[0].codigo])).detalle.find((l) => l.clave === n)!.codigo).toBe(e.jabon);
    expect((await catalogoRep(e.adm, [suc[0].codigo], antesN)).detalle.find((l) => l.clave === n)!.codigo).toBe(e.sueldos);
    expect((await detalleGasto(sql, e.adm, suc[0].codigo, n))!.reclasificaciones.map((x) => x.motivo)).toEqual(["No era sueldo: era jabón"]);
    // Y se puede volver a restringir, también con vista previa y confirmación.
    const z = await reclasificarPartidas(sql, e.dg, suc[0].codigo, { clave: n, lineas: [{ orden: 1, categoria: e.c_sueldos }], motivo: "Sí era sueldo: se revisó", confirmar: false }, PRUEBAS);
    expect(z.ok && z.previa.pierden).toContain("Administración RX");
  });

  it("pasar todo el gasto a una cuenta restringida: con el periodo obligatorio, la separación y la confirmación del cambio de acceso", async () => {
    const c = await gasto(suc[0], [[e.c_jabon, "150"]]);
    const una = (x: { desde?: string; hasta?: string; confirmoAcceso?: boolean }) =>
      reclasificar(e.dg, suc[0], c, [{ orden: 1, categoria: e.c_quincena, periodoDesde: x.desde, periodoHasta: x.hasta }], { motivo: "Siempre fue la quincena; se registró mal", confirmoAcceso: x.confirmoAcceso });
    expect(await una({})).toEqual({ ok: false, error: "periodo_requerido" });
    expect(await una({ desde: "2026-12-01", hasta: "2026-12-15" })).toMatchObject({ ok: false, error: "confirmar_acceso", previa: { pierden: expect.arrayContaining(["Administración RX"]), ganan: [] } });
    expect(await una({ desde: "2026-12-01", hasta: "2026-12-15", confirmoAcceso: true })).toMatchObject({ ok: true, guardado: true });
    expect(await detalleGasto(sql, e.adm, suc[0].codigo, c)).toBeNull();
  });

  it("antes del pago cuenta la versión vigente de la solicitud: si una corrección cambia el acceso, lo muestra y exige confirmación", async () => {
    const pedir = async (categoria: string) => {
      const r = await solicitarGasto(sql, e.dg, suc[0].codigo, { concepto: "Solicitud ficticia para corregir", categoria, importe: "80", proveedor: `Proveedor ${randomUUID().slice(0, 6)}`,
        nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
      if (!r.ok) throw new Error(r.error);
      return r.clave;
    };
    const corregir = (c: string, version: number, categoria: string, confirmoAcceso?: boolean) => corregirGasto(sql, e.dg, suc[0].codigo, {
      concepto: "Solicitud ficticia para corregir", categoria, importe: "80", proveedor: "Proveedor corregido", nota: "",
      clave: c, version, motivo: "Se eligió mal la subcuenta", confirmoAcceso }, PRUEBAS);
    // De restringida a no restringida: Administración gana acceso, con la advertencia del historial.
    const a = await pedir(e.c_sueldos);
    expect(await detalleGasto(sql, e.adm, suc[0].codigo, a)).toBeNull();
    expect(await corregir(a, 1, e.c_jabon)).toEqual({ ok: false, error: "confirmar_acceso", ganan: expect.arrayContaining(["Administración RX"]), pierden: [] });
    expect(await detalleGasto(sql, e.adm, suc[0].codigo, a)).toBeNull();
    expect(await corregir(a, 1, e.c_jabon, true)).toEqual({ ok: true });
    // Ya no se acumula la versión anterior; quien ganó acceso ve también el historial (la versión 1).
    const d = (await detalleGasto(sql, e.adm, suc[0].codigo, a))!;
    expect(d.versiones.map((v) => v.version)).toEqual([1, 2]);
    // Solo reduce el acceso (de no restringida a restringida): se muestra quién lo pierde y también exige confirmación.
    const b = await pedir(e.c_jabon);
    expect(await corregir(b, 1, e.c_sueldos)).toEqual({ ok: false, error: "confirmar_acceso", ganan: [], pierden: expect.arrayContaining(["Administración RX"]) });
    expect(await detalleGasto(sql, e.adm, suc[0].codigo, b)).not.toBeNull();
    expect(await corregir(b, 1, e.c_sueldos, true)).toEqual({ ok: true });
    expect(await detalleGasto(sql, e.adm, suc[0].codigo, b)).toBeNull();
    // Si nadie cambia de acceso, no hace falta confirmar.
    const c = await pedir(e.c_jabon);
    expect(await corregir(c, 1, e.c_utensilios)).toEqual({ ok: true });
  });

  it("«Pendientes de clasificación y revisión»: «Otros · por clasificar» y «Cambio en lo comprado»; reclasificar no resuelve la revisión", async () => {
    const o = await gasto(suc[0], [[e.c_otros, "45"]]);
    const cambio = await gasto(suc[0], [[e.c_utensilios, "200"], [e.c_hojas, "100"]], {
      desglose: [{ partida: 1, importe: "200" }, { partida: null, categoria: e.c_jabon, importe: "100" }] });
    const p = await pendientesClasificacion(sql, e.dg);
    expect(p.porClasificar.find((x) => x.clave === o)).toMatchObject({ que: `Registrado en ${e.otros} · Otros RX › Otros › Por clasificar RX`, importe: "45.00" });
    expect(p.porRevisar.find((x) => x.clave === cambio)).toMatchObject({ que: "Cambio en lo comprado · por revisar", importe: "300.00" });
    expect(p.revisaOtra.some((x) => x.clave === cambio)).toBe(false);
    // Dirección con acceso al gasto que no puede revisarlo: aparte, «Lo revisa otra persona», sin poder resolverlo.
    const a = await pendientesClasificacion(sql, e.dirA);
    expect(a.porRevisar.some((x) => x.clave === cambio)).toBe(false);
    expect(a.revisaOtra.find((x) => x.clave === cambio)).toMatchObject({ que: "Cambio en lo comprado · Lo revisa otra persona" });
    expect(await revisarCambioComprado(sql, e.dirA, suc[0].codigo, { clave: cambio, motivo: "Intento de revisión ficticio" }, PRUEBAS)).toMatchObject({ ok: false });
    // Sin Dirección: nada.
    expect(await pendientesClasificacion(sql, e.adm)).toEqual({ porClasificar: [], porRevisar: [], revisaOtra: [] });
    // Reclasificar lo de «Otros» lo saca de la lista; reclasificar lo comprado no resuelve la revisión.
    expect(await reclasificar(e.dg, suc[0], o, [{ orden: 1, categoria: e.c_jabon }])).toMatchObject({ ok: true, guardado: true });
    expect(await reclasificar(e.dg, suc[0], cambio, [{ orden: 2, categoria: e.c_utensilios }])).toMatchObject({ ok: true, guardado: true });
    const q = await pendientesClasificacion(sql, e.dg);
    expect(q.porClasificar.some((x) => x.clave === o)).toBe(false);
    expect(q.porRevisar.some((x) => x.clave === cambio)).toBe(true);
    const f = (await reporteGastos(sql, e.dg, { codigo: suc[0].codigo, desde: hoy(), hasta: hoy() }))!.filas.find((x) => x.clave === cambio)!;
    expect([f.cambioComprado, f.importe]).toEqual(["por_revisar", "300.00"]);
  });
});

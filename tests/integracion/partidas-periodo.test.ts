import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import postgresCliente from "postgres";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inflateSync } from "node:zlib";
import { excelGastos, pdfGastos } from "@/lib/archivo-gastos";
import { cambiarCatalogo, pantallaCatalogo } from "@/lib/catalogo-egresos";
import {
  comprobarAnticipo, confirmarAnticipo, corregirGasto, decidirGasto, detalleGasto, entregarAnticipo, pantallaGastos, solicitarGasto,
} from "@/lib/gastos";
import { clasificacion, prepararDescargaGastos, reporteGastos } from "@/lib/reporte-gastos";
import { abrirTurno } from "@/lib/turnos";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { aplicarMigraciones, DIRECTORIO_MIGRACIONES } from "../../scripts/migrar.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";
import { plazosDePrueba } from "./plazos-prueba";

/**
 * Catálogo de egresos, PR 5 (acordado el 17 dic 2026, 14:14; solo datos ficticios): partidas con su código, nombre y
 * ruta históricos, y el periodo que cubren. Por ahora una sola partida por versión (varias, con el PR 6).
 */
const PRUEBAS = { entorno: "pruebas" as const };
const D = "@prueba.fitnessland.invalid";
const MOTIVO = "Prueba ficticia de partidas y periodo";
function textoPdf(b: Buffer) {
  const crudo = b.toString("latin1");
  const partes: string[] = [];
  for (const m of crudo.matchAll(/\/Length (\d+)[^>]*>>\s*stream\r?\n/g)) {
    const datos = crudo.slice(m.index! + m[0].length, m.index! + m[0].length + Number(m[1]));
    let flujo: string;
    try { flujo = inflateSync(Buffer.from(datos, "latin1")).toString("latin1"); } catch { flujo = datos; }
    for (const t of flujo.matchAll(/<([0-9A-Fa-f]+)> Tj/g)) partes.push(new TextDecoder("windows-1252").decode(Buffer.from(t[1], "hex")));
  }
  return partes.join(" ");
}
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());

describe.skipIf(!URL_ADMIN)("partidas y periodo", () => {
  let sql: postgres.Sql;
  let cerrar: () => Promise<void>;
  const e: Record<string, string> = {};
  const cuenta = async (nombre: string, rol: string, general = false) => {
    const [x] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values (${nombre}, ${`pp-${randomUUID().slice(0, 8)}${D}`}, true) returning id`;
    await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${x.id}, ${rol}, ${e.s}, 'Prueba')`;
    if (general) {
      await sql`insert into alcance_general (usuario_id, rol, motivo) values (${x.id}, 'direccion', 'Prueba')`;
      await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, sin_limite, motivo) values (${x.id}, 'autorizacion.gasto', true, true, 'Prueba')`;
      await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, motivo) values (${x.id}, 'reporte.gastos_descargar', true, 'Prueba')`;
    }
    return x.id;
  };
  type Pedido = { accion: string; destino?: string; nombre?: string; tipo?: string; requierePeriodo?: boolean };
  const catalogo = async (u: string, p: Pedido) => {
    const base = { destino: "", nombre: "", tipo: "", motivo: MOTIVO, ...p };
    const v = await cambiarCatalogo(sql, u, { ...base, codigoEsperado: "", confirmar: false }, PRUEBAS);
    if (!v.ok) return v;
    return cambiarCatalogo(sql, u, { ...base, codigoEsperado: v.previa.codigo, nombreEsperado: v.previa.nombreNuevo ?? "",
                                     requierePeriodoEsperado: Boolean(v.previa.requierePeriodo), confirmar: true }, PRUEBAS);
  };
  const solicitar = (u: string, categoria: string, x: { importe?: string; periodoDesde?: string; periodoHasta?: string; proveedor?: string } = {}) =>
    solicitarGasto(sql, u, e.codigo, { concepto: "Compra ficticia", categoria, importe: x.importe ?? "100", proveedor: x.proveedor ?? "", nota: "", pagaId: "", compraDe: "",
                                         envio: randomUUID(), periodoDesde: x.periodoDesde, periodoHasta: x.periodoHasta }, PRUEBAS);
  const partidas = async (clave: string) => sql<{ version: number; orden: number; importe: string; desde: string | null; hasta: string | null; codigo: string; nombre: string; ruta: string }[]>`
    select p.version, p.orden, p.importe::text, to_char(p.periodo_desde, 'YYYY-MM-DD') as desde, to_char(p.periodo_hasta, 'YYYY-MM-DD') as hasta, p.codigo, p.nombre, p.ruta
    from gasto_partida p join gasto g on g.id = p.gasto_id where g.clave = ${clave} order by p.version, p.orden`;

  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 3 }));
    await cargarDatosPrueba(sql, PRUEBAS);
    e.codigo = `P${randomUUID().replace(/[^0-9]/g, "").slice(0, 3)}`;
    [{ id: e.s }] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${"Partidas " + e.codigo}, ${e.codigo}) returning id`;
    await plazosDePrueba(sql, e.s);
    e.dg = await cuenta("Dirección general PP", "direccion", true);
    e.dir = await cuenta("Dirección de la sucursal PP", "direccion");
    e.enc = await cuenta("Encargado PP", "encargado");
    e.caja = await cuenta("Recepción caja PP", "recepcion");
    e.rec = await cuenta("Recepción anticipo PP", "recepcion");
    const g = await catalogo(e.dg, { accion: "crear_grupo", tipo: "operativo", nombre: "Instalaciones ficticias" });
    if (!g.ok) throw new Error(g.error);
    const c = await catalogo(e.dg, { accion: "crear_cuenta", destino: g.previa.codigo, nombre: "Inmueble ficticio" });
    if (!c.ok) throw new Error(c.error);
    e.cuentaCodigo = c.previa.codigo;
    const renta = await catalogo(e.dg, { accion: "crear_subcuenta", destino: c.previa.codigo, nombre: "Renta ficticia", requierePeriodo: true });
    if (!renta.ok) throw new Error(renta.error);
    e.rentaCodigo = renta.previa.codigo;
    const luz = await catalogo(e.dg, { accion: "crear_subcuenta", destino: c.previa.codigo, nombre: "Luz ficticia" });
    if (!luz.ok) throw new Error(luz.error);
    e.luzCodigo = luz.previa.codigo;
    [{ clave: e.renta }] = await sql<{ clave: string }[]>`select clave from categoria_gasto where codigo = ${e.rentaCodigo}`;
    [{ clave: e.luz }] = await sql<{ clave: string }[]>`select clave from categoria_gasto where codigo = ${e.luzCodigo}`;
  });
  afterAll(async () => cerrar?.());

  it("al crear una subcuenta, Dirección general indica «Requiere periodo»; queda en el historial; la base lo exige", async () => {
    const p = (await pantallaCatalogo(sql, e.dg))!;
    const sub = p.grupos.flatMap((g) => g.cuentas).flatMap((c) => c.subcuentas);
    expect(sub.find((x) => x.codigo === e.rentaCodigo)!.requierePeriodo).toBe(true);
    expect(sub.find((x) => x.codigo === e.luzCodigo)!.requierePeriodo).toBe(false);
    expect(p.historial.filter((h) => h.codigo === e.rentaCodigo).map((h) => h.accion).sort()).toEqual(["crear", "requerir_periodo"]);
    // Sin el renglón de historial de Dirección general, la base no lo acepta; tampoco en las categorías de prueba.
    await expect(sql`update categoria_gasto set requiere_periodo = true where clave = ${e.luz}`).rejects.toThrow(/requiere a Dirección general/);
    await expect(sql`update categoria_gasto set requiere_periodo = true where clave = 'prueba_agua'`).rejects.toThrow(/prueba/);
    expect(await catalogo(e.dir, { accion: "requerir_periodo", destino: e.luzCodigo })).toEqual({ ok: false, error: "sin_permiso" });
    expect(await catalogo(e.dg, { accion: "requerir_periodo", destino: "00.01.01" })).toEqual({ ok: false, error: "prueba" });
    expect(await catalogo(e.dg, { accion: "requerir_periodo", destino: e.cuentaCodigo })).toEqual({ ok: false, error: "destino" });
  });

  it("periodo por partida: las dos fechas, la inicial igual o anterior a la final, puede ser futuro; obligatorio donde se requiere", async () => {
    expect(await solicitar(e.enc, e.renta)).toEqual({ ok: false, error: "periodo_requerido" });
    expect(await solicitar(e.enc, e.renta, { periodoDesde: "2026-12-01" })).toEqual({ ok: false, error: "periodo" });
    expect(await solicitar(e.enc, e.renta, { periodoDesde: "2026-12-31", periodoHasta: "2026-12-01" })).toEqual({ ok: false, error: "periodo" });
    expect(await solicitar(e.enc, e.renta, { periodoDesde: "2026-02-30", periodoHasta: "2026-03-01" })).toEqual({ ok: false, error: "periodo" });
    const r = await solicitar(e.enc, e.renta, { periodoDesde: "2027-01-01", periodoHasta: "2027-12-31", proveedor: "Arrendador ficticio" });
    if (!r.ok) throw new Error(r.error);
    e.anual = r.clave;
    expect(await partidas(r.clave)).toEqual([{
      version: 1, orden: 1, importe: "100.00", desde: "2027-01-01", hasta: "2027-12-31", codigo: e.rentaCodigo, nombre: "Renta ficticia",
      ruta: "Instalaciones ficticias › Inmueble ficticio › Renta ficticia",
    }]);
    const mismoDia = await solicitar(e.enc, e.renta, { periodoDesde: "2026-12-15", periodoHasta: "2026-12-15", proveedor: "Arrendador de un día" });
    expect(mismoDia.ok).toBe(true);
    // Opcional donde no se requiere: sin periodo, una partida por el importe.
    const l = await solicitar(e.enc, e.luz, { importe: "250.50", proveedor: "Compañía de luz ficticia" });
    if (!l.ok) throw new Error(l.error);
    e.luzGasto = l.clave;
    expect(await partidas(l.clave)).toMatchObject([{ version: 1, orden: 1, importe: "250.50", desde: null, hasta: null, codigo: e.luzCodigo }]);
    // El detalle muestra la partida y el periodo; las categorías dicen cuál lo requiere.
    const d = (await detalleGasto(sql, e.enc, e.codigo, e.anual))!;
    expect(d.versiones[0]).toMatchObject({ codigo: e.rentaCodigo, ruta: "Instalaciones ficticias › Inmueble ficticio › Renta ficticia", periodo: { desde: "2027-01-01", hasta: "2027-12-31" } });
    expect((await pantallaGastos(sql, e.enc, e.codigo))!.categorias.find((c) => c.clave === e.renta)).toMatchObject({ requierePeriodo: true });
  });

  it("indicarlo en una subcuenta existente no modifica ni invalida lo anterior; al corregir se aplica la regla vigente", async () => {
    const v = await cambiarCatalogo(sql, e.dg, { accion: "requerir_periodo", destino: e.luzCodigo, nombre: "", tipo: "", motivo: MOTIVO, codigoEsperado: "", confirmar: false }, PRUEBAS);
    expect(v).toMatchObject({ ok: true, previa: { requierePeriodo: true, periodo: { sinPagar: 1 } } });
    expect(await catalogo(e.dg, { accion: "requerir_periodo", destino: e.luzCodigo })).toMatchObject({ ok: true, guardado: true });
    expect(await partidas(e.luzGasto)).toMatchObject([{ version: 1, desde: null, hasta: null }]);
    expect(await decidirGasto(sql, e.dg, e.codigo, { clave: e.luzGasto, version: 1, decision: "rechazado", motivo: "Prueba: revisar el periodo" }, PRUEBAS)).toEqual({ ok: true });
    const base = { clave: e.luzGasto, version: 1, concepto: "Compra ficticia", categoria: e.luz, importe: "250.50", proveedor: "Compañía de luz ficticia", nota: "", motivo: "Prueba: agrego el periodo" };
    expect(await corregirGasto(sql, e.enc, e.codigo, base, PRUEBAS)).toEqual({ ok: false, error: "periodo_requerido" });
    expect(await corregirGasto(sql, e.enc, e.codigo, { ...base, periodoDesde: "2026-11-01", periodoHasta: "2026-11-30" }, PRUEBAS)).toEqual({ ok: true });
    expect(await partidas(e.luzGasto)).toMatchObject([
      { version: 1, desde: null, hasta: null }, { version: 2, desde: "2026-11-01", hasta: "2026-11-30" },
    ]);
    // Solo el periodo también es un cambio (versión nueva).
    expect(await corregirGasto(sql, e.enc, e.codigo, { ...base, version: 2, periodoDesde: "2026-11-01", periodoHasta: "2026-11-30" }, PRUEBAS)).toEqual({ ok: false, error: "sin_cambio" });
    expect(await corregirGasto(sql, e.enc, e.codigo, { ...base, version: 2, periodoDesde: "2026-10-01", periodoHasta: "2026-10-31" }, PRUEBAS)).toEqual({ ok: true });
    // Quitarlo: vuelve a ser opcional, con su historial.
    expect(await catalogo(e.dg, { accion: "quitar_periodo", destino: e.luzCodigo })).toMatchObject({ ok: true });
    expect((await solicitar(e.enc, e.luz, { proveedor: "Luz sin periodo" })).ok).toBe(true);
    const h = (await pantallaCatalogo(sql, e.dg))!.historial.filter((x) => x.codigo === e.luzCodigo).map((x) => x.accion);
    expect(h).toEqual(["quitar_periodo", "requerir_periodo", "crear"]);
  });

  it("el código, el nombre y la ruta son los del registro: no los escribe quien registra ni cambian al renombrar; nada se edita ni se borra", async () => {
    expect(await catalogo(e.dg, { accion: "renombrar", destino: e.rentaCodigo, nombre: "Arrendamiento ficticio" })).toMatchObject({ ok: true });
    expect(await partidas(e.anual)).toMatchObject([{ nombre: "Renta ficticia", ruta: "Instalaciones ficticias › Inmueble ficticio › Renta ficticia" }]);
    await expect(sql`update gasto_partida set periodo_hasta = '2028-01-01' where codigo = ${e.rentaCodigo}`).rejects.toThrow(/no se modifica/);
    await expect(sql`delete from gasto_partida where codigo = ${e.rentaCodigo}`).rejects.toThrow(/no se modifica/);
    // Una versión nueva toma los datos del catálogo, no los que escriba quien la registra.
    const r = await solicitar(e.enc, e.renta, { periodoDesde: "2027-02-01", periodoHasta: "2027-02-28", proveedor: "Otro arrendador" });
    if (!r.ok) throw new Error(r.error);
    expect(await partidas(r.clave)).toMatchObject([{ nombre: "Arrendamiento ficticio", ruta: "Instalaciones ficticias › Inmueble ficticio › Arrendamiento ficticio" }]);
  });

  it("varias partidas siguen bloqueadas hasta el desglose real al pagar (PR 6); sus reglas ya están en la base", async () => {
    const [{ id: gastoId }] = await sql<{ id: string }[]>`select id from gasto where clave = ${e.anual}`;
    await expect(sql`insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta)
                     values (${gastoId}, 1, 2, ${e.luz}, 10, '', '', '')`).rejects.toThrow(/todavía no están disponibles/);
    // Con el bloqueo apagado solo dentro de esta prueba: suman exactamente el total y no mezclan cuentas restringidas con otras.
    const conVarias = (fn: (tx: postgres.TransactionSql) => Promise<unknown>) => sql.begin(async (tx) => {
      await tx`alter table gasto_partida disable trigger una_partida_por_ahora`;
      await fn(tx);
      await tx`alter table gasto_partida enable trigger una_partida_por_ahora`;
    });
    const nueva = async (tx: postgres.TransactionSql, categoria: string, importe: string) => {
      const [g] = await tx<{ id: string }[]>`insert into gasto (sucursal_id, sucursal_paga_id, solicitado_por, clave_envio, numero, clave)
                                              values (${e.s}, ${e.s}, ${e.dg}, ${randomUUID()}, 0, '') returning id`;
      await tx`insert into gasto_version (gasto_id, version, concepto, categoria, importe, registrada_por) values (${g.id}, 1, 'Compra ficticia mixta', ${categoria}, ${importe}, ${e.dg})`;
      return g.id;
    };
    await expect(conVarias(async (tx) => {
      const g = await nueva(tx, e.luz, "100");
      await tx`insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta) values (${g}, 1, 1, ${e.luz}, 60, '', '', '')`;
      await tx`insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta) values (${g}, 1, 2, 'prueba_otros', 30, '', '', '')`;
    })).rejects.toThrow(/sumar exactamente el importe/);
    // Una cuenta restringida (marcada por Dirección general con su vista previa) no se mezcla con otras.
    const g2 = await catalogo(e.dg, { accion: "crear_cuenta", destino: e.cuentaCodigo.slice(0, 2), nombre: "Sueldos ficticios" });
    if (!g2.ok) throw new Error(g2.error);
    const sueldo = await catalogo(e.dg, { accion: "crear_subcuenta", destino: g2.previa.codigo, nombre: "Nómina ficticia" });
    if (!sueldo.ok) throw new Error(sueldo.error);
    const [{ clave: nomina }] = await sql<{ clave: string }[]>`select clave from categoria_gasto where codigo = ${sueldo.previa.codigo}`;
    await sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, todas_las_sucursales, otorgado_por, motivo) values (${e.dg}, true, true, ${e.dg}, ${MOTIVO})`;
    expect(await catalogo(e.dg, { accion: "restringir", destino: g2.previa.codigo })).toMatchObject({ ok: true });
    await expect(conVarias(async (tx) => {
      const g = await nueva(tx, nomina, "100");
      await tx`insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta) values (${g}, 1, 1, ${nomina}, 70, '', '', '')`;
      await tx`insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta) values (${g}, 1, 2, 'prueba_otros', 30, '', '', '')`;
    })).rejects.toThrow(/No se mezclan partidas de cuentas restringidas/);
    // Con varias cuentas restringidas, consultar el gasto exige acceso a todas (sin desglose parcial).
    const g3 = await catalogo(e.dg, { accion: "crear_cuenta", destino: e.cuentaCodigo.slice(0, 2), nombre: "Asesoría ficticia" });
    if (!g3.ok) throw new Error(g3.error);
    const legal = await catalogo(e.dg, { accion: "crear_subcuenta", destino: g3.previa.codigo, nombre: "Legal ficticio" });
    if (!legal.ok) throw new Error(legal.error);
    const [{ clave: claveLegal, cuenta_id: cuentaLegal }] = await sql<{ clave: string; cuenta_id: string }[]>`select clave, cuenta_id from categoria_gasto where codigo = ${legal.previa.codigo}`;
    expect(await catalogo(e.dg, { accion: "restringir", destino: g3.previa.codigo })).toMatchObject({ ok: true });
    let mixto = "";
    await conVarias(async (tx) => {
      mixto = await nueva(tx, nomina, "100");
      await tx`insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta) values (${mixto}, 1, 1, ${nomina}, 70, '', '', '')`;
      await tx`insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta) values (${mixto}, 1, 2, ${claveLegal}, 30, '', '', '')`;
    });
    await sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, cuentas, todas_las_sucursales, otorgado_por, motivo)
              values (${e.dir}, false, ${[cuentaLegal]}, true, ${e.dg}, ${MOTIVO})`;
    const [{ solo, todas }] = await sql<{ solo: boolean; todas: boolean }[]>`select egreso_visible(${e.dir}, ${mixto}) as solo, egreso_visible(${e.dg}, ${mixto}) as todas`;
    expect({ solo, todas }).toEqual({ solo: false, todas: true });
    const [{ clave: claveMixto }] = await sql<{ clave: string }[]>`select clave from gasto where id = ${mixto}`;
    expect(await detalleGasto(sql, e.dir, e.codigo, claveMixto)).toBeNull();
    // Se deja el catálogo como estaba para las demás pruebas.
    for (const c of [g2.previa.codigo, g3.previa.codigo]) {
      const q = await cambiarCatalogo(sql, e.dg, { accion: "quitar_restriccion", destino: c, nombre: "", tipo: "", motivo: MOTIVO, codigoEsperado: c, confirmar: true, confirmarQuitar: true }, PRUEBAS);
      expect(q).toMatchObject({ ok: true });
    }
  });

  it("el reporte, el Excel y el excedente de un anticipo llevan el periodo; no reparte el gasto por meses", async () => {
    const t = await abrirTurno(sql, e.caja, e.codigo, { bolsa: "1000.00", cajon: "0.00" }, PRUEBAS);
    if (!t.ok) throw new Error(t.error);
    const r = await solicitar(e.enc, e.renta, { importe: "300", periodoDesde: "2026-12-01", periodoHasta: "2027-02-28", proveedor: "Arrendador trimestral" });
    if (!r.ok) throw new Error(r.error);
    expect(await decidirGasto(sql, e.dg, e.codigo, { clave: r.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
    expect(await entregarAnticipo(sql, e.caja, e.codigo, { clave: r.clave, version: 1, lugar: "bolsa_visitas", recibe: e.rec }, PRUEBAS)).toEqual({ ok: true });
    expect(await confirmarAnticipo(sql, e.rec, e.codigo, { clave: r.clave }, PRUEBAS)).toEqual({ ok: true });
    const c = await comprobarAnticipo(sql, e.rec, e.codigo, { clave: r.clave, gastado: "350", pagadoEl: hoy(), aQuien: "", envio: randomUUID(), tipo: "nota", folio: "", motivoSin: "" }, PRUEBAS);
    if (!c.ok) throw new Error(c.error);
    expect(await partidas(c.excedente!)).toMatchObject([{ importe: "50.00", desde: "2026-12-01", hasta: "2027-02-28", codigo: e.rentaCodigo }]);
    const rep = (await reporteGastos(sql, e.dg, { codigo: e.codigo, desde: hoy(), hasta: hoy() }))!;
    const filas = rep.filas.filter((f) => f.clave === r.clave || f.clave === c.excedente);
    expect(filas.map((f) => [f.clave, f.importe, f.periodo]).sort()).toEqual([
      [r.clave, "300.00", { desde: "2026-12-01", hasta: "2027-02-28" }], [c.excedente, "50.00", { desde: "2026-12-01", hasta: "2027-02-28" }],
    ].sort());
    // El total se cuenta en la fecha del pago (no se reparte por los meses del periodo).
    expect(rep.total.importe).toBe("350.00");
    const d = await prepararDescargaGastos(sql, e.dg, { codigo: e.codigo, desde: hoy(), hasta: hoy(), formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    if (!d.ok) throw new Error(d.error);
    const ExcelJS = (await import("exceljs")).default;
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load((await excelGastos(d.archivo)) as unknown as ArrayBuffer);
    const lineas: string[] = [];
    libro.eachSheet((h) => h.eachRow((f) => lineas.push((f.values as unknown[]).slice(1).map((x) => String(x ?? "")).join(" | "))));
    // Pantalla (el reporte), Excel y PDF: la misma clasificación histórica que el detalle (código · ruta) y el periodo.
    const esperado = `${e.rentaCodigo} · Instalaciones ficticias › Inmueble ficticio › Arrendamiento ficticio · periodo 2026-12-01 a 2027-02-28`;
    expect(filas.map((f) => clasificacion(f))).toEqual([esperado, esperado]);
    expect(lineas.join("\n")).toContain(esperado);
    const pdf = textoPdf(await pdfGastos({ ...d.archivo, formato: "pdf" })).replace(/\s+/g, " ");
    // El PDF usa las letras de su tipografía estándar: «›» se escribe «>».
    expect(pdf).toContain(esperado.replace(/›/g, ">"));
    expect(pdf).not.toMatch(/ficticias \? Inmueble/);
    expect((await detalleGasto(sql, e.dg, e.codigo, r.clave))!.versiones[0]).toMatchObject({
      codigo: e.rentaCodigo, ruta: "Instalaciones ficticias › Inmueble ficticio › Arrendamiento ficticio", periodo: { desde: "2026-12-01", hasta: "2027-02-28" },
    });
  });
});

/**
 * Los gastos que ya existían antes de las partidas: una base con las migraciones hasta la 0073, gastos registrados (con
 * versiones) y después la 0074. Cada versión queda con una partida por su importe, sin periodo.
 */
describe.skipIf(!URL_ADMIN)("partidas de los gastos que ya existían", () => {
  let admin: postgres.Sql;
  let sql: postgres.Sql;
  let nombre: string;
  let previas: string;
  beforeAll(async () => {
    nombre = `prueba_partidas_${Date.now()}`;
    admin = postgresCliente(URL_ADMIN!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`create database ${nombre}`);
    const url = new URL(URL_ADMIN!);
    url.pathname = `/${nombre}`;
    sql = postgresCliente(url.toString(), { max: 2, prepare: false, onnotice: () => {} });
    previas = await mkdtemp(path.join(tmpdir(), "migraciones-"));
    for (const a of (await readdir(DIRECTORIO_MIGRACIONES)).filter((a) => a < "0074")) await copyFile(path.join(DIRECTORIO_MIGRACIONES, a), path.join(previas, a));
    await aplicarMigraciones(sql, { directorio: previas });
    await cargarDatosPrueba(sql, PRUEBAS);
  });
  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    await admin?.unsafe(`drop database if exists ${nombre} with (force)`);
    await admin?.end({ timeout: 5 });
    if (previas) await rm(previas, { recursive: true, force: true });
  });

  it("una partida por versión, por su importe, con su subcuenta y ruta, sin periodo inventado", async () => {
    const [{ s }] = await sql<{ s: string }[]>`select id as s from sucursal where codigo = 'TEN'`;
    const [{ u }] = await sql<{ u: string }[]>`select id as u from usuario where activo order by correo limit 1`;
    const g = await sql.begin(async (tx) => {
      const [x] = await tx<{ id: string }[]>`insert into gasto (sucursal_id, sucursal_paga_id, solicitado_por, clave_envio, numero, clave)
                                             values (${s}, ${s}, ${u}, ${randomUUID()}, 0, '') returning id`;
      await tx`insert into gasto_version (gasto_id, version, concepto, categoria, importe, registrada_por) values (${x.id}, 1, 'Garrafones ficticios', 'prueba_agua', 120, ${u})`;
      return x;
    });
    await sql`insert into gasto_version (gasto_id, version, concepto, categoria, importe, motivo, registrada_por)
              values (${g.id}, 2, 'Garrafones ficticios', 'prueba_otros', 95.5, 'Prueba: corrección', ${u})`;
    await aplicarMigraciones(sql);
    const p = await sql<{ version: number; orden: number; categoria: string; importe: string; desde: string | null; codigo: string; ruta: string }[]>`
      select p.version, p.orden, p.categoria, p.importe::text, p.periodo_desde::text as desde, p.codigo, p.ruta from gasto_partida p where p.gasto_id = ${g.id} order by p.version`;
    const cats = await sql<{ clave: string; codigo: string; ruta: string }[]>`
      select s.clave, s.codigo, g.nombre || ' › ' || c.nombre || ' › ' || s.nombre as ruta
      from categoria_gasto s join catalogo_cuenta c on c.id = s.cuenta_id join catalogo_grupo g on g.id = c.grupo_id where s.clave in ('prueba_agua', 'prueba_otros')`;
    const de = (k: string) => cats.find((c) => c.clave === k)!;
    expect(p).toEqual([
      { version: 1, orden: 1, categoria: "prueba_agua", importe: "120.00", desde: null, codigo: de("prueba_agua").codigo, ruta: de("prueba_agua").ruta },
      { version: 2, orden: 1, categoria: "prueba_otros", importe: "95.50", desde: null, codigo: de("prueba_otros").codigo, ruta: de("prueba_otros").ruta },
    ]);
    // Todas las versiones existentes quedaron con exactamente una partida por su importe.
    const [{ faltan }] = await sql<{ faltan: number }[]>`
      select count(*)::int as faltan from gasto_version v
      where (select count(*) from gasto_partida p where p.gasto_id = v.gasto_id and p.version = v.version) <> 1
         or (select sum(importe) from gasto_partida p where p.gasto_id = v.gasto_id and p.version = v.version) <> v.importe`;
    expect(faltan).toBe(0);
  });
});

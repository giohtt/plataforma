import type postgres from "postgres";
import { randomUUID } from "node:crypto";
import { inflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { excelGastos, pdfGastos } from "@/lib/archivo-gastos";
import {
  comprobarAnticipo, confirmarAnticipo, confirmarReembolso, decidirGasto, decidirReembolso, entregarAnticipo, pagarReembolso, registrarPago, solicitarGasto,
} from "@/lib/gastos";
import { reporteCaja } from "@/lib/reporte-caja";
import { prepararDescargaGastos, reporteGastos } from "@/lib/reporte-gastos";
import { abrirTurno } from "@/lib/turnos";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";
import { plazosDePrueba } from "./plazos-prueba";

/**
 * Total gastado con un excedente de anticipo (8 dic 2026, 17:38; solo datos ficticios). Al comprobar y declarar que se
 * pagaron $170 con un anticipo de $100, el total gastado incluye $170 una sola vez: $100 del anticipo y $70 de dinero
 * personal pendientes de autorización. La caja solo muestra la salida de $100. Autorizar y registrar después esos $70
 * no vuelve a aumentar el total; el reembolso tampoco: solo produce su movimiento de dinero cuando se paga. Se revisa
 * en el reporte (lo que muestra la pantalla), Excel y PDF, con cortes en cada paso.
 */
let sql: postgres.Sql;
let cerrar: () => Promise<void>;
const PRUEBAS = { entorno: "pruebas" as const };
const D = "@prueba.fitnessland.invalid";
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
const e: Record<string, string> = {};
const cortes: Record<string, string> = {};

async function cuenta(nombre: string, rol: string, general = false) {
  const [x] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values (${nombre}, ${`et-${randomUUID().slice(0, 8)}${D}`}, true) returning id`;
  await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${x.id}, ${rol}, ${e.s}, 'Prueba')`;
  if (general) {
    await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, sin_limite, motivo) values (${x.id}, 'autorizacion.gasto', ${e.s}, true, 'Prueba')`;
    for (const p of ["reporte.gastos_descargar", "reporte.caja"]) await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, motivo) values (${x.id}, ${p}, ${e.s}, 'Prueba')`;
  }
  return x.id;
}
async function textoExcel(b: Buffer) {
  const ExcelJS = (await import("exceljs")).default;
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(b as unknown as ArrayBuffer);
  const l: string[] = [];
  libro.eachSheet((h) => h.eachRow((f) => l.push((f.values as unknown[]).slice(1).map((v) => String(v ?? "")).join(" | "))));
  return l.join("\n");
}
function textoPdf(b: Buffer) {
  const crudo = b.toString("latin1");
  const partes: string[] = [];
  for (const m of crudo.matchAll(/\/Length (\d+)[^>]*>>\s*stream\r?\n/g)) {
    const datos = crudo.slice(m.index! + m[0].length, m.index! + m[0].length + Number(m[1]));
    let flujo: string;
    try { flujo = inflateSync(Buffer.from(datos, "latin1")).toString("latin1"); } catch { flujo = datos; }
    for (const t of flujo.matchAll(/<([0-9A-Fa-f]+)> Tj/g)) partes.push(Buffer.from(t[1], "hex").toString("latin1"));
  }
  return partes.join(" ");
}
const marca = async (k: string) => { await new Promise((r) => setTimeout(r, 30)); cortes[k] = new Date().toISOString(); await new Promise((r) => setTimeout(r, 30)); };

/** Total gastado y filas del reporte (lo que muestra la pantalla), del Excel y del PDF, al corte dado. */
async function totales(corte?: string) {
  const r = (await reporteGastos(sql, e.dir, { codigo: e.codigo, desde: hoy(), hasta: hoy(), corte }))!;
  const d = await prepararDescargaGastos(sql, e.dir, { codigo: e.codigo, desde: hoy(), hasta: hoy(), corte, formato: "xlsx", contenido: "detalle" }, PRUEBAS);
  if (!d.ok) throw new Error(d.error);
  const excel = await textoExcel(await excelGastos(d.archivo));
  const pdf = textoPdf(await pdfGastos({ ...d.archivo, formato: "pdf" }));
  const totalExcel = /Total gastado en el periodo \| (\d+) \| ([\d.]+)/.exec(excel);
  return {
    pantalla: r.total, filas: r.filas.map((f) => [f.clave, f.importe, f.origen, f.declarado]).sort(),
    excel: totalExcel ? { n: Number(totalExcel[1]), importe: Number(totalExcel[2]).toFixed(2) } : null,
    pdf,
  };
}

describe.skipIf(!URL_ADMIN)("total gastado con un excedente de anticipo", () => {
  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 3 }));
    await cargarDatosPrueba(sql, PRUEBAS);
    e.codigo = `E${randomUUID().replace(/[^0-9]/g, "").slice(0, 3)}`;
    [{ id: e.s }] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${"Excedente " + e.codigo}, ${e.codigo}) returning id`;
    await plazosDePrueba(sql, e.s);
    e.dir = await cuenta("Dirección ET", "direccion", true);
    e.enc = await cuenta("Encargado ET", "encargado");
    e.caja = await cuenta("Recepción caja ET", "recepcion");
    e.rec = await cuenta("Recepción anticipo ET", "recepcion");
    const t = await abrirTurno(sql, e.caja, e.codigo, { bolsa: "1000.00", cajon: "0.00" }, PRUEBAS);
    if (!t.ok) throw new Error(t.error);
    const s = await solicitarGasto(sql, e.enc, e.codigo, { concepto: "Pintura ficticia", categoria: "prueba_otros", importe: "100", proveedor: "Tlapalería ficticia", nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
    if (!s.ok) throw new Error(s.error);
    e.clave = s.clave;
    expect(await decidirGasto(sql, e.dir, e.codigo, { clave: e.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
    expect(await entregarAnticipo(sql, e.caja, e.codigo, { clave: e.clave, version: 1, lugar: "bolsa_visitas", recibe: e.rec }, PRUEBAS)).toEqual({ ok: true });
    expect(await confirmarAnticipo(sql, e.rec, e.codigo, { clave: e.clave }, PRUEBAS)).toEqual({ ok: true });
  });
  afterAll(async () => cerrar?.());

  it("$170 una sola vez desde la comprobación; la caja, solo $100; autorizar, registrar y reembolsar no lo aumentan; cada corte ve lo suyo", async () => {
    await marca("antes");
    const r = await comprobarAnticipo(sql, e.rec, e.codigo,
      { clave: e.clave, gastado: "170", pagadoEl: hoy(), aQuien: "", envio: randomUUID(), tipo: "nota", folio: "", motivoSin: "" }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    e.ex = r.excedente!;
    await marca("comprobado");

    // Al comprobar: $170 = $100 del anticipo + $70 declarados con dinero personal (por autorizar), una vez cada uno.
    const t1 = await totales();
    expect(t1.pantalla).toEqual({ n: 2, importe: "170.00" });
    expect(t1.filas).toEqual([[e.clave, "100.00", "anticipo", false], [e.ex, "70.00", "dinero_personal", true]].sort());
    expect(t1.excel).toEqual({ n: 2, importe: "170.00" });
    expect(t1.pdf).toContain("$170.00");
    // Los $70 no se repiten «aparte» como por autorizar.
    const aparte = (await reporteGastos(sql, e.dir, { codigo: e.codigo, desde: hoy(), hasta: hoy() }))!.aparteDetalle.map((x) => x.clave);
    expect(aparte).not.toContain(e.ex);
    // La caja: solo la salida del anticipo.
    const caja = async (corte?: string) => (await reporteCaja(sql, e.dir, { codigo: e.codigo, corte }))!.filas[0].gastos.movimientos;
    expect(await caja()).toEqual({
      gastos: { n: 0, importe: "0.00" }, anticipos: { n: 1, importe: "-100.00" }, cambios: { n: 0, importe: "0.00" }, reembolsos: { n: 0, importe: "0.00" },
    });

    // Autorizar después y registrar el pago de los $70: el total no vuelve a subir; esa fila sustituye a la declarada.
    expect(await decidirGasto(sql, e.dir, e.codigo, { clave: e.ex, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
    await marca("autorizado");
    expect((await totales()).pantalla).toEqual({ n: 2, importe: "170.00" });
    expect(await registrarPago(sql, e.rec, e.codigo, { clave: e.ex, version: 1, origen: "dinero_personal", importe: "70", aQuien: "", pagadoEl: hoy(), cuenta: "", referencia: "",
                                                      tipo: "", folio: "", motivoSin: "" }, PRUEBAS)).toEqual({ ok: true });
    await marca("registrado");
    const t2 = await totales();
    expect(t2.pantalla).toEqual({ n: 2, importe: "170.00" });
    expect(t2.filas).toEqual([[e.clave, "100.00", "anticipo", false], [e.ex, "70.00", "dinero_personal", false]].sort());
    expect(t2.excel).toEqual({ n: 2, importe: "170.00" });
    expect(t2.pdf).toContain("$170.00");
    expect(await caja()).toMatchObject({ anticipos: { n: 1, importe: "-100.00" }, reembolsos: { n: 0, importe: "0.00" } });

    // Reembolso de la bolsa: solo su movimiento de dinero; el total gastado no cambia.
    expect(await decidirReembolso(sql, e.dir, e.codigo, { clave: e.ex, decision: "autorizado", motivo: "Prueba: el comprobante está en la compra original" }, PRUEBAS)).toEqual({ ok: true });
    expect(await pagarReembolso(sql, e.caja, e.codigo, { clave: e.ex, origen: "bolsa_visitas", cuenta: "", referencia: "" }, PRUEBAS)).toEqual({ ok: true });
    expect(await confirmarReembolso(sql, e.rec, e.codigo, { clave: e.ex }, PRUEBAS)).toEqual({ ok: true });
    const t3 = await totales();
    expect(t3.pantalla).toEqual({ n: 2, importe: "170.00" });
    expect(t3.excel).toEqual({ n: 2, importe: "170.00" });
    expect(t3.pdf).toContain("$170.00");
    expect(await caja()).toMatchObject({ anticipos: { n: 1, importe: "-100.00" }, reembolsos: { n: 1, importe: "-70.00" } });

    // Cortes: cada uno ve lo registrado hasta entonces, sin duplicar.
    const antes = await totales(cortes.antes);
    expect(antes.pantalla).toEqual({ n: 0, importe: "0.00" });
    expect(antes.excel).toEqual({ n: 0, importe: "0.00" });
    for (const k of ["comprobado", "autorizado"]) {
      const x = await totales(cortes[k]);
      expect(x.pantalla).toEqual({ n: 2, importe: "170.00" });
      expect(x.filas).toEqual([[e.clave, "100.00", "anticipo", false], [e.ex, "70.00", "dinero_personal", true]].sort());
      expect(x.excel).toEqual({ n: 2, importe: "170.00" });
      expect(x.pdf).toContain("$170.00");
    }
    const reg = await totales(cortes.registrado);
    expect(reg.filas).toEqual([[e.clave, "100.00", "anticipo", false], [e.ex, "70.00", "dinero_personal", false]].sort());
    expect(await caja(cortes.registrado)).toMatchObject({ reembolsos: { n: 0, importe: "0.00" } });
  });
});

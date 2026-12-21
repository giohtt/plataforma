import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { inflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { excelGastos, pdfGastos } from "@/lib/archivo-gastos";
import { cambiarCatalogo } from "@/lib/catalogo-egresos";
import {
  comprobarAnticipo, confirmarAnticipo, corregirGasto, decidirGasto, detalleGasto, entregarAnticipo, registrarGastoPagado, registrarPago, solicitarGasto,
  variasPartidasDisponibles,
} from "@/lib/gastos";
import { clasificacion, prepararDescargaGastos, reporteGastos } from "@/lib/reporte-gastos";
import { abrirTurno } from "@/lib/turnos";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";
import { plazosDePrueba } from "./plazos-prueba";

/**
 * Circuito completo con varias partidas (PR 6, parte 4; solo datos ficticios): solicitud, corrección, autorización,
 * pago, anticipo, excedente, gasto ya pagado y reportes, con controles de acceso e importes únicos (habilitadas en 0078).
 */
const PRUEBAS = { entorno: "pruebas" as const };
const D = "@prueba.fitnessland.invalid";
const MOTIVO = "Prueba ficticia del circuito con partidas";
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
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

describe.skipIf(!URL_ADMIN)("circuito completo con varias partidas", () => {
  let sql: postgres.Sql;
  let cerrar: () => Promise<void>;
  const e: Record<string, string> = {};
  const cuenta = async (nombre: string, rol: string, general = false) => {
    const [x] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values (${nombre}, ${`cp-${randomUUID().slice(0, 8)}${D}`}, true) returning id`;
    await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${x.id}, ${rol}, ${e.s}, 'Prueba')`;
    if (general) {
      await sql`insert into alcance_general (usuario_id, rol, motivo) values (${x.id}, 'direccion', 'Prueba')`;
      await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, sin_limite, motivo) values (${x.id}, 'autorizacion.gasto', true, true, 'Prueba')`;
      await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, motivo) values (${x.id}, 'reporte.gastos_descargar', true, 'Prueba')`;
    }
    return x.id;
  };
  const catalogo = async (p: { accion: string; destino?: string; nombre?: string; tipo?: string }) => {
    const base = { destino: "", nombre: "", tipo: "", motivo: MOTIVO, ...p };
    const v = await cambiarCatalogo(sql, e.dg, { ...base, codigoEsperado: "", confirmar: false }, PRUEBAS);
    if (!v.ok) throw new Error(v.error);
    const r = await cambiarCatalogo(sql, e.dg, { ...base, codigoEsperado: v.previa.codigo, nombreEsperado: v.previa.nombreNuevo ?? "", confirmar: true }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    return r.previa.codigo;
  };
  const clave = async (codigo: string) => (await sql<{ clave: string }[]>`select clave from categoria_gasto where codigo = ${codigo}`)[0].clave;
  type P = { categoria: string; importe: string; periodoDesde?: string; periodoHasta?: string };
  const solicitar = (u: string, partidas: P[], x: { proveedor?: string } = {}) => solicitarGasto(sql, u, e.codigo, {
    concepto: "Compra ficticia en varias subcuentas", categoria: "", importe: "", proveedor: x.proveedor ?? `Proveedor ${randomUUID().slice(0, 6)}`, nota: "",
    pagaId: "", compraDe: "", envio: randomUUID(), partidas }, PRUEBAS);
  const partidasDe = async (c: string) => sql<{ version: number; orden: number; categoria: string; importe: string }[]>`
    select p.version, p.orden, p.categoria, p.importe::text as importe from gasto_partida p join gasto g on g.id = p.gasto_id where g.clave = ${c} order by p.version, p.orden`;
  const pagado = async () => (await sql<{ t: string }[]>`
    select coalesce(sum(p.importe), 0)::numeric(12, 2)::text as t from pago_gasto p join gasto g on g.id = p.gasto_id where g.sucursal_id = ${e.s}`)[0].t;

  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 3 }));
    await cargarDatosPrueba(sql, PRUEBAS);
    e.codigo = `K${randomUUID().replace(/[^0-9]/g, "").slice(0, 3)}`;
    [{ id: e.s }] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${"Circuito " + e.codigo}, ${e.codigo}) returning id`;
    await plazosDePrueba(sql, e.s);
    e.dg = await cuenta("Dirección general CP", "direccion", true);
    e.enc = await cuenta("Encargado CP", "encargado");
    e.adm = await cuenta("Administración CP", "administracion");
    e.caja = await cuenta("Recepción caja CP", "recepcion");
    e.rec = await cuenta("Recepción anticipo CP", "recepcion");
    await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, limite_monto, limite_diario, otorgada_por, motivo)
              values (${e.adm}, 'autorizacion.gasto', ${e.s}, 600, 5000, ${e.dg}, 'Prueba')`;
    await sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, todas_las_sucursales, otorgado_por, motivo) values (${e.dg}, true, true, ${e.dg}, ${MOTIVO})`;
    const g = await catalogo({ accion: "crear_grupo", tipo: "operativo", nombre: "Operación ficticia" });
    const limpieza = await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Limpieza ficticia" });
    e.limpieza = await clave(await catalogo({ accion: "crear_subcuenta", destino: limpieza, nombre: "Utensilios ficticios" }));
    e.papeleria = await clave(await catalogo({ accion: "crear_subcuenta", destino: await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Papelería ficticia" }), nombre: "Hojas ficticias" }));
    const renta = await catalogo({ accion: "crear_subcuenta", destino: limpieza, nombre: "Renta de máquina ficticia" });
    await catalogo({ accion: "requerir_periodo", destino: renta });
    e.renta = await clave(renta);
    const rem = await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Remuneraciones ficticias" });
    e.sueldos = await clave(await catalogo({ accion: "crear_subcuenta", destino: rem, nombre: "Sueldos ficticios" }));
    e.bonos = await clave(await catalogo({ accion: "crear_subcuenta", destino: rem, nombre: "Bonos ficticios" }));
    await catalogo({ accion: "restringir", destino: rem });
    await catalogo({ accion: "marcar_aparte", destino: rem });
    const t = await abrirTurno(sql, e.caja, e.codigo, { bolsa: "5000.00", cajon: "0.00" }, PRUEBAS);
    if (!t.ok) throw new Error(t.error);
  });
  afterAll(async () => cerrar?.());

  it("varias partidas habilitadas: la pantalla las ofrece", async () => {
    expect(await variasPartidasDisponibles(sql)).toBe(true);
  });

  it("solicitud: cada partida con su subcuenta, importe y periodo; la suma es el importe; reglas de restricción y de solicitud aparte", async () => {
    expect(await solicitar(e.enc, [{ categoria: e.limpieza, importe: "500" }, { categoria: e.limpieza, importe: "300" }])).toEqual({ ok: false, error: "partidas" });
    expect(await solicitar(e.enc, [{ categoria: e.limpieza, importe: "500" }, { categoria: e.papeleria, importe: "0" }])).toEqual({ ok: false, error: "partidas" });
    expect(await solicitar(e.enc, [{ categoria: e.limpieza, importe: "500" }, { categoria: e.renta, importe: "300" }])).toEqual({ ok: false, error: "periodo_requerido" });
    // Quien no tiene acceso no puede usar subcuentas restringidas; con acceso, no se mezclan ni rompen «Va en solicitud aparte».
    expect(await solicitar(e.enc, [{ categoria: e.sueldos, importe: "500" }, { categoria: e.bonos, importe: "300" }])).toEqual({ ok: false, error: "categoria" });
    expect(await solicitar(e.dg, [{ categoria: e.sueldos, importe: "500" }, { categoria: e.limpieza, importe: "300" }])).toEqual({ ok: false, error: "desglose_mezcla" });
    const r = await solicitar(e.enc, [{ categoria: e.limpieza, importe: "500" }, { categoria: e.renta, importe: "300", periodoDesde: "2027-01-01", periodoHasta: "2027-01-31" }]);
    if (!r.ok) throw new Error(r.error);
    e.compra = r.clave;
    expect(await partidasDe(r.clave)).toEqual([{ version: 1, orden: 1, categoria: e.limpieza, importe: "500.00" }, { version: 1, orden: 2, categoria: e.renta, importe: "300.00" }]);
    const d = (await detalleGasto(sql, e.enc, e.codigo, r.clave))!;
    expect([d.gasto.importe, d.versiones[0].partidas.length, d.versiones[0].partidas[1].periodo]).toEqual(["800.00", 2, { desde: "2027-01-01", hasta: "2027-01-31" }]);
    const rr = await solicitar(e.dg, [{ categoria: e.sueldos, importe: "700" }, { categoria: e.bonos, importe: "300" }]);
    if (!rr.ok) throw new Error(rr.error);
    e.nomina = rr.clave;
  });

  it("corrección: aplica las reglas vigentes y conserva la versión anterior; los límites revisan la compra completa", async () => {
    const base = { concepto: "Compra ficticia en varias subcuentas", categoria: "", importe: "", nota: "", clave: e.compra, version: 1, motivo: "Ajuste ficticio de importes" };
    const prov = (await detalleGasto(sql, e.enc, e.codigo, e.compra))!.gasto.proveedor ?? "";
    const mismas = [{ categoria: e.limpieza, importe: "500" }, { categoria: e.renta, importe: "300", periodoDesde: "2027-01-01", periodoHasta: "2027-01-31" }];
    expect(await corregirGasto(sql, e.enc, e.codigo, { ...base, proveedor: prov, partidas: mismas }, PRUEBAS)).toEqual({ ok: false, error: "sin_cambio" });
    expect(await corregirGasto(sql, e.enc, e.codigo, { ...base, proveedor: prov, partidas: [{ categoria: e.limpieza, importe: "550" }, { categoria: e.renta, importe: "300", periodoDesde: "2027-01-01", periodoHasta: "2027-01-31" }] }, PRUEBAS)).toEqual({ ok: true });
    expect((await partidasDe(e.compra)).map((p) => [p.version, p.orden, p.importe])).toEqual([[1, 1, "500.00"], [1, 2, "300.00"], [2, 1, "550.00"], [2, 2, "300.00"]]);
    // Las partidas de una versión registrada no se agregan, modifican ni borran (ni se vacía la tabla): se corrige con
    // una versión nueva, y la anterior se conserva.
    const [{ id: gid }] = await sql<{ id: string }[]>`select id from gasto where clave = ${e.compra}`;
    await expect(sql`insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta)
                     values (${gid}, 2, 3, ${e.papeleria}, 10, '', '', '')`).rejects.toThrow(/se registran con su versión/);
    await expect(sql`insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta)
                     values (${gid}, 1, 3, ${e.papeleria}, 10, '', '', '')`).rejects.toThrow(/se registran con su versión/);
    await expect(sql`update gasto_partida set importe = 1 where gasto_id = ${gid} and version = 1 and orden = 1`).rejects.toThrow(/no se modifica/);
    await expect(sql`update gasto_partida set categoria = ${e.papeleria} where gasto_id = ${gid} and version = 2 and orden = 1`).rejects.toThrow(/no se modifica/);
    await expect(sql`delete from gasto_partida where gasto_id = ${gid} and version = 2 and orden = 2`).rejects.toThrow(/no se modifica/);
    await expect(sql`truncate gasto_partida cascade`).rejects.toThrow();
    await expect(sql`update gasto_version set importe = 1 where gasto_id = ${gid} and version = 1`).rejects.toThrow();
    expect((await partidasDe(e.compra)).map((p) => [p.version, p.orden, p.importe])).toEqual([[1, 1, "500.00"], [1, 2, "300.00"], [2, 1, "550.00"], [2, 2, "300.00"]]);
    // Administración tiene facultad hasta $600 por gasto: la compra completa es de $850.
    expect(await decidirGasto(sql, e.adm, e.codigo, { clave: e.compra, version: 2, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: false, error: "limite" });
    expect(await decidirGasto(sql, e.dg, e.codigo, { clave: e.compra, version: 2, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
  });

  it("pago, anticipo con excedente y gasto ya pagado: cada importe una vez; pantalla, Excel y PDF iguales; acceso respetado", async () => {
    // Pago directo con su desglose real (precios distintos de lo mismo: variación, sin otra autorización).
    expect(await registrarPago(sql, e.adm, e.codigo, { clave: e.compra, version: 2, origen: "transferencia", importe: "820", aQuien: "", pagadoEl: hoy(), cuenta: "Cuenta ficticia",
      referencia: "TRF-901", tipo: "ticket", folio: "", motivoSin: "", desglose: { lineas: [{ partida: 1, importe: "560" }, { partida: 2, importe: "260" }], confirmo: false } }, PRUEBAS)).toEqual({ ok: true });
    // Restringido: autorizado y pagado por transferencia (el efectivo para restringidos sigue pendiente).
    expect(await decidirGasto(sql, e.dg, e.codigo, { clave: e.nomina, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
    expect(await registrarPago(sql, e.dg, e.codigo, { clave: e.nomina, version: 1, origen: "transferencia", importe: "1000", aQuien: "", pagadoEl: hoy(), cuenta: "Cuenta ficticia",
      referencia: "TRF-902", tipo: "ticket", folio: "", motivoSin: "", desglose: { lineas: [{ partida: 1, importe: "700" }, { partida: 2, importe: "300" }], confirmo: true } }, PRUEBAS)).toEqual({ ok: true });
    // Anticipo con excedente: la parte del excedente de cada línea suma la diferencia.
    const a = await solicitar(e.enc, [{ categoria: e.limpieza, importe: "200" }, { categoria: e.papeleria, importe: "100" }]);
    if (!a.ok) throw new Error(a.error);
    expect(await decidirGasto(sql, e.dg, e.codigo, { clave: a.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
    expect(await entregarAnticipo(sql, e.caja, e.codigo, { clave: a.clave, version: 1, lugar: "bolsa_visitas", recibe: e.rec }, PRUEBAS)).toEqual({ ok: true });
    expect(await confirmarAnticipo(sql, e.rec, e.codigo, { clave: a.clave }, PRUEBAS)).toEqual({ ok: true });
    const c = await comprobarAnticipo(sql, e.rec, e.codigo, { clave: a.clave, gastado: "330", pagadoEl: hoy(), aQuien: "", envio: randomUUID(), tipo: "nota", folio: "", motivoSin: "",
      desglose: { lineas: [{ partida: 1, importe: "220", excedente: "30" }, { partida: 2, importe: "110", excedente: "0" }], confirmo: false } }, PRUEBAS);
    if (!c.ok) throw new Error(c.error);
    expect(await decidirGasto(sql, e.dg, e.codigo, { clave: c.excedente!, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
    expect(await registrarPago(sql, e.rec, e.codigo, { clave: c.excedente!, version: 1, origen: "dinero_personal", importe: "30", aQuien: "", pagadoEl: hoy(), cuenta: "", referencia: "",
      tipo: "nota", folio: "", motivoSin: "" }, PRUEBAS)).toEqual({ ok: true });
    // Gasto ya pagado con varias partidas: su desglose es lo registrado.
    const y = await registrarGastoPagado(sql, e.adm, e.codigo, { concepto: "Compra ficticia ya pagada", categoria: "", importe: "", proveedor: "Proveedor ficticio ya pagado", nota: "",
      partidas: [{ categoria: e.limpieza, importe: "40" }, { categoria: e.papeleria, importe: "60" }], pagaId: "", origen: "transferencia", pagadoPor: e.adm, pagadoEl: hoy(),
      turno: "", aQuien: "", cuenta: "Cuenta ficticia", referencia: "TRF-903", motivoPagado: "Urgencia ficticia", tipo: "ticket", folio: "", motivoSin: "", envio: randomUUID() }, PRUEBAS);
    if (!y.ok) throw new Error(y.error);
    expect((await sql<{ desglose: string; n: number }[]>`
      select p.desglose, (select count(*)::int from pago_partida x where x.pago_id = p.id) as n from pago_gasto p join gasto g on g.id = p.gasto_id where g.clave = ${y.clave}`)[0])
      .toEqual({ desglose: "igual_al_registrado", n: 2 });

    // Importes únicos: el total del reporte es la suma de los pagos (820 + 1000 + 300 + 30 + 100 = 2250).
    const r = (await reporteGastos(sql, e.dg, { codigo: e.codigo, desde: hoy(), hasta: hoy() }))!;
    expect(r.total.importe).toBe("2250.00");
    expect(await pagado()).toBe("2250.00");
    expect(r.vistas.categoria.reduce((n, x) => n + Math.round(Number(x.importe) * 100), 0)).toBe(225000);
    expect(clasificacion(r.filas.find((x) => x.clave === e.compra)!)).toMatch(/Utensilios ficticios: \$560\.00 \(solicitado \$550\.00; \+\$10\.00\)/);
    const d = await prepararDescargaGastos(sql, e.dg, { codigo: e.codigo, desde: hoy(), hasta: hoy(), formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    if (!d.ok) throw new Error(d.error);
    const libro = new (await import("exceljs")).default.Workbook();
    await libro.xlsx.load((await excelGastos(d.archivo)) as unknown as ArrayBuffer);
    const filas: string[] = [];
    libro.eachSheet((h) => h.eachRow((f) => filas.push((f.values as unknown[]).slice(1).map((x) => String(x ?? "")).join(" | "))));
    expect(filas.find((f) => f.startsWith("Total gastado en el periodo"))).toBe(`Total gastado en el periodo | ${r.total.n} | 2250`);
    expect(textoPdf(await pdfGastos({ ...d.archivo, formato: "pdf" }))).toContain(`Total gastado en el periodo ${r.total.n} $2,250.00`);
    // Acceso: quien no tiene acceso no ve el egreso restringido ni sus partidas, y su total no lo incluye.
    expect(await detalleGasto(sql, e.adm, e.codigo, e.nomina)).toBeNull();
    const ra = (await reporteGastos(sql, e.adm, { codigo: e.codigo, desde: hoy(), hasta: hoy() }))!;
    expect(ra).not.toBeNull();
    expect(ra.filas.some((x) => x.clave === e.nomina)).toBe(false);
    expect(ra.total.importe).toBe("1250.00");
  });
});

import type postgres from "postgres";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cambiarCatalogo } from "@/lib/catalogo-egresos";
import { detalleDiferencias } from "@/lib/diferencias";
import { entregaEnCurso, recibirTurno, registrarEntrega } from "@/lib/entregas";
import {
  bandejaGastos, decidirGasto, detalleGasto, entregarAnticipo, marcarVisto, pantallaGastos, registrarGastoPagado, registrarPago,
  relacionarDiferencia, resolverCompraDividida, solicitarGasto,
} from "@/lib/gastos";
import { detalleCaja, prepararDescarga, reporteCaja } from "@/lib/reporte-caja";
import { excelCaja } from "@/lib/archivo-caja";
import { excelGastos } from "@/lib/archivo-gastos";
import { LEYENDA_RESTRINGIDOS, prepararDescargaGastos, reporteGastos } from "@/lib/reporte-gastos";
import { abrirTurno, estadoTurno } from "@/lib/turnos";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";
import { plazosDePrueba } from "./plazos-prueba";
import { textoSinIdentificadores } from "./texto";

/**
 * Catálogo de egresos, PR 4b-1 (acordado el 8 dic 2026, 13:27; solo datos ficticios): ocultamiento de los egresos
 * restringidos. Ninguna cuenta puede marcarse todavía (la base lo impide hasta que esté todo el ocultamiento): aquí se
 * simula la marca saltándose los disparadores solo dentro de la prueba.
 * - Sin acceso vigente: no aparecen en listas, detalle, reportes, descargas, avisos ni enlaces; la leyenda es fija.
 * - Caja y diferencias: los importes siguen contando para cuadrar, solo agregados; la diferencia no desaparece.
 * - Permiso parcial: hace falta acceso en la sucursal beneficiada y en la que paga.
 * - Compra dividida: lo oculto sigue contando para los límites; quien no ve toda la compra no la resuelve ni ve datos.
 * - Revocación: una pantalla abierta antes no permite consultar, descargar ni actuar después (lo exige la base).
 * - Bloqueo temporal: sin pagos en efectivo ni anticipos nuevos de egresos restringidos.
 */
let sql: postgres.Sql;
let cerrar: () => Promise<void>;
const PRUEBAS = { entorno: "pruebas" as const };
const NADIE = { hubo: false as const };
const D = "@prueba.fitnessland.invalid";
const MOTIVO = "Prueba ficticia de egresos restringidos";
const MOTIVO_RELACION = "Prueba: motivo ficticio que no debe verse sin acceso";
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
const e: Record<string, string> = {};
const c: Record<string, string> = {};

async function cuenta(nombre: string, asignaciones: [string, string][], general = false) {
  const [x] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values (${nombre}, ${`er-${randomUUID().slice(0, 8)}${D}`}, true) returning id`;
  for (const [rol, s] of asignaciones) await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${x.id}, ${rol}, ${s}, 'Prueba')`;
  if (general) {
    await sql`insert into alcance_general (usuario_id, rol, motivo) values (${x.id}, 'direccion', 'Prueba')`;
    // Facultades ficticias solo dentro de la prueba: reportes, descargas y autorizar sin límite.
    for (const p of ["reporte.gastos_descargar", "reporte.caja", "reporte.caja_descargar"]) {
      await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, motivo) values (${x.id}, ${p}, true, 'Prueba')`;
    }
    await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, sin_limite, motivo) values (${x.id}, 'autorizacion.gasto', true, true, 'Prueba')`;
  }
  return x.id;
}
async function catalogo(accion: string, destino: string, nombre: string, tipo = "") {
  const base = { accion, destino, nombre, tipo, motivo: MOTIVO };
  const v = await cambiarCatalogo(sql, e.general, { ...base, codigoEsperado: "", confirmar: false }, PRUEBAS);
  if (!v.ok) throw new Error(v.error);
  const r = await cambiarCatalogo(sql, e.general, { ...base, codigoEsperado: v.previa.codigo, nombreEsperado: v.previa.nombreNuevo ?? "", confirmar: true }, PRUEBAS);
  if (!r.ok) throw new Error(r.error);
  return r.previa.codigo;
}
type Pagado = Parameters<typeof registrarGastoPagado>[3];
async function pagado(u: string, codigo: string, x: Partial<Pagado>) {
  const r = await registrarGastoPagado(sql, u, codigo, {
    concepto: "Pago ficticio", categoria: "prueba_agua", importe: "10", proveedor: "", nota: "", pagaId: "", origen: "dinero_personal",
    pagadoPor: u, pagadoEl: hoy(), turno: "", aQuien: "", cuenta: "", referencia: "", motivoPagado: "Prueba ficticia: urgente",
    tipo: "ticket", folio: "", motivoSin: "", envio: randomUUID(), ...x,
  }, PRUEBAS);
  if (!r.ok) throw new Error(r.error);
  return r.clave;
}
async function solicitar(u: string, categoria: string, importe: string, proveedor: string) {
  const r = await solicitarGasto(sql, u, e.X, { concepto: `Compra ficticia ${importe}`, categoria, importe, proveedor, nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
  if (!r.ok) throw new Error(r.error);
  return r.clave;
}
const idDe = async (clave: string) => (await sql<{ id: string }[]>`select id from gasto where clave = ${clave}`)[0].id;
/** Texto de todo un resultado, también de los Map (las descargas guardan ahí el detalle). */
const texto = (x: unknown) => textoSinIdentificadores(JSON.parse(JSON.stringify(x, (_k, v) => (v instanceof Map ? [...v.entries()] : v))));
const restringidos = () => [c.abierto, c.cerrado, c.otraPaga, c.pendiente, c.compraR, c.anticipo];
async function textoExcel(b: Buffer) {
  const ExcelJS = (await import("exceljs")).default;
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(b as unknown as ArrayBuffer);
  const l: string[] = [];
  libro.eachSheet((h) => h.eachRow((f) => l.push((f.values as unknown[]).slice(1).map((v) => String(v ?? "")).join(" | "))));
  return l.join("\n");
}
const bolsa = async (u: string) => (await estadoTurno(sql, u, e.X))!.turno!.lugares.find((l) => l.tipo === "bolsa_visitas")!;

describe.skipIf(!URL_ADMIN)("egresos restringidos: ocultamiento (PR 4b-1)", () => {
  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 4 }));
    await cargarDatosPrueba(sql, PRUEBAS);
    for (const k of ["X", "Y"]) {
      e[k] = `${k}${randomUUID().replace(/[^0-9]/g, "").slice(0, 3)}`;
      [{ id: e[`s${k}`] }] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${"Restringidos " + e[k]}, ${e[k]}) returning id`;
      await plazosDePrueba(sql, e[`s${k}`]);
    }
    e.general = await cuenta("Dirección general con acceso", [["direccion", e.sX]], true);
    e.otro = await cuenta("Dirección general sin acceso", [["direccion", e.sX]], true);
    e.parcial = await cuenta("Dirección general con acceso parcial", [["direccion", e.sX]], true);
    e.sale = await cuenta("Recepción sale ER", [["recepcion", e.sX]]);
    e.entra = await cuenta("Recepción entra ER", [["recepcion", e.sX]]);
    e.rec2 = await cuenta("Recepción dos ER", [["recepcion", e.sX]]);
    e.enc = await cuenta("Encargado ER", [["encargado", e.sX]]);
    await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, limite_monto, limite_diario, motivo)
              values (${e.enc}, 'autorizacion.gasto', ${e.sX}, 500, 5000, 'Prueba')`;
    // Catálogo ficticio: una cuenta que se simulará restringida, con su subcuenta.
    const g = await catalogo("crear_grupo", "", "Remuneraciones ficticias", "operativo");
    const cu = await catalogo("crear_cuenta", g, "Sueldos ficticios");
    const sub = await catalogo("crear_subcuenta", cu, "Nómina ficticia");
    [{ id: e.cuenta }] = await sql<{ id: string }[]>`select id from catalogo_cuenta where codigo = ${cu}`;
    [{ clave: e.cat }] = await sql<{ clave: string }[]>`select clave from categoria_gasto where codigo = ${sub}`;

    // Turno 1: falta $50 en la bolsa al entregar (diferencia contra el esperado).
    const t = await abrirTurno(sql, e.sale, e.X, { bolsa: "1000.00", cajon: "500.00" }, PRUEBAS);
    if (!t.ok) throw new Error(t.error);
    e.turno1 = t.turnoId;
    const r = await registrarEntrega(sql, e.sale, e.X, { turnoId: e.turno1, conteo: { bolsa: "950", cajon: "500" }, recibe: e.entra, nota: "", apoyo: NADIE }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    e.entrega = r.entregaId;
    const x = (await entregaEnCurso(sql, e.turno1))!;
    const ok = await recibirTurno(sql, e.entra, e.X, { entregaId: x.id, version: x.version, conteo: { bolsa: "950", cajon: "500" }, aclaracion: "", apoyo: NADIE }, PRUEBAS);
    if (!ok.ok) throw new Error(JSON.stringify(ok));
    [{ id: e.dif, clave: e.claveDif }] = await sql<{ id: string; clave: string }[]>`
      select d.id, k.clave from diferencia_efectivo d join clave_diferencia k on k.clase = 'turno' and k.caso_id = d.id
      where d.entrega_id = ${e.entrega} and d.tipo = 'contra_esperado'`;
    [{ id: e.turno2 }] = await sql<{ id: string }[]>`select id from turno where sucursal_id = ${e.sX} and cerrado_en is null`;

    // Antes de marcar la cuenta (después ya no se podría pagar en efectivo):
    c.cerrado = await pagado(e.enc, e.X, { categoria: e.cat, importe: "50", origen: "bolsa_visitas", pagadoPor: e.sale, turno: e.turno1, concepto: "Nómina ficticia turno cerrado" });
    expect(await relacionarDiferencia(sql, e.general, e.X, { clave: c.cerrado, clase: "turno", caso: e.dif, decision: "relacionado", motivo: MOTIVO_RELACION }, PRUEBAS)).toEqual({ ok: true });
    c.abierto = await pagado(e.enc, e.X, { categoria: e.cat, importe: "200", origen: "bolsa_visitas", pagadoPor: e.entra, turno: e.turno2, concepto: "Nómina ficticia en efectivo" });
    c.normal = await pagado(e.enc, e.X, { importe: "30", origen: "bolsa_visitas", pagadoPor: e.entra, turno: e.turno2, concepto: "Garrafones ficticios" });
    c.otraPaga = await pagado(e.general, e.X, { categoria: e.cat, importe: "80", pagaId: e.sY, concepto: "Nómina ficticia pagada por otra sucursal" });
    c.pendiente = await solicitar(e.rec2, e.cat, "300", "PRUEBA · Pendiente");
    // Anticipo de $100 entregado de la bolsa y sin comprobar: queda fuera de caja, a cargo de Recepción dos.
    c.anticipo = await solicitar(e.sale, e.cat, "100", "PRUEBA · Anticipo ficticio");
    expect(await decidirGasto(sql, e.general, e.X, { clave: c.anticipo, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
    expect(await entregarAnticipo(sql, e.entra, e.X, { clave: c.anticipo, version: 1, lugar: "bolsa_visitas", recibe: e.rec2 }, PRUEBAS)).toEqual({ ok: true });
    // Posible compra dividida: una parte normal y una restringida, mismo proveedor, mismo día.
    c.compraN = await solicitar(e.rec2, "prueba_otros", "400", "PRUEBA · Proveedor dividido");
    c.compraR = await solicitar(e.sale, e.cat, "400", "PRUEBA · Proveedor dividido");

    // Simulación de la marca (la base todavía la impide): solo dentro de esta prueba.
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update catalogo_cuenta set restringida = true where id = ${e.cuenta}`;
    });
    // Accesos ficticios otorgados por Dirección general: a sí misma en todo; al parcial solo en la sucursal X.
    await sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, todas_las_sucursales, otorgado_por, motivo)
              values (${e.general}, true, true, ${e.general}, ${MOTIVO})`;
    [{ id: e.accesoParcial }] = await sql<{ id: string }[]>`
      insert into acceso_restringido (usuario_id, todas_las_cuentas, cuentas, todas_las_sucursales, sucursales, otorgado_por, motivo)
      values (${e.parcial}, false, ${[e.cuenta]}, false, ${[e.sX]}, ${e.general}, ${MOTIVO}) returning id`;
  });
  afterAll(async () => cerrar?.());

  it("la base solo acepta marcar o desmarcar con el renglón de historial de Dirección general (0073)", async () => {
    await expect(sql`update catalogo_cuenta set restringida = false where id = ${e.cuenta}`).rejects.toThrow(/requiere a Dirección general/);
  });


  it("sin acceso: no aparece en la lista, el detalle, la bandeja, el reporte ni la descarga; la leyenda es fija", async () => {
    const lista = (await pantallaGastos(sql, e.otro, e.X))!.gastos.map((g) => g.clave);
    expect(lista).toContain(c.normal);
    for (const k of restringidos()) expect(lista).not.toContain(k);
    for (const k of restringidos()) expect(await detalleGasto(sql, e.otro, e.X, k)).toBeNull();
    for (const b of ["por_autorizar", "sin_autorizacion"] as const) {
      expect(texto(await bandejaGastos(sql, e.otro, b))).not.toMatch(/Nómina ficticia/);
    }
    const rep = (await reporteGastos(sql, e.otro, { codigo: e.X, desde: hoy(), hasta: hoy() }))!;
    const d = await prepararDescargaGastos(sql, e.otro, { codigo: e.X, desde: hoy(), hasta: hoy(), formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    if (!d.ok) throw new Error(d.error);
    const excel = await textoExcel(await excelGastos(d.archivo));
    for (const t of [texto(rep), texto(d.archivo), excel]) {
      for (const k of restringidos()) expect(t).not.toContain(k);
      expect(t).not.toMatch(/Nómina ficticia|Sueldos ficticios/);
    }
    // La leyenda fija va en el archivo (y en la pantalla, ver la prueba de navegador), también con acceso: no revela si hay o no.
    expect(excel).toContain(LEYENDA_RESTRINGIDOS);
    expect(texto(await reporteGastos(sql, e.general, { codigo: e.X, desde: hoy(), hasta: hoy() }))).toContain(c.abierto);
    const dCon = await prepararDescargaGastos(sql, e.general, { codigo: e.X, desde: hoy(), hasta: hoy(), formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    if (!dCon.ok) throw new Error(dCon.error);
    const excelCon = await textoExcel(await excelGastos(dCon.archivo));
    expect(excelCon).toContain(LEYENDA_RESTRINGIDOS);
    expect(excelCon).toContain(c.abierto);
    expect(await detalleGasto(sql, e.general, e.X, c.abierto)).not.toBeNull();
    // Las subcuentas restringidas solo se ofrecen a quien tiene acceso.
    expect((await pantallaGastos(sql, e.otro, e.X))!.categorias.map((x) => x.clave)).not.toContain(e.cat);
    expect((await pantallaGastos(sql, e.general, e.X))!.categorias.map((x) => x.clave)).toContain(e.cat);
  });

  it("caja: el esperado no cambia; lo restringido se ve solo agregado, sin clave, concepto ni persona", async () => {
    const sin = await bolsa(e.otro);
    const con = await bolsa(e.general);
    expect(sin.esperado).toBe(con.esperado);
    expect([sin.gastos, sin.cantidadGastos, sin.anticipos, sin.cantidadAnticipos, sin.restringidos]).toEqual(["-30.00", 1, "0.00", 0, "-300.00"]);
    expect([con.gastos, con.cantidadGastos, con.anticipos, con.cantidadAnticipos, con.restringidos]).toEqual(["-230.00", 2, "-100.00", 1, "0.00"]);
    const caja = (await reporteCaja(sql, e.otro, { codigo: e.X }))!;
    const cajaCon = (await reporteCaja(sql, e.general, { codigo: e.X }))!;
    const gs = caja.filas[0].gastos;
    expect(gs.movimientos.gastos).toEqual({ n: 1, importe: "-30.00" });
    expect(gs.movimientos.anticipos).toEqual({ n: 0, importe: "0.00" });
    expect(gs.restringidas).toEqual({ salidas: "-300.00", entradas: "0.00", turnosCerrados: "50.00", fueraDeCaja: "100.00" });
    expect(gs.turnosCerrados.lista).toEqual([]);
    // Fuera de caja (14:26): solo el importe agregado, aparte de las salidas; sin claves, personas, conceptos ni cantidad;
    // no se suma otra vez como gasto ni como pendiente.
    expect(gs.fueraDeCaja).toEqual({ anticipos: { n: 0, importe: "0.00" }, cambio: { n: 0, importe: "0.00" }, lista: [] });
    expect(gs.pendientes.find((p) => p.clave === "anticipos")).toMatchObject({ n: 0, importe: "0.00", lista: [] });
    const gc = cajaCon.filas[0].gastos;
    expect(gc.restringidas).toEqual({ salidas: "0.00", entradas: "0.00", turnosCerrados: "0.00", fueraDeCaja: "0.00" });
    expect(gc.movimientos.gastos).toEqual({ n: 2, importe: "-230.00" });
    expect(gc.fueraDeCaja.anticipos).toEqual({ n: 1, importe: "100.00" });
    expect(Number(gs.totalPendientes.importe)).toBe(Number(gc.totalPendientes.importe) - 100 - 50 - 200);
    // Los saldos de cada lugar son los mismos para las dos personas.
    expect(caja.filas[0].lugares.map((l) => l.importe)).toEqual(cajaCon.filas[0].lugares.map((l) => l.importe));
    const det = (await detalleCaja(sql, e.otro, { codigo: e.X, tipo: "lugar", id: (await sql<{ id: string }[]>`select id from lugar_efectivo where sucursal_id = ${e.sX} and tipo = 'bolsa_visitas'`)[0].id }))!.detalle!;
    expect(det.eventos.map((x) => x.texto)).toContain("Salida restringida: −$200.00");
    const desc = await prepararDescarga(sql, e.otro, { codigo: e.X, formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    if (!desc.ok) throw new Error(desc.error);
    const excel = await textoExcel(await excelCaja(desc.archivo));
    expect(excel).toContain("Fuera de caja: egresos restringidos que no puedes consultar | 100 | Aparte: no se suma | Sin detalle");
    expect(excel).toContain("Salidas restringidas |  | -300 |");
    for (const t of [texto(caja), texto(det), texto(desc.archivo), excel]) {
      for (const k of restringidos()) expect(t).not.toContain(k);
      expect(t).not.toMatch(/Nómina ficticia|Recepción dos ER|Pago de un gasto autorizado: −\$200/);
    }
  });

  it("diferencias: la diferencia sigue completa; la relación con el egreso restringido no muestra clave, motivo ni enlace", async () => {
    const sin = (await detalleDiferencias(sql, e.otro, e.X, e.entrega))!;
    const con = (await detalleDiferencias(sql, e.general, e.X, e.entrega))!;
    expect(sin.relacionesGasto).toEqual([expect.objectContaining({ claveDiferencia: e.claveDif, claveGasto: null, motivo: null, decision: "relacionado" })]);
    expect(con.relacionesGasto).toEqual([expect.objectContaining({ claveGasto: c.cerrado, motivo: MOTIVO_RELACION })]);
    expect(sin.pagosPosteriores).toEqual([]);
    expect(sin.pagosPosterioresRestringidos).toBe("50.00");
    expect(con.pagosPosteriores.map((p) => p.clave)).toEqual([c.cerrado]);
    // La diferencia no desaparece ni cambia de importe.
    expect(texto(sin)).toContain(e.claveDif);
    expect(sin.desglose.calculado).toBe(con.desglose.calculado);
    expect(texto(sin)).not.toContain(c.cerrado);
    expect(texto(sin)).not.toContain(MOTIVO_RELACION);
    const caso = (await detalleCaja(sql, e.otro, { codigo: e.X, tipo: "diferencia", id: e.dif }))!.detalle!;
    expect(caso.eventos.map((x) => x.texto)).toContain(`Decisión de Dirección: ${e.claveDif} relacionada con una salida restringida · no cambia importes ni cierra la diferencia`);
    expect(texto(caso)).not.toContain(MOTIVO_RELACION);
  });

  it("permiso parcial: hace falta acceso en la sucursal beneficiada y en la que paga; ni totales ni enlaces lo revelan", async () => {
    expect(await detalleGasto(sql, e.parcial, e.X, c.abierto)).not.toBeNull();
    expect(await detalleGasto(sql, e.parcial, e.X, c.otraPaga)).toBeNull();
    expect((await pantallaGastos(sql, e.parcial, e.X))!.gastos.map((g) => g.clave)).not.toContain(c.otraPaga);
    const t = texto(await reporteGastos(sql, e.parcial, { codigo: null, desde: hoy(), hasta: hoy() }));
    expect(t).toContain(c.abierto);
    expect(t).not.toContain(c.otraPaga);
    expect(t).not.toContain("Nómina ficticia pagada por otra sucursal");
  });

  it("compra dividida: lo oculto cuenta para los límites; quien no ve toda la compra no ve datos ni la resuelve", async () => {
    const sin = (await detalleGasto(sql, e.otro, e.X, c.compraN))!.compraDividida!;
    expect(sin).toMatchObject({ pendiente: true, oculta: true, total: "", miembros: [], puedeResolver: false });
    expect(texto(await detalleGasto(sql, e.otro, e.X, c.compraN))).not.toContain(c.compraR);
    // Encargado (límite $500, sin acceso): la alerta le impide autorizar y no puede resolverla.
    expect(await decidirGasto(sql, e.enc, e.X, { clave: c.compraN, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: false, error: "compra_dividida" });
    expect(await resolverCompraDividida(sql, e.otro, e.X, { clave: c.compraN, decision: "misma", motivo: MOTIVO }, PRUEBAS)).toEqual({ ok: false, error: "no_resuelve_compra" });
    // Directo en la base: rechazado antes que cualquier otra validación (ningún mensaje revela la compra).
    await expect(sql`insert into compra_dividida_decision (lote, gasto_id, gasto_version, otro_id, otro_version, decision, motivo, total, por)
                     values (${randomUUID()}, ${await idDe(c.compraN)}, 1, ${await idDe(c.compraR)}, 1, 'misma', ${MOTIVO}, 800, ${e.otro})`)
      .rejects.toThrow(/egreso restringido sin acceso/);
    // Con acceso y facultad: ve el total y la resuelve; «misma compra» aplica el límite al total ($800 > $500).
    const con = (await detalleGasto(sql, e.general, e.X, c.compraN))!.compraDividida!;
    expect(con).toMatchObject({ oculta: false, total: "800.00", puedeResolver: true });
    expect(await resolverCompraDividida(sql, e.general, e.X, { clave: c.compraN, decision: "misma", motivo: MOTIVO }, PRUEBAS)).toEqual({ ok: true });
    expect(await decidirGasto(sql, e.enc, e.X, { clave: c.compraN, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toMatchObject({ ok: false });
  });

  it("elegir una subcuenta restringida exige acceso vigente en las dos sucursales; la base lo exige también", async () => {
    const r = await solicitarGasto(sql, e.rec2, e.X, { concepto: "Nómina ficticia", categoria: e.cat, importe: "10", proveedor: "", nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
    expect(r).toEqual({ ok: false, error: "categoria" });
    const p = await registrarGastoPagado(sql, e.parcial, e.X, {
      concepto: "Nómina ficticia", categoria: e.cat, importe: "10", proveedor: "", nota: "", pagaId: e.sY, origen: "dinero_personal", pagadoPor: e.parcial,
      pagadoEl: hoy(), turno: "", aQuien: "", cuenta: "", referencia: "", motivoPagado: "Prueba ficticia: urgente", tipo: "ticket", folio: "", motivoSin: "", envio: randomUUID(),
    }, PRUEBAS);
    expect(p).toEqual({ ok: false, error: "categoria" });
    const [{ id }] = await sql<{ id: string }[]>`select id from gasto where clave = ${c.normal}`;
    await expect(sql`insert into gasto_version (gasto_id, version, concepto, categoria, importe, motivo, registrada_por)
                     values (${id}, 2, 'Cambio ficticio', ${e.cat}, 30, ${MOTIVO}, ${e.enc})`).rejects.toThrow(/restringida y no tienes acceso/);
  });

  it("bloqueo temporal: sin pagos en efectivo ni anticipos nuevos de egresos restringidos, aun con acceso", async () => {
    expect(await decidirGasto(sql, e.general, e.X, { clave: c.pendiente, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
    const movs = async () => (await sql<{ n: number }[]>`select count(*)::int as n from movimiento_efectivo where turno_id = ${e.turno2}`)[0].n;
    const antes = await movs();
    // La responsable de la bolsa, con acceso ficticio solo para esta prueba.
    await sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, todas_las_sucursales, otorgado_por, motivo) values (${e.entra}, true, true, ${e.general}, ${MOTIVO})`;
    expect(await registrarPago(sql, e.entra, e.X, { clave: c.pendiente, version: 1, origen: "bolsa_visitas", importe: "300", aQuien: "", pagadoEl: hoy(), cuenta: "", referencia: "", tipo: "ticket", folio: "", motivoSin: "" }, PRUEBAS))
      .toEqual({ ok: false, error: "restringido_pendiente" });
    expect(await entregarAnticipo(sql, e.entra, e.X, { clave: c.pendiente, version: 1, lugar: "bolsa_visitas", recibe: e.rec2 }, PRUEBAS))
      .toEqual({ ok: false, error: "restringido_pendiente" });
    // Sin efectivo sí se paga (dinero personal), con acceso.
    expect(await pagado(e.general, e.X, { categoria: e.cat, importe: "15", concepto: "Nómina ficticia con dinero personal" })).toBeTruthy();
    expect(await movs()).toBe(antes);
    // La base lo exige aunque se salte la pantalla.
    await expect(sql`insert into anticipo_gasto (gasto_id, version, lugar, importe, entregado_por, recibe)
                     values (${await idDe(c.pendiente)}, 1, 'bolsa_visitas', 300, ${e.entra}, ${e.rec2})`).rejects.toThrow(/anticipos de egresos restringidos/);
    await expect(sql`insert into pago_gasto (gasto_id, version, origen, importe, pagado_el, pagado_por, registrado_por)
                     values (${await idDe(c.pendiente)}, 1, 'bolsa_visitas', 300, current_date, ${e.entra}, ${e.entra})`).rejects.toThrow(/pago en efectivo de egresos restringidos/);
  });

  it("efectivo que ya se pagó (turno abierto o cerrado): se registra con acceso, conserva su revisión y se descuenta una sola vez", async () => {
    const movs = async (t: string) => (await sql<{ n: number; neto: string }[]>`select count(*)::int as n, coalesce(sum(importe), 0)::numeric(12, 2)::text as neto from movimiento_efectivo where turno_id = ${t}`)[0];
    const [a1, a2] = [await movs(e.turno1), await movs(e.turno2)];
    const esperadoAntes = (await bolsa(e.general)).esperado;
    const yaPagado = (x: Partial<Pagado>) => registrarGastoPagado(sql, e.general, e.X, {
      concepto: "Nómina ficticia ya pagada", categoria: e.cat, importe: "40", proveedor: "", nota: "", pagaId: "", origen: "bolsa_visitas", pagadoPor: e.entra,
      pagadoEl: hoy(), turno: e.turno2, aQuien: "", cuenta: "", referencia: "", motivoPagado: "Prueba ficticia: se pagó en efectivo sin autorización", tipo: "ticket", folio: "",
      motivoSin: "", envio: randomUUID(), ...x,
    }, PRUEBAS);
    // Turno abierto: una sola salida de la bolsa.
    const r1 = await yaPagado({});
    if (!r1.ok) throw new Error(r1.error);
    expect(await movs(e.turno2)).toEqual({ n: a2.n + 1, neto: (Number(a2.neto) - 40).toFixed(2) });
    expect(Number((await bolsa(e.general)).esperado)).toBe(Number(esperadoAntes) - 40);
    // Turno cerrado: ligado a ese turno, sin salida (no se descuenta dos veces).
    const r2 = await yaPagado({ turno: e.turno1, pagadoPor: e.sale, importe: "25", concepto: "Nómina ficticia ya pagada de turno cerrado" });
    if (!r2.ok) throw new Error(r2.error);
    expect(await movs(e.turno1)).toEqual(a1);
    // Conservan su revisión: quedan en la bandeja de Dirección de quien tiene acceso; no en la de quien no lo tiene.
    expect((await bandejaGastos(sql, e.general, "sin_autorizacion"))!.gastos.map((g) => g.clave)).toEqual(expect.arrayContaining([r1.clave, r2.clave]));
    const bandejaSin = (await bandejaGastos(sql, e.otro, "sin_autorizacion"))!.gastos.map((g) => g.clave);
    expect(bandejaSin).not.toContain(r1.clave);
    expect(bandejaSin).not.toContain(r2.clave);
    // Sin acceso a la subcuenta no se registra (no se puede elegir).
    expect(await registrarGastoPagado(sql, e.enc, e.X, {
      concepto: "Nómina ficticia", categoria: e.cat, importe: "10", proveedor: "", nota: "", pagaId: "", origen: "bolsa_visitas", pagadoPor: e.entra,
      pagadoEl: hoy(), turno: e.turno2, aQuien: "", cuenta: "", referencia: "", motivoPagado: "Prueba ficticia: urgente", tipo: "ticket", folio: "", motivoSin: "", envio: randomUUID(),
    }, PRUEBAS)).toEqual({ ok: false, error: "categoria" });
  });

  it("revocación: lo que se abrió antes no permite consultar, descargar ni actuar después; la base lo exige", async () => {
    const antes = await detalleGasto(sql, e.parcial, e.X, c.abierto);
    expect(antes).not.toBeNull();
    await sql`update acceso_restringido set revocado_en = now(), revocado_por = ${e.general}, motivo_revocacion = ${MOTIVO} where id = ${e.accesoParcial}`;
    expect(await detalleGasto(sql, e.parcial, e.X, c.abierto)).toBeNull();
    const d = await prepararDescargaGastos(sql, e.parcial, { codigo: e.X, desde: hoy(), hasta: hoy(), formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    if (!d.ok) throw new Error(d.error);
    expect(texto(d.archivo)).not.toContain(c.abierto);
    // Actuar desde la pantalla abierta: no encontrada; directo en la base: rechazado.
    expect(await decidirGasto(sql, e.parcial, e.X, { clave: c.compraR, version: 1, decision: "rechazado", motivo: "Prueba ficticia de rechazo" }, PRUEBAS))
      .toEqual({ ok: false, error: "no_encontrada" });
    const id = await idDe(c.abierto);
    await marcarVisto(sql, e.parcial, id);
    expect(await sql`select 1 from gasto_visto where usuario_id = ${e.parcial} and gasto_id = ${id}`).toHaveLength(0);
    await expect(sql`insert into revision_gasto (gasto_id, asunto, resultado, por) values (${id}, 'autorizacion', 'procede', ${e.parcial})`)
      .rejects.toThrow(/egreso restringido sin acceso/);
    await expect(sql`insert into gasto_visto (usuario_id, gasto_id) values (${e.parcial}, ${id})`).rejects.toThrow(/egreso restringido sin acceso/);
  });
});

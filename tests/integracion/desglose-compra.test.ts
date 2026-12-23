import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { inflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { excelGastos, pdfGastos } from "@/lib/archivo-gastos";
import { cambiarCatalogo } from "@/lib/catalogo-egresos";
import {
  aclararDesglose, clasificarDesglose, comprobarAnticipo, confirmarAnticipo, decidirGasto, detalleGasto, entregarAnticipo, pedirExcedente, registrarPago,
} from "@/lib/gastos";
import { comprobarObligacion, confirmarRecepcionObligacion, misObligaciones, registrarExcedenteObligacion, responderPregunta } from "@/lib/obligaciones";
import { CAMBIO_POR_REVISAR, clasificacion, NOTA_POR_CATEGORIA, POR_CLASIFICAR, prepararDescargaGastos, reporteGastos } from "@/lib/reporte-gastos";
import { opcionesReclasificacion, pendientesClasificacion, reclasificarPartidas } from "@/lib/reclasificacion";
import { consultan } from "@/lib/gastos";
import { reporteCatalogo } from "@/lib/reporte-catalogo";
import { abrirTurno } from "@/lib/turnos";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";
import { plazosDePrueba } from "./plazos-prueba";

/**
 * Catálogo de egresos, PR 6 (acordado el 21 dic 2026, 10:31; solo datos ficticios): excedente con varias partidas,
 * varias partidas desde «Mis obligaciones» (desglose por clasificar) y partidas que superan lo solicitado sin superar el
 * total.
 */
const PRUEBAS = { entorno: "pruebas" as const };
const D = "@prueba.fitnessland.invalid";
const MOTIVO = "Prueba ficticia de desglose de la compra";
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

describe.skipIf(!URL_ADMIN)("desglose de la compra completa", () => {
  let sql: postgres.Sql;
  let cerrar: () => Promise<void>;
  const e: Record<string, string> = {};
  const cuenta = async (nombre: string, rol: string, general = false) => {
    const [x] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values (${nombre}, ${`dc-${randomUUID().slice(0, 8)}${D}`}, true) returning id`;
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
  /** Solicitud con varias partidas, autorizada por Dirección general. */
  const conPartidas = async (partidas: [string, number][]) => {
    const total = partidas.reduce((n, [, i]) => n + i, 0);
    const id = await sql.begin(async (tx) => {
      const [g] = await tx<{ id: string }[]>`insert into gasto (sucursal_id, sucursal_paga_id, solicitado_por, clave_envio, numero, clave)
                                              values (${e.s}, ${e.s}, ${e.enc}, ${randomUUID()}, 0, '') returning id`;
      await tx`insert into gasto_version (gasto_id, version, concepto, categoria, importe, proveedor, registrada_por)
               values (${g.id}, 1, 'Compra ficticia de la compra completa', ${partidas[0][0]}, ${total}, ${`Proveedor ficticio ${randomUUID().slice(0, 6)}`}, ${e.enc})`;
      for (const [i, [cat, imp]] of partidas.entries()) {
        await tx`insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta) values (${g.id}, 1, ${i + 1}, ${cat}, ${imp}, '', '', '')`;
      }
      return g.id;
    });
    const [{ clave: c }] = await sql<{ clave: string }[]>`select clave from gasto where id = ${id}`;
    const r = await decidirGasto(sql, e.dg, e.codigo, { clave: c, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    return c;
  };
  const anticipo = async (c: string) => {
    expect(await entregarAnticipo(sql, e.caja, e.codigo, { clave: c, version: 1, lugar: "bolsa_visitas", recibe: e.rec }, PRUEBAS)).toEqual({ ok: true });
  };
  const reporte = (corte?: string) => reporteGastos(sql, e.dg, { codigo: e.codigo, desde: hoy(), hasta: hoy(), corte });
  const pagos = async (c: string) => sql<{ desglose: string; importe: string; lineas: { codigo: string; importe: string; partida: number | null }[] | null }[]>`
    select p.desglose, p.importe::text as importe,
           (select json_agg(json_build_object('codigo', x.codigo, 'importe', x.importe::text, 'partida', x.partida_orden) order by x.orden) from pago_partida x where x.pago_id = p.id) as lineas
    from pago_gasto p join gasto g on g.id = p.gasto_id where g.clave = ${c}`;
  /** Pantalla, Excel y PDF del mismo corte: el mismo total. */
  const totales = async (corte?: string) => {
    const r = (await reporte(corte))!;
    const d = await prepararDescargaGastos(sql, e.dg, { codigo: e.codigo, desde: hoy(), hasta: hoy(), corte, formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    if (!d.ok) throw new Error(d.error);
    const libro = new (await import("exceljs")).default.Workbook();
    await libro.xlsx.load((await excelGastos(d.archivo)) as unknown as ArrayBuffer);
    const filas: string[] = [];
    libro.eachSheet((h) => h.eachRow((f) => filas.push((f.values as unknown[]).slice(1).map((x) => String(x ?? "")).join(" | "))));
    const excel = filas.find((f) => f.startsWith("Total gastado en el periodo"))!.split(" | ")[2];
    const pdf = textoPdf(await pdfGastos({ ...d.archivo, formato: "pdf" }));
    return { pantalla: r.total.importe, excel: Number(excel).toFixed(2), pdf, excelTexto: filas.join("\n"), r };
  };

  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 3 }));
    await cargarDatosPrueba(sql, PRUEBAS);
    // Solo en esta base temporal: varias partidas, para revisar todo el circuito antes de habilitarlas.
    e.codigo = `C${randomUUID().replace(/[^0-9]/g, "").slice(0, 3)}`;
    [{ id: e.s }] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${"Compra " + e.codigo}, ${e.codigo}) returning id`;
    await plazosDePrueba(sql, e.s);
    e.dg = await cuenta("Dirección general DC", "direccion", true);
    e.enc = await cuenta("Encargado DC", "encargado");
    e.adm = await cuenta("Administración DC", "administracion");
    e.caja = await cuenta("Recepción caja DC", "recepcion");
    e.rec = await cuenta("Recepción anticipo DC", "recepcion");
    await sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, todas_las_sucursales, otorgado_por, motivo) values (${e.dg}, true, true, ${e.dg}, ${MOTIVO})`;
    const g = await catalogo({ accion: "crear_grupo", tipo: "operativo", nombre: "Operación ficticia" });
    const limpieza = await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Limpieza ficticia" });
    const papeleria = await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Papelería ficticia" });
    e.limpieza = await clave(await catalogo({ accion: "crear_subcuenta", destino: limpieza, nombre: "Utensilios ficticios" }));
    e.papeleria = await clave(await catalogo({ accion: "crear_subcuenta", destino: papeleria, nombre: "Hojas ficticias" }));
    e.cafe = await clave(await catalogo({ accion: "crear_subcuenta", destino: await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Cafetería ficticia" }), nombre: "Café ficticio" }));
    e.rem = await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Remuneraciones ficticias" });
    e.sueldos = await clave(await catalogo({ accion: "crear_subcuenta", destino: e.rem, nombre: "Sueldos ficticios" }));
    e.bonos = await clave(await catalogo({ accion: "crear_subcuenta", destino: e.rem, nombre: "Bonos ficticios" }));
    const t = await abrirTurno(sql, e.caja, e.codigo, { bolsa: "5000.00", cajon: "0.00" }, PRUEBAS);
    if (!t.ok) throw new Error(t.error);
    // Compras de remuneraciones con anticipo, entregados antes de marcar la cuenta (los anticipos nuevos de egresos
    // restringidos siguen pendientes): quien los recibió no tiene acceso y los resuelve desde «Mis obligaciones».
    e.nomina = await conPartidas([[e.sueldos, 500], [e.bonos, 300]]);
    await anticipo(e.nomina);
    e.nomina2 = await conPartidas([[e.sueldos, 200], [e.bonos, 100]]);
    await anticipo(e.nomina2);
    await catalogo({ accion: "restringir", destino: e.rem });
  });
  afterAll(async () => cerrar?.());

  it("excedente con varias partidas al comprobar con acceso: la parte del excedente es la diferencia exacta; cada importe se suma una vez", async () => {
    const c = await conPartidas([[e.limpieza, 500], [e.papeleria, 300]]);
    await anticipo(c);
    expect(await confirmarAnticipo(sql, e.rec, e.codigo, { clave: c }, PRUEBAS)).toEqual({ ok: true });
    const comprobar = (lineas: { partida: number | null; categoria?: string; importe: string; excedente: string }[]) => comprobarAnticipo(sql, e.rec, e.codigo, {
      clave: c, gastado: "870", pagadoEl: hoy(), aQuien: "", envio: randomUUID(), tipo: "nota", folio: "", motivoSin: "", desglose: { lineas, confirmo: false } }, PRUEBAS);
    expect(await comprobar([{ partida: 1, importe: "520", excedente: "20" }, { partida: 2, importe: "300", excedente: "0" }, { partida: null, categoria: e.cafe, importe: "50", excedente: "40" }]))
      .toEqual({ ok: false, error: "desglose_excedente" });
    expect(await comprobar([{ partida: 1, importe: "520", excedente: "600" }, { partida: 2, importe: "350", excedente: "0" }])).toEqual({ ok: false, error: "desglose_excedente" });
    const r = await comprobar([{ partida: 1, importe: "520", excedente: "20" }, { partida: 2, importe: "300", excedente: "0" }, { partida: null, categoria: e.cafe, importe: "50", excedente: "50" }]);
    if (!r.ok) throw new Error(r.error);
    const exc = r.excedente!;
    // El original: lo que no es excedente (500 + 300 = 800); el excedente, solo su parte (20 + 50 = 70).
    expect(await pagos(c)).toMatchObject([{ importe: "800.00", lineas: [{ importe: "500.00", partida: 1 }, { importe: "300.00", partida: 2 }] }]);
    const pe = await sql<{ categoria: string; importe: string }[]>`
      select p.categoria, p.importe::text as importe from gasto_partida p join gasto g on g.id = p.gasto_id where g.clave = ${exc} order by p.orden`;
    expect(pe).toEqual([{ categoria: e.limpieza, importe: "20.00" }, { categoria: e.cafe, importe: "50.00" }]);
    // El desglose completo se conserva para consultar la compra, en los dos.
    for (const k of [c, exc]) {
      expect((await detalleGasto(sql, e.dg, e.codigo, k))!.desgloseCompra).toMatchObject({ origen: "comprobacion", porClasificar: false,
        lineas: [{ importe: "520.00", excedente: "20.00" }, { importe: "300.00", excedente: "0.00" }, { importe: "50.00", excedente: "50.00" }] });
    }
    const antes = new Date();
    await espera();
    const r1 = (await reporte())!;
    const fo = r1.filas.find((x) => x.clave === c)!, fe = r1.filas.find((x) => x.clave === exc)!;
    expect([fo.importe, fe.importe, fe.declarado]).toEqual(["800.00", "70.00", true]);
    expect(clasificacion(fe)).toMatch(/Utensilios ficticios: \$20\.00; .*Café ficticio: \$50\.00$/);
    // Café no estaba en lo solicitado: «Cambio en lo comprado · por revisar» en la compra.
    expect(fo.pendientes).toContain(CAMBIO_POR_REVISAR);
    // Se autoriza después y se registra su pago con dinero personal: conserva la fecha real; no se suma de nuevo.
    expect(await decidirGasto(sql, e.dg, e.codigo, { clave: exc, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
    expect(await registrarPago(sql, e.rec, e.codigo, { clave: exc, version: 1, origen: "dinero_personal", importe: "70", aQuien: "", pagadoEl: hoy(), cuenta: "", referencia: "",
                                                        tipo: "nota", folio: "", motivoSin: "" }, PRUEBAS)).toEqual({ ok: true });
    expect(await pagos(exc)).toMatchObject([{ desglose: "igual_al_registrado", importe: "70.00", lineas: [{ importe: "20.00", partida: 1 }, { importe: "50.00", partida: 2 }] }]);
    const despues = await totales();
    const fe2 = despues.r.filas.find((x) => x.clave === exc)!;
    expect([fe2.declarado, fe2.importe, fe2.autorizacionPrevia]).toEqual([false, "70.00", "sin_autorizacion_previa"]);
    // Con el corte anterior a su autorización, sigue la fila declarada; el total es el mismo en los dos cortes.
    const previo = await totales(antes.toISOString());
    expect(previo.r.filas.find((x) => x.clave === exc)!.declarado).toBe(true);
    for (const t of [previo, despues]) {
      expect(t.excel).toBe(t.pantalla);
      expect(t.pdf).toContain(`Total gastado en el periodo ${t.r.total.n} $${Number(t.pantalla).toLocaleString("en-US", { minimumFractionDigits: 2 })}`);
    }
    expect(previo.pantalla).toBe(despues.pantalla);
  });

  it("excedente antes de pagar con varias partidas: se solicita con su parte de cada línea y requiere autorización", async () => {
    const c = await conPartidas([[e.limpieza, 500], [e.papeleria, 300]]);
    expect(await pedirExcedente(sql, e.enc, e.codigo, { clave: c, importeReal: "900", envio: randomUUID() }, PRUEBAS)).toEqual({ ok: false, error: "excedente_varias_partidas" });
    const pedir = (x: string) => pedirExcedente(sql, e.enc, e.codigo, { clave: c, importeReal: "900", envio: randomUUID(),
      desglose: { lineas: [{ partida: 1, importe: "560", excedente: x }, { partida: 2, importe: "340", excedente: "40" }], confirmo: false } }, PRUEBAS);
    expect(await pedir("50")).toEqual({ ok: false, error: "desglose_excedente" });
    const r = await pedir("60");
    if (!r.ok) throw new Error(r.error);
    const d = (await detalleGasto(sql, e.dg, e.codigo, r.clave))!;
    expect(d.gasto.estado).toBe("por_autorizar");
    expect(d.partidas.map((p) => [p.categoria, p.importe])).toEqual([[e.limpieza, "60.00"], [e.papeleria, "40.00"]]);
    expect(d.desgloseCompra).toMatchObject({ origen: "excedente_previo", lineas: [{ importe: "560.00", excedente: "60.00" }, { importe: "340.00", excedente: "40.00" }] });
    // Sin pagar: aparte, con su desglose solicitado; no entra en el total.
    const rep = (await reporte())!;
    expect(rep.filas.some((x) => x.clave === r.clave)).toBe(false);
    expect(rep.aparteDetalle.find((x) => x.clave === r.clave)).toMatchObject({ tipo: "porAutorizar", importe: "100.00" });
  });

  it("varias partidas desde «Mis obligaciones»: se declara sin catálogo; lo pagado entra como «Desglose por clasificar»; clasificar no lo duplica ni autoriza", async () => {
    const ref = (await sql<{ referencia: string }[]>`
      select o.referencia from obligacion o join anticipo_gasto a on a.id = o.anticipo_id join gasto g on g.id = a.gasto_id where g.clave = ${e.nomina}`)[0].referencia;
    expect(await confirmarRecepcionObligacion(sql, e.rec, ref, PRUEBAS)).toEqual({ ok: true });
    const comprobar = (declaradas?: { descripcion: string; importe: string; excedente: string }[], cubrio = "70") => comprobarObligacion(sql, e.rec, ref, {
      gastado: "870", pagadoEl: hoy(), aQuien: "", envio: randomUUID(), cubrio, tipo: "ticket", folio: "", motivoSin: "", declaradas }, PRUEBAS);
    expect(await comprobar()).toEqual({ ok: false, error: "desglose_falta" });
    expect(await comprobar([{ descripcion: "Pago de la semana", importe: "600", excedente: "0" }, { descripcion: "x", importe: "270", excedente: "70" }])).toEqual({ ok: false, error: "declarado" });
    expect(await comprobar([{ descripcion: "Pago de la semana", importe: "600", excedente: "0" }, { descripcion: "Bono de puntualidad", importe: "270", excedente: "60" }]))
      .toEqual({ ok: false, error: "desglose_excedente" });
    expect(await comprobar([{ descripcion: "Pago de la semana", importe: "600", excedente: "0" }, { descripcion: "Bono de puntualidad", importe: "270", excedente: "70" }], "60"))
      .toEqual({ ok: false, error: "confirmar_excedente" });
    const r = await comprobar([{ descripcion: "Pago de la semana", importe: "600", excedente: "0" }, { descripcion: "Bono de puntualidad", importe: "270", excedente: "70" }]);
    expect(r).toMatchObject({ ok: true, excedente: "70.00" });
    // Quien lo declaró no ve el catálogo ni el egreso.
    expect(await detalleGasto(sql, e.rec, e.codigo, e.nomina)).toBeNull();
    expect(JSON.stringify(await misObligaciones(sql, e.rec))).not.toMatch(/Sueldos|Bonos|Remuneraciones/);
    const [{ clave: exc }] = await sql<{ clave: string }[]>`
      select e.clave from anticipo_comprobado k join anticipo_gasto a on a.id = k.anticipo_id join gasto g on g.id = a.gasto_id join gasto e on e.id = k.excedente_gasto_id where g.clave = ${e.nomina}`;
    expect(await pagos(e.nomina)).toEqual([{ desglose: "por_clasificar", importe: "800.00", lineas: null }]);
    const antes = new Date();
    await espera();
    const r1 = await totales();
    const fo = r1.r.filas.find((x) => x.clave === e.nomina)!, fe = r1.r.filas.find((x) => x.clave === exc)!;
    expect([fo.importe, fo.porClasificar, fe.importe, fe.porClasificar]).toEqual(["800.00", true, "70.00", true]);
    expect(clasificacion(fo)).toBe(`${POR_CLASIFICAR} (lo declaró quien recibió el anticipo)`);
    expect(fo.pendientes).toContain(POR_CLASIFICAR);
    expect(r1.r.vistas.categoria.find((x) => x.etiqueta === POR_CLASIFICAR)).toMatchObject({ importe: "870.00" });
    expect(r1.excelTexto).toContain(POR_CLASIFICAR);
    expect(r1.excelTexto).toContain(NOTA_POR_CATEGORIA);
    expect(r1.pdf).toContain(NOTA_POR_CATEGORIA);
    expect(r1.pdf).toContain(POR_CLASIFICAR);
    // «Pendientes de clasificación y revisión» (22 dic 2026): lo declarado sin clasificación, para quien puede clasificarlo.
    expect((await pendientesClasificacion(sql, e.dg)).porClasificar.filter((x) => x.clave === e.nomina))
      .toMatchObject([{ que: expect.stringMatching(/^Declarado sin clasificación por .+ · 2 líneas$/), importe: "870.00" }]);
    expect((await pendientesClasificacion(sql, e.rec)).porClasificar).toEqual([]);
    // Quién clasifica: con acceso completo y Dirección en las dos sucursales; no modifica lo declarado.
    const d = (await detalleGasto(sql, e.dg, e.codigo, e.nomina))!;
    expect(d.desgloseCompra).toMatchObject({ porClasificar: true, lineas: [{ descripcion: "Pago de la semana", importe: "600.00", codigo: null }, { descripcion: "Bono de puntualidad", excedente: "70.00" }] });
    expect(d.puedeClasificar).toBe(true);
    const lineas = [{ orden: 1, categoria: e.sueldos }, { orden: 2, categoria: e.bonos }];
    expect(await clasificarDesglose(sql, e.enc, e.codigo, { clave: e.nomina, lineas }, PRUEBAS)).toEqual({ ok: false, error: "no_encontrada" });
    expect(await clasificarDesglose(sql, e.dg, e.codigo, { clave: e.nomina, lineas: [lineas[0]] }, PRUEBAS)).toEqual({ ok: false, error: "clasificacion" });
    expect(await clasificarDesglose(sql, e.dg, e.codigo, { clave: e.nomina, lineas: [lineas[0], { orden: 2, categoria: e.cafe }] }, PRUEBAS)).toEqual({ ok: false, error: "desglose_mezcla" });
    // Aclaraciones (21 dic 2026, 11:24): nota interna (solo con acceso) y pregunta concreta a quien declaró.
    expect(await aclararDesglose(sql, e.dg, e.codigo, { clave: e.nomina, tipo: "nota", texto: "Bonos ficticios: parece de otra semana (ficticio)" }, PRUEBAS)).toEqual({ ok: true });
    expect(await aclararDesglose(sql, e.dg, e.codigo, { clave: e.nomina, tipo: "pregunta", orden: 2, texto: "¿Va en Bonos ficticios o en otra cosa?" }, PRUEBAS))
      .toEqual({ ok: false, error: "pregunta_restringida" });
    expect(await aclararDesglose(sql, e.dg, e.codigo, { clave: e.nomina, tipo: "pregunta", orden: 2, texto: `¿Es como ${e.nomina2}?` }, PRUEBAS))
      .toEqual({ ok: false, error: "pregunta_restringida" });
    expect(await aclararDesglose(sql, e.enc, e.codigo, { clave: e.nomina, tipo: "pregunta", orden: 2, texto: "¿Los $270 son solo del bono?" }, PRUEBAS))
      .toEqual({ ok: false, error: "no_encontrada" });
    const PREGUNTA = "¿Los $270 corresponden solo al bono de puntualidad o incluyen otro pago?";
    expect(await aclararDesglose(sql, e.dg, e.codigo, { clave: e.nomina, tipo: "pregunta", orden: 2, texto: PREGUNTA }, PRUEBAS)).toEqual({ ok: true });
    const [ob] = (await misObligaciones(sql, e.rec)).filter((o) => o.referencia === ref);
    expect(ob.preguntas).toMatchObject([{ pregunta: PREGUNTA, linea: { descripcion: "Bono de puntualidad", importe: "270.00" }, respuesta: null }]);
    expect(JSON.stringify(ob)).not.toMatch(/parece de otra semana|Bonos ficticios|Sueldos ficticios/);
    // Responde quien declaró, una vez; no reemplaza lo declarado.
    expect(await responderPregunta(sql, e.enc, ref, { pregunta: ob.preguntas[0].id, respuesta: "Solo el bono" }, PRUEBAS)).toEqual({ ok: false, error: "paso" });
    expect(await responderPregunta(sql, e.rec, ref, { pregunta: ob.preguntas[0].id, respuesta: "Solo el bono de puntualidad de la semana" }, PRUEBAS)).toEqual({ ok: true });
    expect(await responderPregunta(sql, e.rec, ref, { pregunta: ob.preguntas[0].id, respuesta: "Otra respuesta" }, PRUEBAS)).toEqual({ ok: false, error: "paso" });
    await expect(sql`update respuesta_desglose set respuesta = 'Cambiada'`).rejects.toThrow(/no se modifica/);
    expect((await sql<{ descripcion: string; importe: string }[]>`
      select l.descripcion, l.importe::text as importe from linea_comprobada l join anticipo_gasto a on a.id = l.anticipo_id join gasto g on g.id = a.gasto_id
      where g.clave = ${e.nomina} and l.orden = 2`)[0]).toEqual({ descripcion: "Bono de puntualidad", importe: "270.00" });
    const dc = (await detalleGasto(sql, e.dg, e.codigo, e.nomina))!.desgloseCompra!;
    expect(dc.notasInternas.map((x) => x.nota)).toEqual(["Bonos ficticios: parece de otra semana (ficticio)"]);
    expect(dc.preguntas).toMatchObject([{ orden: 2, pregunta: PREGUNTA, respuesta: { texto: "Solo el bono de puntualidad de la semana" } }]);
    expect(await clasificarDesglose(sql, e.dg, e.codigo, { clave: e.nomina, lineas }, PRUEBAS)).toEqual({ ok: true });
    expect((await pendientesClasificacion(sql, e.dg)).porClasificar.some((x) => x.clave === e.nomina)).toBe(false);
    expect(await clasificarDesglose(sql, e.dg, e.codigo, { clave: e.nomina, lineas }, PRUEBAS)).toEqual({ ok: false, error: "ya_clasificado" });
    await expect(sql`update linea_comprobada set descripcion = 'Otra cosa'`).rejects.toThrow(/no se modifica/);
    // El original toma su parte: sueldos 600 y bonos 200 (de 500 y 300 solicitados: se muestra la variación).
    expect(await pagos(e.nomina)).toMatchObject([{ desglose: "por_clasificar", importe: "800.00", lineas: [{ importe: "600.00", partida: 1 }, { importe: "200.00", partida: 2 }] }]);
    const r2 = await totales();
    const fo2 = r2.r.filas.find((x) => x.clave === e.nomina)!, fe2 = r2.r.filas.find((x) => x.clave === exc)!;
    expect([fo2.porClasificar, fe2.porClasificar]).toEqual([false, false]);
    expect(clasificacion(fo2)).toMatch(/Sueldos ficticios: \$600\.00 \(solicitado \$500\.00; \+\$100\.00\); .*Bonos ficticios: \$200\.00 \(solicitado \$300\.00; −\$100\.00\)$/);
    expect(clasificacion(fe2)).toMatch(/Remuneraciones ficticias › Bonos ficticios$/);
    expect(fo2.pendientes).not.toContain(CAMBIO_POR_REVISAR);
    // Mismo total antes y después de clasificar, y con el corte anterior sigue por clasificar.
    const r0 = await totales(antes.toISOString());
    // Historial al corte anterior a la clasificación: el pago sin desglose (aún no existía); después, con su desglose.
    const h0 = await prepararDescargaGastos(sql, e.dg, { codigo: e.codigo, desde: hoy(), hasta: hoy(), corte: antes.toISOString(), formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    const h2 = await prepararDescargaGastos(sql, e.dg, { codigo: e.codigo, desde: hoy(), hasta: hoy(), formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    if (!h0.ok || !h2.ok) throw new Error("descarga");
    const pagoEn = (h: typeof h0) => h.ok ? h.archivo.historial!.find((x) => x.clave === e.nomina && x.evento.startsWith("Pago registrado"))!.evento : "";
    expect(pagoEn(h0)).not.toContain("desglose real");
    expect(pagoEn(h2)).toMatch(/· desglose real: \S+ Sueldos ficticios \$600\.00; \S+ Bonos ficticios \$200\.00$/);
    // Quien no tiene acceso no recibe ese egreso ni su historial.
    const ha = await prepararDescargaGastos(sql, e.enc, { codigo: e.codigo, desde: hoy(), hasta: hoy(), formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    expect(ha.ok ? ha.archivo.historial!.some((x) => x.clave === e.nomina) : false).toBe(false);
    expect(r0.r.filas.find((x) => x.clave === e.nomina)!.porClasificar).toBe(true);
    for (const t of [r0, r1, r2]) expect(t.excel).toBe(t.pantalla);
    expect(new Set([r0.pantalla, r1.pantalla, r2.pantalla]).size).toBe(1);
    // Clasificar no autoriza el excedente ni su reembolso.
    expect((await detalleGasto(sql, e.dg, e.codigo, exc))!.gasto.estado).toBe("por_autorizar");
    // Lo ya declarado y clasificado se reclasifica aunque su excedente siga por autorizar (22 dic 2026, 11:02).
    const v = await reclasificarPartidas(sql, e.dg, e.codigo, { clave: e.nomina, lineas: [{ orden: 2, categoria: e.sueldos }], motivo: "El bono era parte del sueldo", confirmar: false }, PRUEBAS);
    if (!v.ok) throw new Error(v.error);
    expect(await reclasificarPartidas(sql, e.dg, e.codigo, { clave: e.nomina, lineas: [{ orden: 2, categoria: e.sueldos }], motivo: "El bono era parte del sueldo", confirmar: true, huella: v.previa.huella, confirmoAcceso: true }, PRUEBAS))
      .toMatchObject({ ok: true, guardado: true });
    expect((await detalleGasto(sql, e.dg, e.codigo, exc))!.gasto.estado).toBe("por_autorizar");
    expect((await totales()).pantalla).toBe(r2.pantalla);
    const cat = (vista: string) => reporteCatalogo(sql, e.dg, { sucursales: [e.codigo], desde: hoy(), hasta: hoy(), vista }).then((x) => x!);
    expect((await cat("hoy")).total).toEqual((await cat("historica")).total);
    // La reclasificación de arriba solo cambió la parte del anticipo ($200 del bono): la del excedente ($70) sigue en bonos.
    const codigoDe = async (c: string) => (await sql<{ c: string }[]>`select codigo as c from categoria_gasto where clave = ${c}`)[0].c;
    const [cSueldos, cBonos] = [await codigoDe(e.sueldos), await codigoDe(e.bonos)];
    const filaExc = async (corte?: string) => (await reporte(corte))!.filas.find((x) => x.clave === exc)!;
    expect((await filaExc()).desglose.map((l) => [l.codigo, l.importe])).toEqual([[cBonos, "70.00"]]);
    // Reclasificar la parte del excedente antes de autorizarlo: identifica exactamente ese importe.
    const ox = (await opcionesReclasificacion(sql, e.dg, (await sql<{ id: string }[]>`select id from gasto where clave = ${e.nomina}`)[0].id))!;
    expect(ox.lineas.map((l) => [l.parte, l.orden, l.importe, l.codigo])).toEqual([
      ["anticipo", 1, "600.00", cSueldos], ["anticipo", 2, "200.00", cSueldos], ["excedente", 2, "70.00", cBonos]]);
    const antesExc = new Date();
    await espera();
    const vx = await reclasificarPartidas(sql, e.dg, e.codigo, { clave: e.nomina, lineas: [], excedentes: [{ orden: 2, categoria: e.sueldos }], motivo: "También el excedente era sueldo", confirmar: false }, PRUEBAS);
    if (!vx.ok) throw new Error(vx.error);
    expect(vx.previa.lineas).toMatchObject([{ parte: "excedente", orden: 2, importe: "70.00", descripcion: "Bono de puntualidad", antes: { codigo: cBonos }, despues: { codigo: cSueldos } }]);
    expect(await reclasificarPartidas(sql, e.dg, e.codigo, { clave: e.nomina, lineas: [], excedentes: [{ orden: 2, categoria: e.sueldos }], motivo: "También el excedente era sueldo",
      confirmar: true, huella: vx.previa.huella, confirmoAcceso: true }, PRUEBAS)).toMatchObject({ ok: true, guardado: true });
    await espera();
    const trasExc = new Date();
    // Solo cambió esa parte: el pago del gasto, igual; el excedente sigue por autorizar; nada se suma de nuevo.
    expect(await pagos(e.nomina)).toMatchObject([{ importe: "800.00", lineas: [{ importe: "600.00" }, { importe: "200.00" }] }]);
    expect((await detalleGasto(sql, e.dg, e.codigo, exc))!.gasto.estado).toBe("por_autorizar");
    expect((await filaExc(antesExc.toISOString())).desglose.map((l) => l.codigo)).toEqual([cBonos]);
    expect((await filaExc()).desglose).toMatchObject([{ codigo: cSueldos, importe: "70.00", reclasificada: true }]);
    expect((await totales()).pantalla).toBe(r2.pantalla);
    expect((await detalleGasto(sql, e.dg, e.codigo, exc))!.reclasificaciones).toMatchObject([{ parte: "excedente", importe: "70.00", motivo: "También el excedente era sueldo" }]);
    expect(await registrarExcedenteObligacion(sql, e.rec, ref, PRUEBAS)).toEqual({ ok: false, error: "obligacion" });
    expect(await decidirGasto(sql, e.dg, e.codigo, { clave: exc, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
    // Registrar el pago del excedente no altera su acceso (lo daba ya la clasificación vigente de esa parte).
    const idExc = (await sql<{ id: string }[]>`select id from gasto where clave = ${exc}`)[0].id;
    const accesoAntes = await consultan(sql, idExc);
    const sinAcceso = await sql<{ id: string }[]>`select u.id from usuario u where not egreso_visible(u.id, ${idExc}) order by u.id`;
    expect(await registrarExcedenteObligacion(sql, e.rec, ref, PRUEBAS)).toEqual({ ok: true });
    expect(await consultan(sql, idExc)).toEqual(accesoAntes);
    expect(await sql<{ id: string }[]>`select u.id from usuario u where not egreso_visible(u.id, ${idExc}) order by u.id`).toEqual(sinAcceso);
    expect(sinAcceso.length).toBeGreaterThan(0);
    expect(await pagos(exc)).toMatchObject([{ desglose: "clasificado", importe: "70.00", lineas: [{ importe: "70.00", partida: null }] }]);
    // Su pago conserva la clasificación vigente de ese importe (no la original) y no lo duplica; los cortes anteriores, como entonces.
    expect((await pagos(exc))[0].lineas!.map((l) => [l.codigo, l.importe])).toEqual([[cSueldos, "70.00"]]);
    expect((await filaExc()).desglose.map((l) => [l.codigo, l.importe])).toEqual([[cSueldos, "70.00"]]);
    expect((await filaExc(antesExc.toISOString())).desglose.map((l) => l.codigo)).toEqual([cBonos]);
    expect((await filaExc(trasExc.toISOString())).desglose.map((l) => l.codigo)).toEqual([cSueldos]);
    expect((await reporte())!.filas.filter((x) => x.clave === exc)).toHaveLength(1);
    const hx = await prepararDescargaGastos(sql, e.dg, { codigo: e.codigo, desde: hoy(), hasta: hoy(), formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    if (!hx.ok) throw new Error(hx.error);
    expect(hx.archivo.historial!.filter((x) => x.clave === exc).map((x) => x.evento).some((x) => x.startsWith("Reclasificó la parte del excedente de «Bono de puntualidad»"))).toBe(true);
    expect((await sql<{ n: number }[]>`select count(*)::int as n from reembolso_gasto r join pago_gasto p on p.id = r.pago_id join gasto g on g.id = p.gasto_id where g.clave = ${exc}`)[0].n).toBe(0);
    expect((await totales()).pantalla).toBe(r2.pantalla);
    // Historial: clasificar es una acción propia; la pregunta y la respuesta también quedan.
    const h = await prepararDescargaGastos(sql, e.dg, { codigo: e.codigo, desde: hoy(), hasta: hoy(), formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    if (!h.ok) throw new Error(h.error);
    const ev = h.archivo.historial!.filter((x) => x.clave === e.nomina).map((x) => x.evento);
    expect(ev).toContain(`Clasificó lo declarado: «Pago de la semana» → ${(await sql<{ c: string }[]>`select codigo as c from categoria_gasto where clave = ${e.sueldos}`)[0].c} · Operación ficticia › Remuneraciones ficticias › Sueldos ficticios`);
    expect(ev).toContain(`Pregunta a quien lo declaró · «${PREGUNTA}»`);
    expect(ev).toContain("Respuesta de quien lo declaró · «Solo el bono de puntualidad de la semana»");
  });

  it("si el excedente se registró antes de clasificar, también queda por clasificar y toma su parte al clasificar", async () => {
    const ref = (await sql<{ referencia: string }[]>`
      select o.referencia from obligacion o join anticipo_gasto a on a.id = o.anticipo_id join gasto g on g.id = a.gasto_id where g.clave = ${e.nomina2}`)[0].referencia;
    expect(await confirmarRecepcionObligacion(sql, e.rec, ref, PRUEBAS)).toEqual({ ok: true });
    expect(await comprobarObligacion(sql, e.rec, ref, { gastado: "330", pagadoEl: hoy(), aQuien: "", envio: randomUUID(), cubrio: "30", tipo: "ticket", folio: "", motivoSin: "",
      declaradas: [{ descripcion: "Sueldo de apoyo", importe: "230", excedente: "30" }, { descripcion: "Bono de apoyo", importe: "100", excedente: "0" }] }, PRUEBAS)).toMatchObject({ ok: true });
    const [{ clave: exc }] = await sql<{ clave: string }[]>`
      select e.clave from anticipo_comprobado k join anticipo_gasto a on a.id = k.anticipo_id join gasto g on g.id = a.gasto_id join gasto e on e.id = k.excedente_gasto_id where g.clave = ${e.nomina2}`;
    expect(await decidirGasto(sql, e.dg, e.codigo, { clave: exc, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
    expect(await registrarExcedenteObligacion(sql, e.rec, ref, PRUEBAS)).toEqual({ ok: true });
    expect(await pagos(exc)).toEqual([{ desglose: "por_clasificar", importe: "30.00", lineas: null }]);
    const total = (await reporte())!.total.importe;
    expect(await clasificarDesglose(sql, e.dg, e.codigo, { clave: e.nomina2, lineas: [{ orden: 1, categoria: e.sueldos }, { orden: 2, categoria: e.bonos }] }, PRUEBAS)).toEqual({ ok: true });
    expect(await pagos(exc)).toMatchObject([{ importe: "30.00", lineas: [{ importe: "30.00" }] }]);
    expect(await pagos(e.nomina2)).toMatchObject([{ importe: "300.00", lineas: [{ importe: "200.00", partida: 1 }, { importe: "100.00", partida: 2 }] }]);
    expect((await reporte())!.total.importe).toBe(total);
    // Una pregunta sin responder la mantiene a la vista de quien declaró, aunque no le quede otro paso.
    expect((await misObligaciones(sql, e.rec)).some((o) => o.referencia === ref)).toBe(false);
    expect(await aclararDesglose(sql, e.dg, e.codigo, { clave: e.nomina2, tipo: "pregunta", texto: "¿El sueldo de apoyo fue de una sola persona?" }, PRUEBAS)).toEqual({ ok: true });
    expect((await misObligaciones(sql, e.rec)).find((o) => o.referencia === ref)).toMatchObject({ paso: "responder_pregunta", preguntas: [{ linea: null }] });
  });

  it("una partida supera lo solicitado sin superar el total: se registra el desglose real y su variación, sin otra autorización", async () => {
    const c = await conPartidas([[e.limpieza, 500], [e.papeleria, 300]]);
    expect(await registrarPago(sql, e.adm, e.codigo, { clave: c, version: 1, origen: "transferencia", importe: "800", aQuien: "", pagadoEl: hoy(), cuenta: "Cuenta ficticia",
      referencia: "TRF-333", tipo: "ticket", folio: "", motivoSin: "", desglose: { lineas: [{ partida: 1, importe: "650" }, { partida: 2, importe: "150" }], confirmo: true } }, PRUEBAS)).toEqual({ ok: true });
    const d = (await detalleGasto(sql, e.dg, e.codigo, c))!;
    expect(d.desglosePagado?.lineas).toMatchObject([{ importe: "650.00", solicitado: "500.00", nueva: false }, { importe: "150.00", solicitado: "300.00", nueva: false }]);
    expect(d.cambioComprado).toBeNull();
    const f = (await reporte())!.filas.find((x) => x.clave === c)!;
    expect(f.cambioComprado).toBeNull();
    expect(clasificacion(f)).toMatch(/Utensilios ficticios: \$650\.00 \(solicitado \$500\.00; \+\$150\.00\); .*Hojas ficticias: \$150\.00 \(solicitado \$300\.00; −\$150\.00\)$/);
    // Si cambió lo comprado (aunque el total no aumente ni haya subcuentas nuevas), se marca y aplica la revisión acordada.
    const cambio = await conPartidas([[e.limpieza, 300], [e.papeleria, 200]]);
    expect(await registrarPago(sql, e.adm, e.codigo, { clave: cambio, version: 1, origen: "transferencia", importe: "450", aQuien: "", pagadoEl: hoy(), cuenta: "Cuenta ficticia",
      referencia: "TRF-335", tipo: "ticket", folio: "", motivoSin: "", cambioDeclarado: true,
      desglose: { lineas: [{ partida: 1, importe: "300" }, { partida: 2, importe: "150" }], confirmo: false } }, PRUEBAS)).toEqual({ ok: true });
    expect((await reporte())!.filas.find((x) => x.clave === cambio)).toMatchObject({ cambioComprado: "por_revisar" });
    expect((await detalleGasto(sql, e.dg, e.codigo, cambio))!.cambioComprado).toEqual({ revision: null });
    // Pasar del total autorizado sigue el circuito del excedente.
    const otro = await conPartidas([[e.limpieza, 100], [e.papeleria, 100]]);
    expect(await registrarPago(sql, e.adm, e.codigo, { clave: otro, version: 1, origen: "transferencia", importe: "250", aQuien: "", pagadoEl: hoy(), cuenta: "Cuenta ficticia",
      referencia: "TRF-334", tipo: "ticket", folio: "", motivoSin: "", desglose: { lineas: [{ partida: 1, importe: "200" }, { partida: 2, importe: "50" }], confirmo: false } }, PRUEBAS))
      .toEqual({ ok: false, error: "excede" });
  });
});

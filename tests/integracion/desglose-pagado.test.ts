import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { inflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { excelGastos, pdfGastos } from "@/lib/archivo-gastos";
import { cambiarCatalogo } from "@/lib/catalogo-egresos";
import {
  comprobarAnticipo, confirmarAnticipo, decidirGasto, detalleGasto, entregarAnticipo, pedirExcedente, registrarPago, revisarCambioComprado,
  type DatosDesglose,
} from "@/lib/gastos";
import { CAMBIO_POR_REVISAR, CAMBIO_REVISADO, clasificacion, clasificacionSolicitada, prepararDescargaGastos, reporteGastos } from "@/lib/reporte-gastos";
import { abrirTurno } from "@/lib/turnos";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";
import { plazosDePrueba } from "./plazos-prueba";

/**
 * Catálogo de egresos, PR 6 (acordado el 7 dic y el 21 dic 2026, 09:30; solo datos ficticios): desglose real de lo
 * pagado y «Cambio en lo comprado». Las solicitudes con varias partidas se preparan directo en la base.
 */
const PRUEBAS = { entorno: "pruebas" as const };
const D = "@prueba.fitnessland.invalid";
const MOTIVO = "Prueba ficticia de desglose real";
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
  return partes.join(" ");
}

describe.skipIf(!URL_ADMIN)("desglose real de lo pagado", () => {
  let sql: postgres.Sql;
  let cerrar: () => Promise<void>;
  const e: Record<string, string> = {};
  const cuenta = async (nombre: string, rol: string, general = false) => {
    const [x] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values (${nombre}, ${`dp-${randomUUID().slice(0, 8)}${D}`}, true) returning id`;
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
  const conPartidas = async (partidas: [string, number][], x: { solicita?: string; autorizar?: boolean } = {}) => {
    const total = partidas.reduce((n, [, i]) => n + i, 0);
    const id = await sql.begin(async (tx) => {
      const [g] = await tx<{ id: string }[]>`insert into gasto (sucursal_id, sucursal_paga_id, solicitado_por, clave_envio, numero, clave)
                                              values (${e.s}, ${e.s}, ${x.solicita ?? e.enc}, ${randomUUID()}, 0, '') returning id`;
      await tx`insert into gasto_version (gasto_id, version, concepto, categoria, importe, proveedor, registrada_por)
               values (${g.id}, 1, 'Compra ficticia con partidas', ${partidas[0][0]}, ${total}, ${`Proveedor ficticio ${randomUUID().slice(0, 6)}`}, ${x.solicita ?? e.enc})`;
      for (const [i, [cat, imp]] of partidas.entries()) {
        await tx`insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta) values (${g.id}, 1, ${i + 1}, ${cat}, ${imp}, '', '', '')`;
      }
      return g.id;
    });
    const [{ clave: c }] = await sql<{ clave: string }[]>`select clave from gasto where id = ${id}`;
    if (x.autorizar !== false) {
      const r = await decidirGasto(sql, e.dg, e.codigo, { clave: c, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS);
      if (!r.ok) throw new Error(r.error);
    }
    return c;
  };
  const pagar = (c: string, importe: string, desglose?: DatosDesglose, quien = e.adm) =>
    registrarPago(sql, quien, e.codigo, { clave: c, version: 1, origen: "transferencia", importe, aQuien: "", pagadoEl: hoy(), cuenta: "Cuenta ficticia",
                                          referencia: `TRF-${randomUUID().slice(0, 6)}`, tipo: "ticket", folio: "", motivoSin: "", desglose }, PRUEBAS);
  const lineas = async (c: string) => sql<{ orden: number; partida: number | null; codigo: string; importe: string }[]>`
    select pp.orden, pp.partida_orden as partida, pp.codigo, pp.importe::text as importe
    from pago_partida pp join pago_gasto p on p.id = pp.pago_id join gasto g on g.id = p.gasto_id where g.clave = ${c} order by pp.orden`;
  const reporte = (corte?: string) => reporteGastos(sql, e.dg, { codigo: e.codigo, desde: hoy(), hasta: hoy(), corte });

  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 3 }));
    await cargarDatosPrueba(sql, PRUEBAS);
    e.codigo = `Q${randomUUID().replace(/[^0-9]/g, "").slice(0, 3)}`;
    [{ id: e.s }] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${"Desglose " + e.codigo}, ${e.codigo}) returning id`;
    await plazosDePrueba(sql, e.s);
    e.dg = await cuenta("Dirección general DP", "direccion", true);
    e.enc = await cuenta("Encargado DP", "encargado");
    e.adm = await cuenta("Administración DP", "administracion");
    e.caja = await cuenta("Recepción caja DP", "recepcion");
    e.rec = await cuenta("Recepción anticipo DP", "recepcion");
    await sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, todas_las_sucursales, otorgado_por, motivo) values (${e.dg}, true, true, ${e.dg}, ${MOTIVO})`;
    const g = await catalogo({ accion: "crear_grupo", tipo: "operativo", nombre: "Operación ficticia" });
    const limpieza = await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Limpieza ficticia" });
    const papeleria = await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Papelería ficticia" });
    const cafeteria = await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Cafetería ficticia" });
    e.limpieza = await clave(await catalogo({ accion: "crear_subcuenta", destino: limpieza, nombre: "Utensilios ficticios" }));
    e.papeleria = await clave(await catalogo({ accion: "crear_subcuenta", destino: papeleria, nombre: "Hojas ficticias" }));
    e.cafe = await clave(await catalogo({ accion: "crear_subcuenta", destino: cafeteria, nombre: "Café ficticio" }));
    e.cafeCodigo = (await sql<{ codigo: string }[]>`select codigo from categoria_gasto where clave = ${e.cafe}`)[0].codigo;
    // Una subcuenta que requiere periodo, una cuenta restringida y una cuenta que va en solicitud aparte.
    const renta = await catalogo({ accion: "crear_subcuenta", destino: limpieza, nombre: "Renta de máquina ficticia" });
    await catalogo({ accion: "requerir_periodo", destino: renta });
    e.renta = await clave(renta);
    const rem = await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Remuneraciones ficticias" });
    e.sueldos = await clave(await catalogo({ accion: "crear_subcuenta", destino: rem, nombre: "Sueldos ficticios" }));
    e.bonos = await clave(await catalogo({ accion: "crear_subcuenta", destino: rem, nombre: "Bonos ficticios" }));
    await catalogo({ accion: "restringir", destino: rem });
    const legal = await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Asesoría ficticia" });
    e.abogado = await clave(await catalogo({ accion: "crear_subcuenta", destino: legal, nombre: "Abogado ficticio" }));
    await catalogo({ accion: "restringir", destino: legal });
    await catalogo({ accion: "marcar_aparte", destino: rem });
  });
  afterAll(async () => cerrar?.());

  it("una sola partida: todo lo pagado va a ella, sin capturar nada", async () => {
    const c = await conPartidas([[e.limpieza, 500]]);
    expect(await pagar(c, "450", { lineas: [{ partida: 1, importe: "450" }], confirmo: true })).toEqual({ ok: false, error: "desglose" });
    expect(await pagar(c, "450")).toEqual({ ok: true });
    expect(await lineas(c)).toMatchObject([{ orden: 1, partida: 1, importe: "450.00" }]);
    expect((await sql<{ desglose: string }[]>`select p.desglose from pago_gasto p join gasto g on g.id = p.gasto_id where g.clave = ${c}`)[0].desglose).toBe("unica_partida");
  });

  it("mismo importe: se propone lo solicitado y quien paga lo confirma; nada se reparte solo", async () => {
    const c = await conPartidas([[e.limpieza, 500], [e.papeleria, 300]]);
    expect(await pagar(c, "800")).toEqual({ ok: false, error: "desglose_falta" });
    const propuesta = [{ partida: 1, importe: "500" }, { partida: 2, importe: "300" }];
    expect(await pagar(c, "800", { lineas: propuesta, confirmo: false })).toEqual({ ok: false, error: "desglose_confirmar" });
    expect(await pagar(c, "800", { lineas: [{ partida: 1, importe: "500" }, { partida: 2, importe: "200" }], confirmo: true })).toEqual({ ok: false, error: "desglose_suma" });
    // La base tampoco acepta un pago con varias partidas sin desglose.
    const [{ id: gid }] = await sql<{ id: string }[]>`select id from gasto where clave = ${c}`;
    await expect(sql`insert into pago_gasto (gasto_id, version, origen, importe, pagado_el, pagado_por, registrado_por, cuenta, referencia)
                     values (${gid}, 1, 'transferencia', 800, ${hoy()}, ${e.adm}, ${e.adm}, 'Cuenta ficticia', 'TRF-1')`).rejects.toThrow(/Falta el desglose real/);
    expect(await pagar(c, "800", { lineas: propuesta, confirmo: true })).toEqual({ ok: true });
    expect(await lineas(c)).toMatchObject([{ partida: 1, importe: "500.00" }, { partida: 2, importe: "300.00" }]);
    expect((await sql<{ desglose: string }[]>`select desglose from pago_gasto where gasto_id = ${gid}`)[0].desglose).toBe("propuesto_confirmado");
    await expect(sql`update pago_partida set importe = 1 where pago_id = (select id from pago_gasto where gasto_id = ${gid})`).rejects.toThrow(/no se modifica/);
  });

  it("importe distinto: se captura el desglose real del comprobante; una reducción de precio no es «Cambio en lo comprado»", async () => {
    const c = await conPartidas([[e.limpieza, 500], [e.papeleria, 300]]);
    expect(await pagar(c, "750", { lineas: [{ partida: 1, importe: "480" }, { partida: 2, importe: "280" }], confirmo: false })).toEqual({ ok: false, error: "desglose_suma" });
    expect(await pagar(c, "750", { lineas: [{ partida: 1, importe: "480" }, { partida: 2, importe: "270" }], confirmo: false })).toEqual({ ok: true });
    expect(await lineas(c)).toMatchObject([{ partida: 1, importe: "480.00" }, { partida: 2, importe: "270.00" }]);
    const d = (await detalleGasto(sql, e.dg, e.codigo, c))!;
    expect(d.desglosePagado).toMatchObject({ modo: "capturado", lineas: [{ importe: "480.00", nueva: false }, { importe: "270.00", nueva: false }] });
    expect(d.cambioComprado).toBeNull();
    const f = (await reporte())!.filas.find((x) => x.clave === c)!;
    expect(f).toMatchObject({ importe: "750.00", cambioComprado: null });
    // Con la variación de cada partida respecto de lo solicitado (21 dic 2026, 10:31).
    expect(clasificacion(f)).toMatch(/Utensilios ficticios: \$480\.00 \(solicitado \$500\.00; −\$20\.00\); .*Hojas ficticias: \$270\.00 \(solicitado \$300\.00; −\$30\.00\)$/);
    expect(f.pendientes).not.toContain(CAMBIO_POR_REVISAR);
    // Historial (21 dic 2026, 17:55): «Pago registrado» con el desglose real (código, nombre histórico e importe); un pago
    // de una sola partida queda como antes. Con un corte anterior al pago no hay evento.
    const d0 = await prepararDescargaGastos(sql, e.dg, { codigo: e.codigo, desde: hoy(), hasta: hoy(), formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    if (!d0.ok) throw new Error(d0.error);
    const [lim, pap] = (await sql<{ codigo: string }[]>`select codigo from categoria_gasto where clave in (${e.limpieza}, ${e.papeleria}) order by codigo`).map((x) => x.codigo);
    const pago = d0.archivo.historial!.filter((h) => h.clave === c && h.evento.startsWith("Pago registrado"));
    expect(pago).toHaveLength(1);
    expect(pago[0].evento).toMatch(new RegExp(`· desglose real: ${lim} Utensilios ficticios \\$480\\.00; ${pap} Hojas ficticias \\$270\\.00$`));
    const unica = (await sql<{ clave: string }[]>`select g.clave from gasto g join pago_gasto p on p.gasto_id = g.id where p.desglose = 'unica_partida' and g.sucursal_id = ${e.s} limit 1`)[0];
    if (unica) expect(d0.archivo.historial!.find((h) => h.clave === unica.clave && h.evento.startsWith("Pago registrado"))!.evento).not.toContain("desglose real");
    const antesDelPago = await prepararDescargaGastos(sql, e.dg, { codigo: e.codigo, desde: hoy(), hasta: hoy(), formato: "xlsx", contenido: "detalle",
      corte: (await sql<{ t: string }[]>`select (p.en - interval '1 second')::text as t from pago_gasto p join gasto g on g.id = p.gasto_id where g.clave = ${c}`)[0].t }, PRUEBAS);
    if (!antesDelPago.ok) throw new Error(antesDelPago.error);
    expect(antesDelPago.archivo.historial!.some((h) => h.clave === c && h.evento.startsWith("Pago registrado"))).toBe(false);
  });

  it("subcuenta que no estaba en lo solicitado: «Cambio en lo comprado · por revisar»; lo revisa quien tiene acceso y facultad, nunca quien pagó", async () => {
    const c = await conPartidas([[e.limpieza, 500], [e.papeleria, 300]]);
    // La subcuenta nueva no puede ser una ya solicitada (va en su partida); con periodo si lo requiere.
    expect(await pagar(c, "750", { lineas: [{ partida: 1, importe: "480" }, { partida: null, categoria: e.papeleria, importe: "270" }], confirmo: false }))
      .toEqual({ ok: false, error: "desglose" });
    expect(await pagar(c, "750", { lineas: [{ partida: 1, importe: "480" }, { partida: null, categoria: e.renta, importe: "270" }], confirmo: false }))
      .toEqual({ ok: false, error: "periodo_requerido" });
    expect(await pagar(c, "750", { lineas: [{ partida: 1, importe: "480" }, { partida: null, categoria: e.cafe, importe: "270" }], confirmo: false })).toEqual({ ok: true });
    const antes = new Date();
    await new Promise((r) => setTimeout(r, 20));
    const r1 = (await reporte())!;
    const f = r1.filas.find((x) => x.clave === c)!;
    expect(f).toMatchObject({ importe: "750.00", cambioComprado: "por_revisar" });
    expect(f.pendientes).toContain(CAMBIO_POR_REVISAR);
    expect(clasificacion(f)).toContain(`${e.cafeCodigo} · Operación ficticia › Cafetería ficticia › Café ficticio: $270.00 (no estaba en lo solicitado)`);
    // Por subcuenta: lo pagado se reparte según el desglose real; el total no cambia.
    expect(r1.vistas.categoria.find((x) => x.etiqueta === "Café ficticio")).toMatchObject({ importe: "270.00" });
    expect(r1.vistas.categoria.reduce((n, x) => n + Math.round(Number(x.importe) * 100), 0)).toBe(Math.round(Number(r1.total.importe) * 100));
    // Quién puede revisarlo: nunca quien pagó, aunque tenga facultad suficiente; quien no pagó, solo con facultad
    // suficiente para la compra completa (la base dice por qué).
    const impedimento = async (u: string) => (await sql<{ i: string | null }[]>`
      select impedimento_revision_cambio(${u}, p.id) as i from pago_gasto p join gasto g on g.id = p.gasto_id where g.clave = ${c}`)[0].i;
    await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, limite_monto, limite_diario, motivo) values (${e.adm}, 'autorizacion.gasto', ${e.s}, 5000, 50000, 'Prueba')`;
    await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, limite_monto, limite_diario, motivo) values (${e.enc}, 'autorizacion.gasto', ${e.s}, 500, 5000, 'Prueba')`;
    expect(await impedimento(e.adm)).toBe("propio");
    expect(await impedimento(e.enc)).toBe("limite");
    expect(await impedimento(e.caja)).toBe("sin_facultad");
    expect(await revisarCambioComprado(sql, e.adm, e.codigo, { clave: c, motivo: MOTIVO }, PRUEBAS)).toEqual({ ok: false, error: "revision_cambio" });
    expect(await revisarCambioComprado(sql, e.enc, e.codigo, { clave: c, motivo: MOTIVO }, PRUEBAS)).toEqual({ ok: false, error: "revision_cambio" });
    // La base lo impide aunque se salte la pantalla.
    await expect(sql`insert into revision_cambio_compra (pago_id, gasto_id, motivo, por)
                     select p.id, p.gasto_id, ${MOTIVO}, ${e.adm} from pago_gasto p join gasto g on g.id = p.gasto_id where g.clave = ${c}`).rejects.toThrow(/propio/);
    expect(await revisarCambioComprado(sql, e.dg, e.codigo, { clave: c, motivo: "x" }, PRUEBAS)).toEqual({ ok: false, error: "motivo_revision" });
    expect((await detalleGasto(sql, e.dg, e.codigo, c))!.puedeRevisarCambio).toBe(true);
    expect((await detalleGasto(sql, e.adm, e.codigo, c))!.puedeRevisarCambio).toBe(false);
    const previa = (await sql<{ p: string }[]>`select autorizacion_previa_al(id, now()) as p from gasto where clave = ${c}`)[0].p;
    expect(await revisarCambioComprado(sql, e.dg, e.codigo, { clave: c, motivo: "Se compró café para la junta (ficticio)" }, PRUEBAS)).toEqual({ ok: true });
    expect(await revisarCambioComprado(sql, e.dg, e.codigo, { clave: c, motivo: MOTIVO }, PRUEBAS)).toEqual({ ok: false, error: "revision_no_aplica" });
    // Revisarlo no es autorización previa, no suma de nuevo ni mueve dinero.
    expect((await sql<{ p: string }[]>`select autorizacion_previa_al(id, now()) as p from gasto where clave = ${c}`)[0].p).toBe(previa);
    const r2 = (await reporte())!;
    const f2 = r2.filas.find((x) => x.clave === c)!;
    expect(f2).toMatchObject({ importe: "750.00", cambioComprado: "revisado" });
    expect(f2.revisado).toContain(CAMBIO_REVISADO);
    expect(f2.pendientes).not.toContain(CAMBIO_POR_REVISAR);
    expect(r2.total).toEqual(r1.total);
    // Con el corte anterior a la revisión, sigue por revisar.
    const r0 = (await reporte(antes.toISOString()))!;
    expect(r0.filas.find((x) => x.clave === c)!.cambioComprado).toBe("por_revisar");
    const d = (await detalleGasto(sql, e.dg, e.codigo, c))!;
    expect(d.cambioComprado?.revision).toMatchObject({ motivo: "Se compró café para la junta (ficticio)", por: "Dirección general DP" });
    await expect(sql`delete from revision_cambio_compra`).rejects.toThrow(/no se modifica/);
  });

  it("restricción y «Va en solicitud aparte»: no se agrega una partida restringida a un gasto que no lo era, ni se mezclan", async () => {
    const c = await conPartidas([[e.limpieza, 500], [e.papeleria, 300]]);
    expect(await pagar(c, "800", { lineas: [{ partida: 1, importe: "500" }, { partida: null, categoria: e.abogado, importe: "300" }], confirmo: true }, e.dg))
      .toEqual({ ok: false, error: "desglose_restringida" });
    // Un gasto restringido (dos subcuentas de remuneraciones): no se le agrega una no restringida ni otra cuenta.
    const r = await conPartidas([[e.sueldos, 700], [e.bonos, 300]], { solicita: e.dg });
    expect(await pagar(r, "1000", { lineas: [{ partida: 1, importe: "700" }, { partida: null, categoria: e.cafe, importe: "300" }], confirmo: true }, e.dg))
      .toEqual({ ok: false, error: "desglose_mezcla" });
    expect(await pagar(r, "1000", { lineas: [{ partida: 1, importe: "700" }, { partida: null, categoria: e.abogado, importe: "300" }], confirmo: true }, e.dg))
      .toEqual({ ok: false, error: "desglose_aparte" });
    expect(await pagar(r, "1000", { lineas: [{ partida: 1, importe: "700" }, { partida: 2, importe: "300" }], confirmo: true }, e.dg)).toEqual({ ok: true });
    // Quien no tiene acceso no ve el gasto ni su desglose.
    expect(await detalleGasto(sql, e.adm, e.codigo, r)).toBeNull();
    expect((await reporteGastos(sql, e.adm, { codigo: e.codigo, desde: hoy(), hasta: hoy() }))?.filas.some((x) => x.clave === r) ?? false).toBe(false);
  });

  it("al comprobar un anticipo: desglose de lo comprobado; con excedente, su parte de cada línea es obligatoria", async () => {
    const t = await abrirTurno(sql, e.caja, e.codigo, { bolsa: "2000.00", cajon: "0.00" }, PRUEBAS);
    if (!t.ok) throw new Error(t.error);
    const c = await conPartidas([[e.limpieza, 500], [e.papeleria, 300]]);
    expect(await pedirExcedente(sql, e.enc, e.codigo, { clave: c, importeReal: "900", envio: randomUUID() }, PRUEBAS)).toEqual({ ok: false, error: "excedente_varias_partidas" });
    expect(await entregarAnticipo(sql, e.caja, e.codigo, { clave: c, version: 1, lugar: "bolsa_visitas", recibe: e.rec }, PRUEBAS)).toEqual({ ok: true });
    expect(await confirmarAnticipo(sql, e.rec, e.codigo, { clave: c }, PRUEBAS)).toEqual({ ok: true });
    const comprobar = (gastado: string, desglose?: DatosDesglose) => comprobarAnticipo(sql, e.rec, e.codigo, {
      clave: c, gastado, pagadoEl: hoy(), aQuien: "", envio: randomUUID(), tipo: "nota", folio: "", motivoSin: "", desglose }, PRUEBAS);
    // Con excedente, hay que señalar su parte en cada línea (21 dic 2026, 10:31; se prueba en desglose-compra).
    expect(await comprobar("900", { lineas: [{ partida: 1, importe: "600" }, { partida: 2, importe: "300" }], confirmo: false })).toEqual({ ok: false, error: "desglose_excedente" });
    expect(await comprobar("700")).toEqual({ ok: false, error: "desglose_falta" });
    expect(await comprobar("700", { lineas: [{ partida: 1, importe: "450" }, { partida: 2, importe: "250" }], confirmo: false })).toEqual({ ok: true, cambio: "100.00", excedente: null });
    expect(await lineas(c)).toMatchObject([{ partida: 1, importe: "450.00" }, { partida: 2, importe: "250.00" }]);
  });

  it("sin pagar: el desglose solicitado aparece únicamente en «Aparte», con su estado; en pantalla, Excel y PDF", async () => {
    const c = await conPartidas([[e.limpieza, 120], [e.papeleria, 80]], { autorizar: false });
    const r = (await reporte())!;
    expect(r.filas.some((x) => x.clave === c)).toBe(false);
    const a = r.aparteDetalle.find((x) => x.clave === c)!;
    expect(a).toMatchObject({ tipo: "porAutorizar", importe: "200.00", estado: "Por autorizar" });
    expect(clasificacionSolicitada(a)).toMatch(/Utensilios ficticios: \$120\.00; .*Hojas ficticias: \$80\.00$/);
    // Otro cambio en lo comprado, todavía por revisar, junto al ya revisado.
    const otro = await conPartidas([[e.limpieza, 100], [e.papeleria, 50]]);
    expect(await pagar(otro, "150", { lineas: [{ partida: 1, importe: "100" }, { partida: null, categoria: e.cafe, importe: "50" }], confirmo: true })).toEqual({ ok: true });
    const d = await prepararDescargaGastos(sql, e.dg, { codigo: e.codigo, desde: hoy(), hasta: hoy(), formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    if (!d.ok) throw new Error(d.error);
    const libro = new (await import("exceljs")).default.Workbook();
    await libro.xlsx.load((await excelGastos(d.archivo)) as unknown as ArrayBuffer);
    const celdas: string[] = [];
    libro.eachSheet((h) => h.eachRow((f) => (f.values as unknown[]).slice(1).forEach((v) => celdas.push(String(v ?? "")))));
    expect(celdas).toContain("Clasificación solicitada");
    expect(celdas.some((v) => v.includes("Hojas ficticias: $80.00"))).toBe(true);
    expect(celdas.some((v) => v.includes("(no estaba en lo solicitado)"))).toBe(true);
    expect(celdas.some((v) => v.includes(CAMBIO_POR_REVISAR))).toBe(true);
    const pdf = textoPdf(await pdfGastos({ ...d.archivo, formato: "pdf" })).replace(/\s+/g, " ");
    expect(pdf).toContain("Clasificación solicitada");
    expect(pdf).toContain("Hojas ficticias: $80.00");
    expect(pdf).toContain("(no estaba en lo solicitado)");
    expect(pdf).toContain(CAMBIO_POR_REVISAR);
    expect(pdf).toContain(CAMBIO_REVISADO);
    // El historial (descarga con detalle) registra la revisión con su motivo, hasta el corte.
    expect(d.archivo.historial!.some((h) => h.evento === `${CAMBIO_REVISADO} · «Se compró café para la junta (ficticio)»` && h.persona === "Dirección general DP")).toBe(true);
    expect(celdas.some((v) => v.includes(CAMBIO_REVISADO))).toBe(true);
  });
});

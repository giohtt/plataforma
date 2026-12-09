import type postgres from "postgres";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cambiarCatalogo } from "@/lib/catalogo-egresos";
import {
  decidirGasto, decidirReembolso, detalleGasto, entregarAnticipo, pagarReembolso, registrarGastoPagado, registrarPago, solicitarGasto,
} from "@/lib/gastos";
import {
  avisarErrorObligacion, comprobarObligacion, confirmarRecepcionObligacion, confirmarReembolsoObligacion, misObligaciones, obligacionesDelGasto,
  recibirCambioObligacion, registrarExcedenteObligacion, revisarAvisoObligacion,
} from "@/lib/obligaciones";
import { entregaEnCurso, recibirTurno, registrarEntrega } from "@/lib/entregas";
import { abrirTurno, estadoTurno } from "@/lib/turnos";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";
import { plazosDePrueba } from "./plazos-prueba";
import { textoSinIdentificadores } from "./texto";

/**
 * «Mis obligaciones» (acordado el 8 dic 2026, 15:22; solo datos ficticios). Quien debe comprobar un anticipo, devolver
 * su cambio o confirmar un reembolso de un egreso restringido que no puede consultar cumple sin acceso al egreso. La
 * marca de restricción sigue bloqueada en la base: aquí se simula solo dentro de la prueba.
 */
let sql: postgres.Sql;
let cerrar: () => Promise<void>;
const PRUEBAS = { entorno: "pruebas" as const };
const NADIE = { hubo: false as const };
const D = "@prueba.fitnessland.invalid";
const MOTIVO = "Prueba ficticia de obligaciones";
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
const e: Record<string, string> = {};
const c: Record<string, string> = {};
const SECRETOS = /Nómina ficticia|Sueldos ficticios|Remuneraciones ficticias|Proveedor secreto/;

async function cuenta(nombre: string, asignaciones: [string, string][], general = false) {
  const [x] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values (${nombre}, ${`ob-${randomUUID().slice(0, 8)}${D}`}, true) returning id`;
  for (const [rol, s] of asignaciones) await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${x.id}, ${rol}, ${s}, 'Prueba')`;
  if (general) {
    await sql`insert into alcance_general (usuario_id, rol, motivo) values (${x.id}, 'direccion', 'Prueba')`;
    await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, sin_limite, motivo) values (${x.id}, 'autorizacion.gasto', true, true, 'Prueba')`;
  }
  return x.id;
}
async function catalogo(accion: string, destino: string, nombre: string, tipo = "") {
  const base = { accion, destino, nombre, tipo, motivo: MOTIVO };
  const v = await cambiarCatalogo(sql, e.dg, { ...base, codigoEsperado: "", confirmar: false }, PRUEBAS);
  if (!v.ok) throw new Error(v.error);
  const r = await cambiarCatalogo(sql, e.dg, { ...base, codigoEsperado: v.previa.codigo, nombreEsperado: v.previa.nombreNuevo ?? "", confirmar: true }, PRUEBAS);
  if (!r.ok) throw new Error(r.error);
  return r.previa.codigo;
}
async function anticipo(importe: string, recibe: string, etiqueta = importe) {
  const r = await solicitarGasto(sql, e.enc, e.X, { concepto: "Nómina ficticia en anticipo", categoria: e.cat, importe, proveedor: `Proveedor secreto ${etiqueta}`, nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
  if (!r.ok) throw new Error(r.error);
  expect(await decidirGasto(sql, e.dg, e.X, { clave: r.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
  expect(await entregarAnticipo(sql, e.sale, e.X, { clave: r.clave, version: 1, lugar: "bolsa_visitas", recibe }, PRUEBAS)).toEqual({ ok: true });
  return r.clave;
}
const referenciaDe = async (clave: string) => (await sql<{ referencia: string }[]>`
  select o.referencia from obligacion o join anticipo_gasto a on a.id = o.anticipo_id join gasto g on g.id = a.gasto_id where g.clave = ${clave}
  union all
  select o.referencia from obligacion o join reembolso_gasto r on r.id = o.reembolso_id join pago_gasto p on p.id = r.pago_id join gasto g on g.id = p.gasto_id where g.clave = ${clave}`)[0].referencia;
const movimientos = async () => (await sql<{ n: number }[]>`select count(*)::int as n from movimiento_efectivo where turno_id = ${e.turno}`)[0].n;
const idDe = async (clave: string) => (await sql<{ id: string }[]>`select id from gasto where clave = ${clave}`)[0].id;
const pasos = async (u: string) => (await misObligaciones(sql, u)).map((o) => [o.referencia, o.paso]);

describe.skipIf(!URL_ADMIN)("Mis obligaciones de egresos restringidos", () => {
  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 4 }));
    await cargarDatosPrueba(sql, PRUEBAS);
    e.X = `O${randomUUID().replace(/[^0-9]/g, "").slice(0, 3)}`;
    [{ id: e.sX }] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${"Obligaciones " + e.X}, ${e.X}) returning id`;
    await plazosDePrueba(sql, e.sX);
    e.dg = await cuenta("Dirección general OB", [["direccion", e.sX]], true);
    e.otraDir = await cuenta("Dirección sin acceso OB", [["direccion", e.sX]], true);
    e.sale = await cuenta("Recepción caja OB", [["recepcion", e.sX]]);
    e.otra = await cuenta("Recepción relevo OB", [["recepcion", e.sX]]);
    e.rec = await cuenta("Recepción con anticipo OB", [["recepcion", e.sX]]);
    e.enc = await cuenta("Encargado OB", [["encargado", e.sX]]);
    const g = await catalogo("crear_grupo", "", "Remuneraciones ficticias", "operativo");
    const cu = await catalogo("crear_cuenta", g, "Sueldos ficticios");
    const sub = await catalogo("crear_subcuenta", cu, "Nómina ficticia");
    [{ id: e.cuenta }] = await sql<{ id: string }[]>`select id from catalogo_cuenta where codigo = ${cu}`;
    [{ clave: e.cat }] = await sql<{ clave: string }[]>`select clave from categoria_gasto where codigo = ${sub}`;
    const t = await abrirTurno(sql, e.sale, e.X, { bolsa: "2000.00", cajon: "0.00" }, PRUEBAS);
    if (!t.ok) throw new Error(t.error);
    e.turno = t.turnoId;

    // Antes de la marca (anticipos nuevos de egresos restringidos siguen pendientes de aprobar):
    c.anticipo = await anticipo("100", e.rec);
    c.aviso = await anticipo("50", e.rec);
    c.exc = await anticipo("100", e.rec, "excedente");
    const r = await registrarGastoPagado(sql, e.enc, e.X, {
      concepto: "Nómina ficticia pagada con dinero propio", categoria: e.cat, importe: "80", proveedor: "Proveedor secreto", nota: "", pagaId: "", origen: "dinero_personal",
      pagadoPor: e.rec, pagadoEl: hoy(), turno: "", aQuien: "", cuenta: "", referencia: "", motivoPagado: "Prueba ficticia: urgente", tipo: "ticket", folio: "", motivoSin: "", envio: randomUUID(),
    }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    c.reembolso = r.clave;
    expect(await decidirReembolso(sql, e.dg, e.X, { clave: c.reembolso, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
    expect(await pagarReembolso(sql, e.dg, e.X, { clave: c.reembolso, origen: "transferencia", cuenta: "Cuenta ficticia", referencia: "TRF-OB1" }, PRUEBAS)).toEqual({ ok: true });

    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update catalogo_cuenta set restringida = true where id = ${e.cuenta}`;
    });
    await sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, todas_las_sucursales, otorgado_por, motivo) values (${e.dg}, true, true, ${e.dg}, ${MOTIVO})`;
  });
  afterAll(async () => cerrar?.());

  it("referencia propia y fija; solo la ve quien participa; sin concepto, proveedor, subcuenta, clave ni acceso al egreso", async () => {
    const ref = await referenciaDe(c.anticipo);
    expect(ref).toMatch(/^OB-\d{6}$/);
    expect(ref).not.toContain(c.anticipo);
    await expect(sql`update obligacion set referencia = 'OB-999999' where referencia = ${ref}`).rejects.toThrow();
    const mias = await misObligaciones(sql, e.rec);
    expect(mias.map((o) => [o.referencia, o.paso]).sort()).toEqual([
      [ref, "confirmar_recepcion"], [await referenciaDe(c.aviso), "confirmar_recepcion"], [await referenciaDe(c.exc), "confirmar_recepcion"],
      [await referenciaDe(c.reembolso), "confirmar_reembolso"],
    ].sort());
    const t = textoSinIdentificadores(mias);
    for (const k of [c.anticipo, c.aviso, c.reembolso, c.exc]) expect(t).not.toContain(k);
    expect(t).not.toMatch(SECRETOS);
    expect(await detalleGasto(sql, e.rec, e.X, c.anticipo)).toBeNull();
    // No participan: quien solicitó, la caja sin cambio pendiente, Dirección sin acceso.
    for (const u of [e.enc, e.sale, e.otraDir]) expect(await misObligaciones(sql, u)).toEqual([]);
    // Con acceso lo atiende en el detalle del gasto, y ve la relación con la referencia.
    expect(await misObligaciones(sql, e.dg)).toEqual([]);
    expect((await obligacionesDelGasto(sql, e.dg, await idDe(c.anticipo))).referencias).toEqual([{ referencia: ref, tipo: "anticipo" }]);
    expect((await obligacionesDelGasto(sql, e.otraDir, await idDe(c.anticipo))).referencias).toEqual([]);
    // Con acceso vigente no aparece aquí; al revocarlo, sí (la obligación sigue).
    const [{ id }] = await sql<{ id: string }[]>`
      insert into acceso_restringido (usuario_id, todas_las_cuentas, todas_las_sucursales, otorgado_por, motivo) values (${e.rec}, true, true, ${e.dg}, ${MOTIVO}) returning id`;
    expect(await misObligaciones(sql, e.rec)).toEqual([]);
    await sql`update acceso_restringido set revocado_en = now(), revocado_por = ${e.dg}, motivo_revocacion = ${MOTIVO} where id = ${id}`;
    expect(await misObligaciones(sql, e.rec)).toHaveLength(4);
  });

  it("comprobar y recibir el cambio son pasos distintos; devoluciones parciales; cada entrada a caja una sola vez", async () => {
    const ref = await referenciaDe(c.anticipo);
    expect(await comprobarObligacion(sql, e.rec, ref, { gastado: "70", pagadoEl: hoy(), aQuien: "", envio: randomUUID(), cubrio: "", tipo: "ticket", folio: "", motivoSin: "" }, PRUEBAS))
      .toEqual({ ok: false, error: "obligacion" }); // primero confirma que lo recibió
    expect(await confirmarRecepcionObligacion(sql, e.enc, ref, PRUEBAS)).toEqual({ ok: false, error: "obligacion" });
    expect(await confirmarRecepcionObligacion(sql, e.rec, ref, PRUEBAS)).toEqual({ ok: true });
    // Más que el anticipo sin confirmar la diferencia exacta: no queda nada registrado.
    expect(await comprobarObligacion(sql, e.rec, ref, { gastado: "150", pagadoEl: hoy(), aQuien: "", envio: randomUUID(), cubrio: "", tipo: "ticket", folio: "", motivoSin: "" }, PRUEBAS))
      .toEqual({ ok: false, error: "confirmar_excedente" });
    expect(await comprobarObligacion(sql, e.rec, ref, { gastado: "150", pagadoEl: hoy(), aQuien: "", envio: randomUUID(), cubrio: "40", tipo: "ticket", folio: "", motivoSin: "" }, PRUEBAS))
      .toEqual({ ok: false, error: "confirmar_excedente" });
    const antes = await movimientos();
    expect(await comprobarObligacion(sql, e.rec, ref, { gastado: "70", pagadoEl: hoy(), aQuien: "", envio: randomUUID(), cubrio: "", tipo: "ticket", folio: "A-9", motivoSin: "" }, PRUEBAS))
      .toEqual({ ok: true, cambio: "30.00", excedente: "0.00" });
    // Declarar que sobra dinero no registra ninguna entrada.
    expect(await movimientos()).toBe(antes);
    expect(await sql`select 1 from comprobante_gasto where gasto_id = ${await idDe(c.anticipo)} and registrado_por = ${e.rec}`).toHaveLength(1);
    expect(await comprobarObligacion(sql, e.rec, ref, { gastado: "70", pagadoEl: hoy(), aQuien: "", envio: randomUUID(), cubrio: "", tipo: "ticket", folio: "", motivoSin: "" }, PRUEBAS))
      .toEqual({ ok: false, error: "obligacion" });
    expect((await misObligaciones(sql, e.rec)).find((o) => o.referencia === ref)).toMatchObject({ paso: "devolver_cambio", pendiente: "30.00" });
    // La responsable vigente la ve con quién lo entrega; sin datos del egreso.
    const caja = await misObligaciones(sql, e.sale);
    expect(caja).toEqual([expect.objectContaining({ referencia: ref, paso: "recibir_cambio", pendiente: "30.00", contraparte: "Recepción con anticipo OB" })]);
    expect(textoSinIdentificadores(caja)).not.toMatch(SECRETOS);
    expect(textoSinIdentificadores(caja)).not.toContain(c.anticipo);
    // Quien lo debe no se lo recibe a sí misma.
    expect(await recibirCambioObligacion(sql, e.rec, ref, { importe: "10", envio: randomUUID() }, PRUEBAS)).toEqual({ ok: false, error: "obligacion" });
    // Parcial: $10; el mismo envío repetido no registra otra entrada.
    const envio = randomUUID();
    expect(await recibirCambioObligacion(sql, e.sale, ref, { importe: "10", envio }, PRUEBAS)).toEqual({ ok: true, pendiente: "20.00" });
    expect(await recibirCambioObligacion(sql, e.sale, ref, { importe: "10", envio }, PRUEBAS)).toEqual({ ok: true, pendiente: "20.00" });
    expect(await movimientos()).toBe(antes + 1);
    const [x] = await sql<{ entregado_por: string; recibido_por: string; n: number }[]>`
      select c.entregado_por, c.recibido_por, (select count(*)::int from movimiento_efectivo m where m.cambio_anticipo_id = c.id) as n
      from anticipo_cambio c where c.clave_envio = ${envio}`;
    expect(x).toEqual({ entregado_por: e.rec, recibido_por: e.sale, n: 1 });
    expect(await recibirCambioObligacion(sql, e.sale, ref, { importe: "25", envio: randomUUID() }, PRUEBAS)).toMatchObject({ ok: false, error: "cambio" });
    // La base: quien entrega es quien recibió el anticipo.
    const [{ anticipo }] = await sql<{ anticipo: string }[]>`select a.id as anticipo from anticipo_gasto a where a.gasto_id = ${await idDe(c.anticipo)}`;
    await expect(sql`insert into anticipo_cambio (anticipo_id, importe, recibido_por, entregado_por) values (${anticipo}, 1, ${e.sale}, ${e.enc})`)
      .rejects.toThrow(/lo entrega quien recibió el anticipo/);

    // Relevo con la pantalla abierta: la anterior ya no es responsable; no puede recibir. La nueva sí.
    const abierta = await misObligaciones(sql, e.sale);
    expect(abierta).toHaveLength(1);
    const esperado = (await estadoTurno(sql, e.sale, e.X))!.turno!.lugares.find((l) => l.tipo === "bolsa_visitas")!.esperado!;
    const ent = await registrarEntrega(sql, e.sale, e.X, { turnoId: e.turno, conteo: { bolsa: esperado, cajon: "0" }, recibe: e.otra, nota: "", apoyo: NADIE }, PRUEBAS);
    if (!ent.ok) throw new Error(ent.error);
    const enCurso = (await entregaEnCurso(sql, e.turno))!;
    const rt = await recibirTurno(sql, e.otra, e.X, { entregaId: enCurso.id, version: enCurso.version, conteo: { bolsa: esperado, cajon: "0" }, aclaracion: "", apoyo: NADIE }, PRUEBAS);
    if (!rt.ok) throw new Error(JSON.stringify(rt));
    const turnoAnterior = e.turno;
    [{ id: e.turno }] = await sql<{ id: string }[]>`select id from turno where sucursal_id = ${e.sX} and cerrado_en is null`;
    const nuevo = await movimientos();
    expect(await recibirCambioObligacion(sql, e.sale, ref, { importe: "20", envio: randomUUID() }, PRUEBAS)).toEqual({ ok: false, error: "obligacion" });
    expect(await misObligaciones(sql, e.sale)).toEqual([]);
    expect(await movimientos()).toBe(nuevo);
    expect((await sql<{ n: number }[]>`select count(*)::int as n from movimiento_efectivo where turno_id = ${turnoAnterior}`)[0].n).toBe(antes + 1);
    expect(await recibirCambioObligacion(sql, e.otra, ref, { importe: "20", envio: randomUUID() }, PRUEBAS)).toEqual({ ok: true, pendiente: "0.00" });
    expect(await movimientos()).toBe(nuevo + 1);
    // Cumplida: ya no aparece para nadie.
    for (const u of [e.rec, e.otra]) expect((await misObligaciones(sql, u)).map((o) => o.referencia)).not.toContain(ref);
  });

  it("confirmar un reembolso solo reconoce que se recibió: no crea otro pago; es completo y único", async () => {
    const ref = await referenciaDe(c.reembolso);
    const cuenta = async () => (await sql<{ p: number; r: number; m: number }[]>`
      select (select count(*)::int from pago_gasto) as p, (select count(*)::int from reembolso_gasto) as r, (select count(*)::int from movimiento_efectivo) as m`)[0];
    const antes = await cuenta();
    expect(await confirmarReembolsoObligacion(sql, e.enc, ref, PRUEBAS)).toEqual({ ok: false, error: "obligacion" });
    expect(await confirmarReembolsoObligacion(sql, e.rec, ref, PRUEBAS)).toEqual({ ok: true });
    expect(await cuenta()).toEqual(antes);
    expect(await sql`select 1 from reembolso_recibido x join reembolso_gasto r on r.id = x.reembolso_id join pago_gasto p on p.id = r.pago_id
                     where p.gasto_id = ${await idDe(c.reembolso)} and x.por = ${e.rec}`).toHaveLength(1);
    expect(await confirmarReembolsoObligacion(sql, e.rec, ref, PRUEBAS)).toEqual({ ok: false, error: "obligacion" });
    expect((await misObligaciones(sql, e.rec)).map((o) => o.referencia)).not.toContain(ref);
  });

  it("avisar un error no cambia importes ni plazos; lo revisa Dirección con acceso y queda registrado", async () => {
    const ref = await referenciaDe(c.aviso);
    const id = await idDe(c.aviso);
    const estado = async () => (await sql`
      select a.importe::text, p.comprobar_antes, p.vencido_comprobar from anticipo_gasto a cross join lateral plazo_anticipo_al(a.id, now()) p where a.gasto_id = ${id}`)[0];
    const antes = await estado();
    expect(await avisarErrorObligacion(sql, e.rec, ref, "x", PRUEBAS)).toEqual({ ok: false, error: "nota" });
    expect(await avisarErrorObligacion(sql, e.enc, ref, "Prueba: no es mío", PRUEBAS)).toEqual({ ok: false, error: "obligacion" });
    expect(await avisarErrorObligacion(sql, e.rec, ref, "Prueba ficticia: me entregaron $40, no $50", PRUEBAS)).toEqual({ ok: true });
    expect(await estado()).toEqual(antes);
    expect((await misObligaciones(sql, e.rec)).find((o) => o.referencia === ref)).toMatchObject({
      paso: "confirmar_recepcion", importe: "50.00", avisos: [expect.objectContaining({ nota: "Prueba ficticia: me entregaron $40, no $50", revision: null })],
    });
    // La base: solo quien participa avisa; nada se edita.
    const [{ o }] = await sql<{ o: string }[]>`select id as o from obligacion where referencia = ${ref}`;
    await expect(sql`insert into aviso_obligacion (obligacion_id, nota, por) values (${o}, 'Prueba: aviso ajeno', ${e.enc})`).rejects.toThrow(/Solo quien participa/);
    await expect(sql`update aviso_obligacion set nota = 'cambiada'`).rejects.toThrow();
    // Dirección con acceso lo ve en el detalle y lo revisa; Dirección sin acceso no.
    const o2 = await obligacionesDelGasto(sql, e.dg, id);
    expect(o2).toMatchObject({ puedeRevisar: true, avisos: [expect.objectContaining({ referencia: ref, por: "Recepción con anticipo OB", revision: null })] });
    const aviso = o2.avisos[0].id;
    expect(await revisarAvisoObligacion(sql, e.otraDir, aviso, "Prueba: revisado sin acceso", PRUEBAS)).toEqual({ ok: false, error: "no_encontrada" });
    await expect(sql`insert into revision_aviso_obligacion (aviso_id, nota, por) values (${aviso}, 'Prueba: revisado sin acceso', ${e.otraDir})`)
      .rejects.toThrow(/egreso restringido sin acceso/);
    expect(await revisarAvisoObligacion(sql, e.dg, aviso, "Prueba ficticia: se corrigió con el procedimiento normal", PRUEBAS)).toEqual({ ok: true });
    expect((await obligacionesDelGasto(sql, e.dg, id)).avisos[0].revision).toMatchObject({ por: "Dirección general OB" });
    expect(await estado()).toEqual(antes);
  });

  it("excedente: solo quien recibió el anticipo declara la diferencia; sigue el circuito existente y nada se duplica", async () => {
    const ref = await referenciaDe(c.exc);
    const raiz = await idDe(c.exc);
    const pagado = async () => (await sql<{ n: number; s: string; g: number }[]>`
      select count(p.*)::int as n, coalesce(sum(p.importe) filter (where p.origen <> 'dinero_personal' or true), 0)::numeric(12, 2)::text as s,
             (select count(*)::int from gasto x where x.compra_de = ${raiz}) as g
      from gasto g join pago_gasto p on p.gasto_id = g.id where g.id = ${raiz} or g.compra_de = ${raiz}`)[0];
    expect(await confirmarRecepcionObligacion(sql, e.rec, ref, PRUEBAS)).toEqual({ ok: true });
    const envio = randomUUID();
    const datos = { gastado: "170", pagadoEl: hoy(), aQuien: "", envio, cubrio: "70.00", tipo: "nota", folio: "N-7", motivoSin: "" };
    expect(await comprobarObligacion(sql, e.rec, ref, datos, PRUEBAS)).toEqual({ ok: true, cambio: "0.00", excedente: "70.00" });
    // El mismo envío repetido: ni otra solicitud ni otro pago.
    expect(await comprobarObligacion(sql, e.rec, ref, datos, PRUEBAS)).toEqual({ ok: false, error: "paso" });
    expect(await pagado()).toEqual({ n: 1, s: "100.00", g: 1 });
    const [ex] = await sql<{ id: string; clave: string; solicitado_por: string; importe: string; categoria: string }[]>`
      select g.id, g.clave, g.solicitado_por, v.importe::text, v.categoria from gasto g join gasto_version v on v.gasto_id = g.id where g.compra_de = ${raiz}`;
    expect(ex).toMatchObject({ solicitado_por: e.rec, importe: "70.00", categoria: e.cat });
    // Declararlo no lo autoriza: espera a quien tiene acceso y facultad. Sin acceso no lo ve ni lo decide.
    const mia = (await misObligaciones(sql, e.rec)).find((o) => o.referencia === ref)!;
    expect(mia).toMatchObject({ paso: "excedente_por_autorizar", excedente: "70.00" });
    expect(textoSinIdentificadores(mia)).not.toContain(ex.clave);
    expect(await registrarExcedenteObligacion(sql, e.rec, ref, PRUEBAS)).toEqual({ ok: false, error: "obligacion" });
    expect(await decidirGasto(sql, e.otraDir, e.X, { clave: ex.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: false, error: "no_encontrada" });
    expect(await decidirGasto(sql, e.dg, e.X, { clave: ex.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
    // Quien tiene acceso no sustituye a quien puso el dinero.
    expect(await registrarPago(sql, e.dg, e.X, { clave: ex.clave, version: 1, origen: "dinero_personal", importe: "70", aQuien: "", pagadoEl: hoy(), cuenta: "", referencia: "",
                                                 tipo: "", folio: "", motivoSin: "" }, PRUEBAS)).toMatchObject({ ok: false });
    expect((await misObligaciones(sql, e.rec)).find((o) => o.referencia === ref)).toMatchObject({ paso: "registrar_excedente", excedente: "70.00" });
    expect(await registrarExcedenteObligacion(sql, e.enc, ref, PRUEBAS)).toEqual({ ok: false, error: "obligacion" });
    expect(await registrarExcedenteObligacion(sql, e.rec, ref, PRUEBAS)).toEqual({ ok: true });
    expect(await registrarExcedenteObligacion(sql, e.rec, ref, PRUEBAS)).toEqual({ ok: true });
    const [p] = await sql<{ n: number; origen: string; pagado_por: string; registrado_por: string; importe: string }[]>`
      select count(*) over ()::int as n, origen, pagado_por, registrado_por, importe::text from pago_gasto where gasto_id = ${ex.id}`;
    expect(p).toEqual({ n: 1, origen: "dinero_personal", pagado_por: e.rec, registrado_por: e.rec, importe: "70.00" });
    expect(await pagado()).toEqual({ n: 2, s: "170.00", g: 1 });
    expect((await misObligaciones(sql, e.rec)).map((o) => o.referencia)).not.toContain(ref);
    // El reembolso se decide aparte; pagarlo y confirmarlo no aumenta lo pagado al proveedor.
    expect(await decidirReembolso(sql, e.dg, e.X, { clave: ex.clave, decision: "autorizado", motivo: "Prueba: el comprobante está en la compra original" }, PRUEBAS)).toEqual({ ok: true });
    expect(await pagarReembolso(sql, e.dg, e.X, { clave: ex.clave, origen: "transferencia", cuenta: "Cuenta ficticia", referencia: "TRF-OB2" }, PRUEBAS)).toEqual({ ok: true });
    const r = await referenciaDe(ex.clave);
    expect(await confirmarReembolsoObligacion(sql, e.rec, r, PRUEBAS)).toEqual({ ok: true });
    expect(await pagado()).toEqual({ n: 2, s: "170.00", g: 1 });
    // La base: sin acceso no crea un segundo excedente ni otra solicitud en la compra, ni siquiera con un anticipo
    // aún sin comprobar (la solicitud solo vale ligada a su comprobación, en la misma operación).
    const stray = (compra: string) => sql.begin(async (tx) => {
      const [g] = await tx<{ id: string }[]>`
        insert into gasto (sucursal_id, sucursal_paga_id, compra_de, solicitado_por, clave_envio, numero, clave)
        values (${e.sX}, ${e.sX}, ${compra}, ${e.rec}, ${randomUUID()}, 0, '') returning id`;
      await tx`insert into gasto_version (gasto_id, version, concepto, categoria, importe, registrada_por) values (${g.id}, 1, 'Otro excedente ficticio', ${e.cat}, 10, ${e.rec})`;
    });
    await expect(stray(raiz)).rejects.toThrow(/no tienes acceso vigente/);
    await expect(stray(await idDe(c.aviso))).rejects.toThrow(/egreso restringido sin acceso/);
  });

  it("la base solo exceptúa el comprobante al comprobar: fuera de ese paso, sin acceso no se registra", async () => {
    await expect(sql`insert into comprobante_gasto (gasto_id, tipo, folio, registrado_por) values (${await idDe(c.aviso)}, 'ticket', null, ${e.rec})`)
      .rejects.toThrow(/egreso restringido sin acceso/);
    // Entregar anticipos nuevos de egresos restringidos sigue pendiente.
    const r = await solicitarGasto(sql, e.dg, e.X, { concepto: "Nómina ficticia nueva", categoria: e.cat, importe: "20", proveedor: "", nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    expect(await decidirGasto(sql, e.otraDir, e.X, { clave: r.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: false, error: "no_encontrada" });
    expect(await decidirGasto(sql, e.dg, e.X, { clave: r.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
    await sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, todas_las_sucursales, otorgado_por, motivo) values (${e.otra}, true, true, ${e.dg}, ${MOTIVO})`;
    expect(await entregarAnticipo(sql, e.otra, e.X, { clave: r.clave, version: 1, lugar: "bolsa_visitas", recibe: e.rec }, PRUEBAS)).toEqual({ ok: false, error: "restringido_pendiente" });
  });
});

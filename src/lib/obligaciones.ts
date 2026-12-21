import type postgres from "postgres";
import { leerImporte } from "@/lib/datos-turno";
import type { LugarAnticipo } from "@/lib/datos-gasto";
import type { Entorno } from "@/lib/entorno";
import {
  desgloseDelExcedente, guardarDesglose, leerComprobante, nucleoComprobarAnticipo, nucleoConfirmarAnticipo, nucleoConfirmarReembolso, nucleoRecibirCambio,
  type DatosComprobante, type ErrorGasto, type LineaDeclarada, type OrigenPago,
} from "@/lib/gastos";
import { esIdentificadorValido } from "@/lib/permisos";

/**
 * «Mis obligaciones» (acordado el 8 dic 2026, 15:22; solo datos ficticios; la base lo respalda en 0072).
 * Quien debe comprobar un anticipo, devolver su cambio o confirmar un reembolso de un egreso restringido que no puede
 * consultar cumple aquí, sin acceso al egreso:
 * - Ve solo su tarjeta: referencia propia (fija, distinta de la clave), tipo, importe a su cargo, fechas y plazos, la
 *   sucursal que paga y a quién entregar. Nunca concepto, proveedor, subcuenta, clave ni enlace al gasto.
 * - La ve solo quien debe cumplirla o quien debe recibir el dinero (la responsable vigente del lugar, para el cambio).
 * - Comprobar y recibir el cambio son pasos distintos: declarar que sobra dinero no registra entrada; entra a caja cuando
 *   la responsable lo cuenta y lo recibe (puede ser en partes). Confirmar un reembolso solo reconoce que se recibió.
 * - «Hay un error en esta obligación» no cambia importes ni suspende plazos: lo revisa Dirección con acceso.
 * Lo que la persona sí puede consultar se atiende en el detalle del gasto, como siempre.
 */
type Sql = postgres.Sql;
type Tx = postgres.TransactionSql;
const REFERENCIA = /^OB-\d{6,9}$/;

export type TipoObligacion = "anticipo" | "cambio_por_recibir" | "reembolso";
export type Obligacion = {
  referencia: string;
  tipo: TipoObligacion;
  /** Paso pendiente. */
  paso: "confirmar_recepcion" | "comprobar" | "devolver_cambio" | "recibir_cambio" | "confirmar_reembolso"
    | "excedente_por_autorizar" | "registrar_excedente" | "responder_pregunta";
  /** Diferencia que quien recibió el anticipo declaró haber cubierto con dinero personal (solicitud aparte). */
  excedente: string | null;
  importe: string;
  /** Cambio que falta devolver o recibir (anticipos ya comprobados). */
  pendiente: string | null;
  entregadoEn: Date;
  sucursalPaga: string;
  lugar: LugarAnticipo | null;
  /** A quién entrega o de quién recibe. */
  contraparte: string | null;
  comprobarAntes: Date | null;
  devolverAntes: Date | null;
  vencido: boolean;
  /** Primer día válido para la fecha del pago al proveedor (entrega del anticipo), en la sucursal que paga. */
  desde: string;
  hoy: string;
  avisos: { en: Date; nota: string; revision: { en: Date; nota: string } | null }[];
  /** La compra tiene varias partidas (21 dic 2026, 10:31): se declara qué se compró, sin ver el catálogo. */
  variasPartidas: boolean;
  /**
   * Preguntas de quien clasifica sobre lo que declaró (21 dic 2026, 11:24), con la línea a la que se refieren y su
   * respuesta. Las notas internas no se muestran aquí.
   */
  preguntas: PreguntaDesglose[];
};
export type PreguntaDesglose = {
  id: string; pregunta: string; en: Date; linea: { descripcion: string; importe: string } | null; respuesta: { texto: string; en: Date } | null;
};

type Fila = {
  obligacion: string; referencia: string; anticipo: string | null; gasto: string; recibe: string | null; importe: string; en: Date;
  sucursal: string; sucursal_paga_id: string; lugar: LugarAnticipo | null; recibido: boolean | null; comprobado: boolean | null; pendiente: string | null;
  quien_recibe: string | null; reembolso_beneficiario: string | null; reembolso_recibido: boolean | null; reembolso_por: string | null;
  comprobar_antes: Date | null; devolver_antes: Date | null; vencido: boolean; desde: string; hoy: string; responsable: boolean;
  excedente: string | null; excedente_gasto: string | null; excedente_decision: "autorizado" | "rechazado" | null; excedente_autorizado: string | null;
  excedente_pagado: boolean; clave: string; varias: boolean; sin_responder: boolean;
};

/**
 * Obligaciones pendientes de esta persona en egresos que NO puede consultar. `referencia`: solo esa. Cada condición
 * de quién participa se evalúa ahora (también al actuar): si deja de ser la responsable vigente, deja de verla.
 */
async function filas(db: Sql | Tx, usuarioId: string, referencia: string | null, bloquear = false): Promise<Fila[]> {
  return [...await db<Fila[]>`
    select o.id as obligacion, o.referencia, a.id as anticipo, coalesce(a.gasto_id, p.gasto_id) as gasto, a.recibe,
           coalesce(a.importe, r.importe)::text as importe, coalesce(a.en, r.en) as en, s.nombre as sucursal, g.sucursal_paga_id,
           a.lugar, exists (select 1 from anticipo_recibido x where x.anticipo_id = a.id) as recibido, k.anticipo_id is not null as comprobado,
           case when k.anticipo_id is not null then (k.cambio - (select coalesce(sum(x.importe), 0) from anticipo_cambio x where x.anticipo_id = a.id))::numeric(12, 2)::text end as pendiente,
           ur.nombre as quien_recibe, p.pagado_por as reembolso_beneficiario,
           exists (select 1 from reembolso_recibido x where x.reembolso_id = r.id) as reembolso_recibido, ur2.nombre as reembolso_por,
           pl.comprobar_antes, pl.devolver_antes, coalesce(pl.vencido_comprobar or pl.vencido_cambio, false) as vencido,
           to_char(dia_en_sucursal(g.sucursal_paga_id, coalesce(a.en, r.en)), 'YYYY-MM-DD') as desde,
           to_char(dia_en_sucursal(g.sucursal_paga_id, now()), 'YYYY-MM-DD') as hoy,
           a.id is not null and a.recibe <> ${usuarioId} as responsable,
           case when k.excedente > 0 then k.excedente::text end as excedente, k.excedente_gasto_id as excedente_gasto,
           (select d.decision from decision_gasto d where d.gasto_id = k.excedente_gasto_id order by d.version desc, d.en desc limit 1) as excedente_decision,
           (select d.importe::text from decision_gasto d where d.gasto_id = k.excedente_gasto_id and d.decision = 'autorizado' order by d.version desc limit 1) as excedente_autorizado,
           exists (select 1 from pago_gasto x where x.gasto_id = k.excedente_gasto_id) as excedente_pagado, g.clave,
           (select count(*) from gasto_partida gp where gp.gasto_id = a.gasto_id and gp.version = a.version) > 1 as varias,
           exists (select 1 from pregunta_desglose q where q.anticipo_id = a.id and not exists (select 1 from respuesta_desglose r where r.pregunta_id = q.id)) as sin_responder
    from obligacion o
    left join anticipo_gasto a on a.id = o.anticipo_id
    left join anticipo_comprobado k on k.anticipo_id = a.id
    left join reembolso_gasto r on r.id = o.reembolso_id
    left join pago_gasto p on p.id = r.pago_id
    join gasto g on g.id = coalesce(a.gasto_id, p.gasto_id)
    join sucursal s on s.id = g.sucursal_paga_id
    left join usuario ur on ur.id = a.recibe
    left join usuario ur2 on ur2.id = r.pagado_por
    left join lateral plazo_anticipo_al(a.id, now()) pl on a.id is not null
    where (${referencia}::text is null or o.referencia = ${referencia})
      and (a.recibe = ${usuarioId} or p.pagado_por = ${usuarioId} or k.cambio > 0)
      and participa_en_obligacion(${usuarioId}, o.id)
      and not egreso_visible(${usuarioId}, g.id)
    order by coalesce(a.en, r.en), o.referencia
    ${bloquear ? db`for update of o` : db``}`];
}

function aObligacion(f: Fila, usuarioId: string, avisos: Obligacion["avisos"], preguntas: PreguntaDesglose[] = []): Obligacion | null {
  const base = {
    referencia: f.referencia, importe: f.importe, entregadoEn: f.en, sucursalPaga: f.sucursal, lugar: f.lugar,
    comprobarAntes: null as Date | null, devolverAntes: null as Date | null, vencido: false, desde: f.desde, hoy: f.hoy, avisos, pendiente: null as string | null,
    excedente: f.excedente, variasPartidas: Boolean(f.varias), preguntas: f.recibe === usuarioId ? preguntas : [],
  };
  if (!f.anticipo) {
    if (f.reembolso_beneficiario !== usuarioId || f.reembolso_recibido) return null;
    return { ...base, tipo: "reembolso", paso: "confirmar_reembolso", contraparte: f.reembolso_por, lugar: null };
  }
  const plazos = { comprobarAntes: f.comprobar_antes, devolverAntes: f.devolver_antes, vencido: f.vencido };
  if (f.recibe === usuarioId) {
    if (!f.recibido) return { ...base, ...plazos, tipo: "anticipo", paso: "confirmar_recepcion", contraparte: null };
    if (!f.comprobado) return { ...base, ...plazos, tipo: "anticipo", paso: "comprobar", contraparte: null };
    if (f.pendiente && Number(f.pendiente) > 0) {
      return { ...base, ...plazos, tipo: "anticipo", paso: "devolver_cambio", pendiente: f.pendiente, contraparte: "la responsable vigente del lugar" };
    }
    // Excedente: primero lo autoriza quien tiene acceso y facultad; después lo registra quien puso el dinero.
    if (f.excedente_gasto && !f.excedente_pagado) {
      if (f.excedente_decision === null) return { ...base, tipo: "anticipo", paso: "excedente_por_autorizar", contraparte: null };
      if (f.excedente_decision === "autorizado") {
        return { ...base, tipo: "anticipo", paso: "registrar_excedente", excedente: f.excedente_autorizado, contraparte: null };
      }
    }
    // Una pregunta sin responder sobre lo que declaró la mantiene a la vista.
    if (f.sin_responder) return { ...base, tipo: "anticipo", paso: "responder_pregunta", contraparte: null };
    return null;
  }
  if (f.responsable && f.pendiente && Number(f.pendiente) > 0) {
    return { ...base, ...plazos, tipo: "cambio_por_recibir", paso: "recibir_cambio", pendiente: f.pendiente, contraparte: f.quien_recibe };
  }
  return null;
}

async function avisosDe(db: Sql | Tx, obligaciones: string[]) {
  if (!obligaciones.length) return new Map<string, Obligacion["avisos"]>();
  const l = await db<{ obligacion: string; en: Date; nota: string; ren: Date | null; rnota: string | null }[]>`
    select a.obligacion_id as obligacion, a.en, a.nota, r.en as ren, r.nota as rnota
    from aviso_obligacion a left join revision_aviso_obligacion r on r.aviso_id = a.id
    where a.obligacion_id = any (${obligaciones}::uuid[]) order by a.en`;
  const m = new Map<string, Obligacion["avisos"]>();
  for (const x of l) m.set(x.obligacion, [...(m.get(x.obligacion) ?? []), { en: x.en, nota: x.nota, revision: x.ren ? { en: x.ren, nota: x.rnota! } : null }]);
  return m;
}

/** Preguntas sobre lo que declaró quien recibió el anticipo: su propia línea y su respuesta; nada del catálogo. */
async function preguntasDe(db: Sql | Tx, anticipos: string[]) {
  const m = new Map<string, PreguntaDesglose[]>();
  if (!anticipos.length) return m;
  const l = await db<(PreguntaDesglose & { anticipo: string })[]>`
    select q.anticipo_id as anticipo, q.id, q.pregunta, q.en,
           case when l.orden is not null then json_build_object('descripcion', l.descripcion, 'importe', l.importe::text) end as linea,
           case when r.pregunta_id is not null then json_build_object('texto', r.respuesta, 'en', r.en) end as respuesta
    from pregunta_desglose q left join linea_comprobada l on l.anticipo_id = q.anticipo_id and l.orden = q.orden
    left join respuesta_desglose r on r.pregunta_id = q.id
    where q.anticipo_id = any (${anticipos}::uuid[]) order by q.en`;
  for (const { anticipo, ...q } of l) {
    m.set(anticipo, [...(m.get(anticipo) ?? []), { ...q, respuesta: q.respuesta ? { texto: q.respuesta.texto, en: new Date(q.respuesta.en) } : null }]);
  }
  return m;
}

export async function misObligaciones(sql: Sql, usuarioId: string): Promise<Obligacion[]> {
  // Sin cuentas restringidas, todo se atiende en el detalle de cada gasto.
  const [{ hay }] = await sql<{ hay: boolean }[]>`select exists (select 1 from catalogo_cuenta where restringida) as hay`;
  if (!hay) return [];
  const l = await filas(sql, usuarioId, null);
  const avisos = await avisosDe(sql, l.map((f) => f.obligacion));
  const preguntas = await preguntasDe(sql, l.flatMap((f) => (f.anticipo ? [f.anticipo] : [])));
  return l.flatMap((f) => { const o = aObligacion(f, usuarioId, avisos.get(f.obligacion) ?? [], f.anticipo ? preguntas.get(f.anticipo) ?? [] : []); return o ? [o] : []; });
}

/**
 * Responde una pregunta sobre lo que declaró (21 dic 2026, 11:24): una vez; queda registrada y no reemplaza lo
 * declarado. Solo quien recibió el anticipo.
 */
export async function responderPregunta(
  sql: Sql, usuarioId: string, referencia: string, d: { pregunta: string; respuesta: string }, { entorno }: { entorno: Entorno },
): Promise<Resultado> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  const respuesta = d.respuesta.trim().replace(/\s+/g, " ");
  if (respuesta.length < 2 || respuesta.length > 300) return { ok: false, error: "respuesta" };
  if (!REFERENCIA.test(referencia) || !/^[0-9a-f-]{36}$/i.test(d.pregunta)) return { ok: false, error: "obligacion" };
  try {
    return await sql.begin(async (tx) => {
      const [q] = await tx<{ id: string }[]>`
        select q.id from obligacion o join anticipo_gasto a on a.id = o.anticipo_id join pregunta_desglose q on q.anticipo_id = a.id
        where o.referencia = ${referencia} and q.id = ${d.pregunta} and a.recibe = ${usuarioId}
          and not exists (select 1 from respuesta_desglose r where r.pregunta_id = q.id)`;
      if (!q) return { ok: false as const, error: "paso" as const };
      await tx`insert into respuesta_desglose (pregunta_id, respuesta, por) values (${q.id}, ${respuesta}, ${usuarioId})`;
      return { ok: true as const };
    });
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "23505") return { ok: false, error: "paso" };
    throw e;
  }
}

/** Cuántas obligaciones pendientes tiene (para Inicio). */
export async function cuantasObligaciones(sql: Sql, usuarioId: string): Promise<number> {
  return (await misObligaciones(sql, usuarioId)).length;
}

export type ErrorObligacion = ErrorGasto | "obligacion" | "paso" | "nota" | "confirmar_excedente" | "respuesta";
type Resultado = { ok: true } | { ok: false; error: ErrorObligacion };

/** Busca la obligación de esta persona (ahora), con el paso que espera; dentro de una transacción. */
async function obligacionPara(tx: Tx, usuarioId: string, referencia: string, paso: Obligacion["paso"]) {
  if (!REFERENCIA.test(referencia)) return null;
  const [f] = await filas(tx, usuarioId, referencia, true);
  if (!f) return null;
  const o = aObligacion(f, usuarioId, []);
  return o && o.paso === paso ? f : null;
}
async function gastoInterno(tx: Tx, gastoId: string) {
  const [g] = await tx<{ id: string; sucursal_id: string; sucursal_paga_id: string; compra_de: string | null }[]>`
    select id, sucursal_id, sucursal_paga_id, compra_de from gasto where id = ${gastoId} for update`;
  return g;
}

export async function confirmarRecepcionObligacion(sql: Sql, usuarioId: string, referencia: string, { entorno }: { entorno: Entorno }): Promise<Resultado> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  return sql.begin(async (tx) => {
    const f = await obligacionPara(tx, usuarioId, referencia, "confirmar_recepcion");
    if (!f) return { ok: false as const, error: "obligacion" as const };
    return nucleoConfirmarAnticipo(tx, usuarioId, f.gasto);
  });
}

export async function comprobarObligacion(
  sql: Sql, usuarioId: string, referencia: string,
  d: { gastado: string; pagadoEl: string; aQuien: string; envio: string; cubrio: string;
       /** Con varias partidas (21 dic 2026, 10:31): lo que compró, sin ver el catálogo; queda por clasificar. */
       declaradas?: LineaDeclarada[] } & DatosComprobante,
  { entorno }: { entorno: Entorno },
): Promise<{ ok: true; cambio: string; excedente: string } | { ok: false; error: ErrorObligacion }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  const i = leerImporte(d.gastado);
  if (!i.ok || Number(i.valor) <= 0) return { ok: false, error: "importe" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.pagadoEl)) return { ok: false, error: "fecha" };
  const aQuien = d.aQuien.trim().replace(/\s+/g, " ");
  if (aQuien && (aQuien.length < 2 || aQuien.length > 120)) return { ok: false, error: "a_quien" };
  const c = leerComprobante(d);
  if (!c.ok) return c;
  if (!c.v) return { ok: false, error: "comprobante" };
  if (!esIdentificadorValido(d.envio)) return { ok: false, error: "repetida" };
  try {
    return await sql.begin(async (tx) => {
      const f = await obligacionPara(tx, usuarioId, referencia, "comprobar");
      if (!f) {
        // El mismo envío repetido: ya quedó registrado (una sola solicitud de excedente, un solo pago).
        const [ya] = await tx<{ n: number }[]>`select count(*)::int as n from gasto where clave_envio = ${d.envio} and solicitado_por = ${usuarioId}`;
        return ya.n ? { ok: false as const, error: "paso" as const } : { ok: false as const, error: "obligacion" as const };
      }
      // Si pagó más que el anticipo, confirma la diferencia exacta que cubrió con dinero personal.
      const c100 = (v: string) => Math.round(Number(v) * 100);
      const excedente = (Math.max(c100(i.valor) - c100(f.importe), 0) / 100).toFixed(2);
      if (c100(excedente) > 0 && (!d.cubrio || c100(d.cubrio) !== c100(excedente))) return { ok: false as const, error: "confirmar_excedente" as const };
      const r = await nucleoComprobarAnticipo(tx, usuarioId, await gastoInterno(tx, f.gasto),
        { gastado: i.valor, pagadoEl: d.pagadoEl, aQuien, envio: d.envio, comprobante: c.v!, excedente: { clave: f.clave }, declaradas: d.declaradas });
      return r.ok ? { ok: true as const, cambio: r.cambio, excedente } : r;
    });
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "23505") return { ok: false, error: "paso" };
    throw e;
  }
}

export async function recibirCambioObligacion(
  sql: Sql, usuarioId: string, referencia: string, d: { importe: string; envio: string }, { entorno }: { entorno: Entorno },
): Promise<{ ok: true; pendiente: string } | { ok: false; error: ErrorObligacion }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  const i = leerImporte(d.importe);
  if (!i.ok || Number(i.valor) <= 0) return { ok: false, error: "importe" };
  if (!esIdentificadorValido(d.envio)) return { ok: false, error: "repetida" };
  return sql.begin(async (tx) => {
    // El mismo envío repetido: ya quedó registrado (una sola entrada).
    const [ya] = await tx<{ n: number }[]>`select count(*)::int as n from anticipo_cambio where clave_envio = ${d.envio}`;
    if (ya.n) {
      const [g] = await tx<{ gasto: string; sucursal_paga_id: string }[]>`
        select a.gasto_id as gasto, g.sucursal_paga_id from anticipo_cambio c join anticipo_gasto a on a.id = c.anticipo_id join gasto g on g.id = a.gasto_id
        where c.clave_envio = ${d.envio}`;
      return nucleoRecibirCambio(tx, usuarioId, { id: g.gasto, sucursal_paga_id: g.sucursal_paga_id }, i.valor, d.envio);
    }
    const f = await obligacionPara(tx, usuarioId, referencia, "recibir_cambio");
    if (!f) return { ok: false as const, error: "obligacion" as const };
    return nucleoRecibirCambio(tx, usuarioId, { id: f.gasto, sucursal_paga_id: f.sucursal_paga_id }, i.valor, d.envio);
  });
}

/**
 * Registra el pago del excedente autorizado con dinero personal de quien recibió el anticipo: sin elegir persona, origen,
 * importe ni fecha (los fija la comprobación y la autorización). No autoriza el reembolso: se decide aparte.
 */
export async function registrarExcedenteObligacion(sql: Sql, usuarioId: string, referencia: string, { entorno }: { entorno: Entorno }): Promise<Resultado> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  return sql.begin(async (tx) => {
    const f = await obligacionPara(tx, usuarioId, referencia, "registrar_excedente");
    if (!f) {
      // Ya registrado por ella misma (envío repetido): no se duplica.
      const [ya] = await tx<{ n: number }[]>`
        select count(*)::int as n from obligacion o join anticipo_comprobado k on k.anticipo_id = o.anticipo_id
        join pago_gasto p on p.gasto_id = k.excedente_gasto_id where o.referencia = ${referencia} and p.registrado_por = ${usuarioId}`;
      return ya.n ? { ok: true as const } : { ok: false as const, error: "obligacion" as const };
    }
    const [x] = await tx<{ id: string; version: number; importe: string; pagado_el: string; puede: boolean }[]>`
      select e.id, v.version, d.importe::text as importe, to_char(p.pagado_el, 'YYYY-MM-DD') as pagado_el,
             tiene_permiso(${usuarioId}, 'gasto.pagar', e.sucursal_paga_id) as puede
      from anticipo_comprobado k join pago_gasto p on p.id = k.pago_id join gasto e on e.id = k.excedente_gasto_id
      join lateral (select version from gasto_version where gasto_id = e.id order by version desc limit 1) v on true
      join decision_gasto d on d.gasto_id = e.id and d.version = v.version and d.decision = 'autorizado'
      where k.anticipo_id = ${f.anticipo} for update of e`;
    if (!x) return { ok: false as const, error: "no_autorizado" as const };
    if (!x.puede) return { ok: false as const, error: "sin_permiso" as const };
    // Su desglose viene de la comprobación (por clasificar, clasificado o sus partidas reales): no se captura aquí.
    const desglose = await desgloseDelExcedente(tx, x.id, x.version);
    const [p] = await tx<{ id: string }[]>`insert into pago_gasto (gasto_id, version, origen, importe, pagado_el, pagado_por, registrado_por, desglose)
             values (${x.id}, ${x.version}, 'dinero_personal', ${x.importe}, ${x.pagado_el}, ${usuarioId}, ${usuarioId}, ${desglose.modo}) returning id`;
    await guardarDesglose(tx, p.id, desglose);
    return { ok: true as const };
  });
}

export async function confirmarReembolsoObligacion(sql: Sql, usuarioId: string, referencia: string, { entorno }: { entorno: Entorno }): Promise<Resultado> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  return sql.begin(async (tx) => {
    const f = await obligacionPara(tx, usuarioId, referencia, "confirmar_reembolso");
    if (!f) return { ok: false as const, error: "obligacion" as const };
    const [p] = await tx<{ id: string; origen: OrigenPago; pagado_por: string }[]>`
      select p.id, p.origen, p.pagado_por from pago_gasto p where p.gasto_id = ${f.gasto} for update`;
    return nucleoConfirmarReembolso(tx, usuarioId, p ?? null);
  });
}

/** «Hay un error en esta obligación»: solo una nota para Dirección; no cambia importes ni plazos. */
export async function avisarErrorObligacion(sql: Sql, usuarioId: string, referencia: string, nota: string, { entorno }: { entorno: Entorno }): Promise<Resultado> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  const n = nota.trim().replace(/\s+/g, " ");
  if (n.length < 5 || n.length > 300) return { ok: false, error: "nota" };
  if (!REFERENCIA.test(referencia)) return { ok: false, error: "obligacion" };
  return sql.begin(async (tx) => {
    const [f] = await filas(tx, usuarioId, referencia);
    if (!f || !aObligacion(f, usuarioId, [])) return { ok: false as const, error: "obligacion" as const };
    await tx`insert into aviso_obligacion (obligacion_id, nota, por) values (${f.obligacion}, ${n}, ${usuarioId})`;
    return { ok: true as const };
  });
}

/**
 * Para el detalle del gasto (quien sí lo consulta): referencias de sus obligaciones, sus avisos y si puede revisarlos
 * (Dirección de la sucursal que paga).
 */
export type ObligacionesDelGasto = {
  referencias: { referencia: string; tipo: "anticipo" | "reembolso" }[];
  avisos: { id: string; referencia: string; nota: string; por: string; en: Date; revision: { nota: string; por: string; en: Date } | null }[];
  puedeRevisar: boolean;
};
export async function obligacionesDelGasto(db: Sql | Tx, usuarioId: string, gastoId: string): Promise<ObligacionesDelGasto> {
  const referencias = await db<{ referencia: string; tipo: "anticipo" | "reembolso"; id: string }[]>`
    select o.id, o.referencia, case when o.anticipo_id is not null then 'anticipo' else 'reembolso' end as tipo
    from obligacion o where gasto_de_obligacion(o.id) = ${gastoId} and egreso_visible(${usuarioId}, ${gastoId}) order by o.referencia`;
  if (!referencias.length) return { referencias: [], avisos: [], puedeRevisar: false };
  const avisos = await db<{ id: string; referencia: string; nota: string; por: string; en: Date; rnota: string | null; rpor: string | null; ren: Date | null }[]>`
    select a.id, o.referencia, a.nota, u.nombre as por, a.en, r.nota as rnota, ur.nombre as rpor, r.en as ren
    from aviso_obligacion a join obligacion o on o.id = a.obligacion_id join usuario u on u.id = a.por
    left join revision_aviso_obligacion r on r.aviso_id = a.id left join usuario ur on ur.id = r.por
    where a.obligacion_id = any (${referencias.map((x) => x.id)}::uuid[]) order by a.en`;
  const [{ dir }] = await db<{ dir: boolean }[]>`
    select exists (select 1 from gasto g, perfiles_en_sucursal(${usuarioId}, g.sucursal_paga_id) r where g.id = ${gastoId} and r = 'direccion') as dir`;
  return {
    referencias: referencias.map(({ referencia, tipo }) => ({ referencia, tipo })),
    avisos: avisos.map((a) => ({ id: a.id, referencia: a.referencia, nota: a.nota, por: a.por, en: a.en,
                                 revision: a.ren ? { nota: a.rnota!, por: a.rpor!, en: a.ren } : null })),
    puedeRevisar: dir,
  };
}

/** Dirección con acceso revisa el aviso, con nota. Cualquier ajuste se hace por los pasos normales y queda registrado. */
export async function revisarAvisoObligacion(sql: Sql, usuarioId: string, avisoId: string, nota: string, { entorno }: { entorno: Entorno }): Promise<Resultado> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  const n = nota.trim().replace(/\s+/g, " ");
  if (n.length < 5 || n.length > 300) return { ok: false, error: "nota" };
  if (!esIdentificadorValido(avisoId)) return { ok: false, error: "no_encontrada" };
  return sql.begin(async (tx) => {
    const [a] = await tx<{ gasto: string; revisado: boolean }[]>`
      select gasto_de_obligacion(a.obligacion_id) as gasto, exists (select 1 from revision_aviso_obligacion r where r.aviso_id = a.id) as revisado
      from aviso_obligacion a where a.id = ${avisoId} for update`;
    if (!a) return { ok: false as const, error: "no_encontrada" as const };
    const o = await obligacionesDelGasto(tx, usuarioId, a.gasto);
    if (!o.referencias.length) return { ok: false as const, error: "no_encontrada" as const };
    if (!o.puedeRevisar) return { ok: false as const, error: "no_direccion" as const };
    if (a.revisado) return { ok: true as const };
    await tx`insert into revision_aviso_obligacion (aviso_id, nota, por) values (${avisoId}, ${n}, ${usuarioId})`;
    return { ok: true as const };
  });
}

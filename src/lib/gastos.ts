import type postgres from "postgres";
import { leerImporte } from "@/lib/datos-turno";
import type { Entorno } from "@/lib/entorno";
import { esIdentificadorValido } from "@/lib/permisos";
import {
  NOMBRE_ORIGEN, REVISION_CON_MOTIVO, RESULTADOS_REVISION, type AsuntoRevision, type ResultadoRevision, type AutorizacionPrevia, type Comprobacion, type EstadoGasto, type EstadoReembolso, type Impedimento, type LugarAnticipo, type OrigenPago, type OrigenReembolso,
} from "@/lib/datos-gasto";

export { NOMBRE_AUTORIZACION_PREVIA, NOMBRE_COMPROBACION, NOMBRE_ESTADO_GASTO, NOMBRE_ORIGEN, NOMBRE_REEMBOLSO, NOMBRE_RESULTADO_REVISION, TEXTO_IMPEDIMENTO } from "@/lib/datos-gasto";
export type { AsuntoRevision, ResultadoRevision, AutorizacionPrevia, Comprobacion, EstadoGasto, EstadoReembolso, Impedimento, LugarAnticipo, OrigenPago, OrigenReembolso } from "@/lib/datos-gasto";

/**
 * Solicitudes de gasto (bloque 6, PR 3; acordado el 27 nov 2026; solo datos ficticios).
 *
 * - Solicitan, dentro de sus sucursales, quienes tienen gasto.solicitar en la sucursal beneficiada y en la que paga
 *   (Recepción, Encargado, Administración, Gestión administrativa y Dirección, por su perfil).
 * - Consultan todos los gastos de una sucursal quienes tienen gasto.consultar ahí (beneficiada o que paga); quien solo
 *   solicita (Recepción) ve lo que ella pidió.
 * - Clave fija por sucursal beneficiada (TEN-G1), sucursal beneficiada y que paga por separado, «parte de una compra
 *   ya solicitada», y correcciones como versiones nuevas con motivo. Nada se edita ni se borra.
 * - Solicitar no mueve dinero ni autoriza nada.
 *
 * Autorizar o rechazar (PR 4; la base lo respalda en impedimento_decision_gasto y decision_gasto):
 * - Decide quien tiene la facultad de gasto vigente en la sucursal beneficiada y en la que paga, dentro de su límite por
 *   gasto (comparado con el total de la compra) y de su acumulado diario. Lo que pasa de ahí lo decide quien sí tenga
 *   facultad suficiente; si nadie la tiene, queda por autorizar.
 * - Quien solicitó no decide lo suyo, salvo Dirección; lo que solicita Dirección solo lo decide Dirección.
 * - La primera persona que decide lo resuelve. Una decisión por versión: si se corrige, se decide de nuevo.
 * - Rechazar exige motivo. Avisar no es autorizar: quien consulta ve todo, aunque no le toque decidir.
 */
type Sql = postgres.Sql;
type Tx = postgres.TransactionSql;

export type ErrorGasto =
  | "sin_permiso" | "no_encontrada" | "concepto" | "categoria" | "importe" | "proveedor" | "nota" | "sucursal_paga"
  | "compra" | "motivo" | "version" | "sin_cambio" | "repetida" | "bloqueado_produccion"
  | "decision" | "ya_decidido" | "propio" | "de_direccion" | "sin_facultad" | "limite" | "diario"
  | "compra_dividida" | "no_resuelve_compra" | "sin_alerta" | "sin_plazo_anticipo" | "anticipo_vencido" | "plazo" | "no_amplia"
  | "no_autorizado" | "ya_pagado" | "origen" | "excede" | "fecha" | "cuenta" | "referencia" | "a_quien" | "autorizo"
  | "sin_turno" | "no_responsable" | "entrega_en_curso" | "comprobante" | "folio" | "no_excede"
  | "con_anticipo" | "lugar" | "recibe" | "no_recibe" | "anticipo_estado" | "cambio" | "devuelve" | "excedente_anticipo"
  | "sin_reembolso" | "reembolso_decidido" | "no_direccion" | "reembolso_no_autorizado" | "ya_reembolsado" | "propio_reembolso"
  | "motivo_sin_comprobante" | "no_rechazado" | "nota"
  | "pagado_por" | "turno" | "turno_abierto" | "motivo_ya_pagado" | "hora"
  | "revision" | "revision_no_aplica" | "motivo_revision"
  | "relacion" | "relacion_no_aplica" | "ya_relacionado"
  | "restringido_pendiente" | "periodo" | "periodo_requerido"
  | "desglose" | "desglose_falta" | "desglose_suma" | "desglose_confirmar" | "desglose_restringida" | "desglose_mezcla" | "desglose_aparte"
  | "excedente_varias_partidas" | "revision_cambio"
  | "desglose_excedente" | "desglose_por_clasificar" | "declarado" | "clasificacion" | "ya_clasificado" | "motivo_aclaracion" | "pregunta" | "pregunta_restringida" | "partidas" | "varias_bloqueadas" | "confirmar_acceso";





export type CamposGasto = {
  concepto: string; categoria: string; importe: string; proveedor: string; nota: string;
  /**
   * Varias partidas (PR 6): una subcuenta e importe por línea, con su periodo si lo requiere. Con dos o más, la subcuenta
   * de la solicitud es la de la primera y el importe es la suma (los límites revisan la compra completa).
   */
  partidas?: { categoria: string; importe: string; periodoDesde?: string; periodoHasta?: string }[];
  /** Periodo que cubre (17 dic 2026): fecha inicial y final, o ambas vacías. Obligatorio si la subcuenta lo requiere. */
  periodoDesde?: string; periodoHasta?: string;
};
export type Periodo = { desde: string; hasta: string };
export type Categoria = { clave: string; nombre: string; dePrueba: boolean; requierePeriodo?: boolean };
export type SucursalOpcion = { id: string; codigo: string; nombre: string };

export type GastoResumen = {
  id: string; clave: string; concepto: string; categoria: string; importe: string; version: number;
  beneficiada: string; paga: string; pagaOtra: boolean; compraDe: string | null;
  solicitadoPor: string; solicitadoEn: Date; propia: boolean;
  estado: EstadoGasto; decididoPor: string | null; decididoEn: Date | null; motivoDecision: string | null;
  /** null: esta persona puede decidirlo ahora. */
  impedimento: Impedimento | null;
  /** Pago registrado (null si no se ha pagado) y su comprobación. */
  origenPago: OrigenPago | null; importePagado: string | null; comprobacion: Comprobacion | null;
  /** Solo si se pagó con dinero personal. */
  reembolso: EstadoReembolso | null;
  /**
   * Si el pago tuvo autorización previa, comparando fecha y hora del pago con las de la autorización (null sin pago).
   * «no_comprobada»: solo se conoce el día del pago y fue el mismo de la autorización. «pendiente»: pagado, sin
   * autorización todavía (el excedente de un anticipo por autorizar).
   */
  autorizacionPrevia: AutorizacionPrevia | null;
  /**
   * Marca «Nuevo para ti» (1 dic 2026): «nuevo» si esta persona nunca lo ha abierto y otra persona registró algo;
   * «actualizado» si otra persona registró algo después de la última vez que lo abrió. Solo Dirección, Gestión
   * administrativa y Encargados, en su alcance (marca_gasto, 0060). null: sin marca.
   */
  marca: MarcaGasto | null;
  /** Último paso de otra persona («Autorizó · Encargado Tenango»), para explicar la marca. */
  ultimoPasoAjeno: string | null;
  /** Última revisión de Dirección de cada asunto (1 dic 2026); null si no se ha revisado. */
  revisionAutorizacion: ResultadoRevision | null;
  revisionComprobante: ResultadoRevision | null;
};
export type MarcaGasto = "nuevo" | "actualizado";

const CODIGO = /^[A-Z0-9]{2,5}$/;
const CLAVE = /^[A-Z0-9]{2,5}-G\d{1,7}$/;
const texto = (v: string) => v.trim().replace(/\s+/g, " ");

/** Valida los campos de una versión; devuelve el error o los valores limpios. */
type PartidaValidada = { categoria: string; importe: string; periodo: Periodo | null };
type Validado = { concepto: string; categoria: string; importe: string; proveedor: string | null; nota: string | null; periodo: Periodo | null;
                  partidas: PartidaValidada[] | null };
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const fechaValida = (f: string) => FECHA.test(f) && !Number.isNaN(Date.parse(`${f}T00:00:00Z`)) && new Date(`${f}T00:00:00Z`).toISOString().startsWith(f);
async function validar(db: Sql | Tx, c: CamposGasto): Promise<{ ok: false; error: ErrorGasto } | { ok: true; v: Validado }> {
  const dadas = (c.partidas ?? []).filter((p) => texto(p.categoria) || texto(p.importe));
  if (dadas.length > 1) {
    // Varias partidas: cada una disponible, con importe y su periodo si lo requiere; sin repetir subcuenta y periodo.
    if (dadas.length > 20) return { ok: false, error: "partidas" };
    const partidas: PartidaValidada[] = [];
    for (const p of dadas) {
      const r = await validar(db, { ...c, partidas: undefined, categoria: texto(p.categoria), importe: p.importe, periodoDesde: p.periodoDesde, periodoHasta: p.periodoHasta });
      if (!r.ok) return r.error === "importe" || r.error === "categoria" ? { ok: false, error: "partidas" } : r;
      if (partidas.some((x) => x.categoria === r.v.categoria && x.periodo?.desde === r.v.periodo?.desde && x.periodo?.hasta === r.v.periodo?.hasta)) return { ok: false, error: "partidas" };
      partidas.push({ categoria: r.v.categoria, importe: r.v.importe, periodo: r.v.periodo });
    }
    const total = (partidas.reduce((n, p) => n + Math.round(Number(p.importe) * 100), 0) / 100).toFixed(2);
    const base = await validar(db, { ...c, partidas: undefined, categoria: partidas[0].categoria, importe: total,
                                     periodoDesde: partidas[0].periodo?.desde, periodoHasta: partidas[0].periodo?.hasta });
    if (!base.ok) return base;
    return { ok: true, v: { ...base.v, partidas } };
  }
  const concepto = texto(c.concepto);
  if (concepto.length < 3 || concepto.length > 120) return { ok: false, error: "concepto" };
  const [cat] = await db`select 1 where subcuenta_seleccionable(${c.categoria})`;
  if (!cat) return { ok: false, error: "categoria" };
  const i = leerImporte(c.importe);
  if (!i.ok || Number(i.valor) <= 0) return { ok: false, error: "importe" };
  const proveedor = texto(c.proveedor);
  if (proveedor && (proveedor.length < 2 || proveedor.length > 120)) return { ok: false, error: "proveedor" };
  const nota = c.nota.trim();
  if (nota.length > 300) return { ok: false, error: "nota" };
  // Periodo: las dos fechas o ninguna; la inicial igual o anterior a la final; puede ser futuro.
  const desde = (c.periodoDesde ?? "").trim(), hasta = (c.periodoHasta ?? "").trim();
  let periodo: Periodo | null = null;
  if (desde || hasta) {
    if (!fechaValida(desde) || !fechaValida(hasta) || desde > hasta) return { ok: false, error: "periodo" };
    periodo = { desde, hasta };
  }
  const [req] = await db<{ requiere: boolean }[]>`select requiere_periodo as requiere from categoria_gasto where clave = ${c.categoria}`;
  if (req?.requiere && !periodo) return { ok: false, error: "periodo_requerido" };
  return { ok: true, v: { concepto, categoria: c.categoria, importe: i.valor, proveedor: proveedor || null, nota: nota || null, periodo, partidas: null } };
}

/**
 * La partida de una versión, con su periodo (17 dic 2026). Sin periodo, la base la crea sola al confirmar (una partida
 * por el importe); por ahora hay una sola partida por versión.
 */
/**
 * Desglose real de un pago (21 dic 2026). Cada línea corresponde a una partida solicitada (`partida`, su orden) o es una
 * subcuenta que no estaba en lo solicitado («Cambio en lo comprado · por revisar»). Suma exactamente lo pagado.
 */
export type LineaDesglose = {
  partida: number | null; categoria?: string; importe: string; periodoDesde?: string; periodoHasta?: string;
  /** Parte de la línea que corresponde al excedente (21 dic 2026, 10:31): solo cuando la compra costó más. */
  excedente?: string;
};
export type DatosDesglose = { lineas: LineaDesglose[]; confirmo: boolean };
export type ModoDesglose = "unica_partida" | "propuesto_confirmado" | "capturado";
type LineaLista = { partida: number | null; categoria: string | null; importe: string; periodo: Periodo | null; excedente: string };
type DesgloseListo = { modo: ModoDesglose | "igual_al_registrado" | "por_clasificar" | "clasificado"; lineas: LineaLista[] };
/** Lo que se declara sin acceso desde «Mis obligaciones» (21 dic 2026, 10:31): qué compró, cuánto y cuánto puso de su bolsillo. */
export type LineaDeclarada = { descripcion: string; importe: string; excedente: string };

/** Partidas solicitadas de una versión, en orden (lo que se propone al pagar el mismo importe). */
export async function partidasDe(db: Sql | Tx, gastoId: string, version: number) {
  return db<{ orden: number; categoria: string; importe: string; codigo: string; ruta: string; desde: string | null; hasta: string | null }[]>`
    select orden, categoria, importe::text as importe, codigo, ruta,
           to_char(periodo_desde, 'YYYY-MM-DD') as desde, to_char(periodo_hasta, 'YYYY-MM-DD') as hasta
    from gasto_partida where gasto_id = ${gastoId} and version = ${version} order by orden`;
}

/**
 * Revisa el desglose antes de registrar el pago. Una sola partida: todo va a ella, sin capturar nada. Varias: mismo
 * importe que lo solicitado, se propone y quien paga lo confirma (puede ajustarlo contra el comprobante); importe
 * distinto, se captura. Nunca se reparte en forma proporcional.
 */
async function leerDesglose(db: Sql | Tx, gastoId: string, version: number, pagado: string, d: DatosDesglose | undefined,
                            excedente = "0"): Promise<{ ok: true; v: DesgloseListo } | { ok: false; error: ErrorGasto }> {
  const partidas = await partidasDe(db, gastoId, version);
  const dadas = (d?.lineas ?? []).filter((l) => texto(l.importe) !== "" || l.categoria);
  if (partidas.length <= 1) return dadas.length ? { ok: false, error: "desglose" } : { ok: true, v: { modo: "unica_partida", lineas: [] } };
  if (!dadas.length) return { ok: false, error: "desglose_falta" };
  const lineas: DesgloseListo["lineas"] = [];
  const usadas = new Set<number>();
  for (const l of dadas) {
    const i = leerImporte(l.importe);
    if (!i.ok || Number(i.valor) < 0) return { ok: false, error: "desglose" };
    const x = texto(l.excedente ?? "") ? leerImporte(l.excedente ?? "") : { ok: true as const, valor: "0.00" };
    if (!x.ok || Number(x.valor) < 0 || Number(x.valor) > Number(i.valor)) return { ok: false, error: "desglose_excedente" };
    if (Number(i.valor) === 0) continue; // Lo que no se compró se deja en cero.
    if (l.partida !== null) {
      if (!partidas.some((x) => x.orden === l.partida) || usadas.has(l.partida)) return { ok: false, error: "desglose" };
      usadas.add(l.partida);
      lineas.push({ partida: l.partida, categoria: null, importe: i.valor, periodo: null, excedente: x.valor });
    } else {
      const categoria = texto(l.categoria ?? "");
      if (!categoria || partidas.some((x) => x.categoria === categoria) || lineas.some((x) => x.categoria === categoria)) return { ok: false, error: "desglose" };
      const desde = texto(l.periodoDesde ?? ""), hasta = texto(l.periodoHasta ?? "");
      const fecha = /^\d{4}-\d{2}-\d{2}$/;
      if (!!desde !== !!hasta || (desde && (!fecha.test(desde) || !fecha.test(hasta) || desde > hasta))) return { ok: false, error: "periodo" };
      lineas.push({ partida: null, categoria, importe: i.valor, periodo: desde ? { desde, hasta } : null, excedente: x.valor });
    }
  }
  if (!lineas.length) return { ok: false, error: "desglose_falta" };
  const c = (v: string) => Math.round(Number(v) * 100);
  if (lineas.reduce((n, l) => n + c(l.importe), 0) !== c(pagado)) return { ok: false, error: "desglose_suma" };
  // La parte del excedente coincide con la diferencia exacta (sin reparto proporcional).
  if (lineas.reduce((n, l) => n + c(l.excedente), 0) !== c(excedente)) return { ok: false, error: "desglose_excedente" };
  if (c(excedente) > 0) return { ok: true, v: { modo: "capturado", lineas } };
  const solicitado = partidas.reduce((n, x) => n + c(x.importe), 0);
  if (c(pagado) === solicitado) {
    if (!d?.confirmo) return { ok: false, error: "desglose_confirmar" };
    const igual = lineas.length === partidas.length && lineas.every((l) => l.partida !== null && c(partidas.find((x) => x.orden === l.partida)!.importe) === c(l.importe));
    return { ok: true, v: { modo: igual ? "propuesto_confirmado" : "capturado", lineas } };
  }
  return { ok: true, v: { modo: "capturado", lineas } };
}

/** Guarda las líneas del desglose (la base revisa la suma, la restricción, «Va en solicitud aparte» y el periodo). */
export async function guardarDesglose(tx: Tx, pagoId: string, v: Pick<DesgloseListo, "lineas">) {
  for (const [i, l] of v.lineas.entries()) {
    await tx`insert into pago_partida (pago_id, orden, partida_orden, categoria, importe, periodo_desde, periodo_hasta, codigo, nombre, ruta)
             values (${pagoId}, ${i + 1}, ${l.partida}, ${l.categoria ?? ""}, ${l.importe}, ${l.periodo?.desde ?? null}, ${l.periodo?.hasta ?? null}, '', '', '')`;
  }
}

/** Errores de la base al confirmar un desglose, en el idioma de la pantalla. */
export function errorDeDesglose(e: unknown): ErrorGasto | null {
  if (!(e instanceof Error)) return null;
  const m = e.message;
  if (m.includes("partida restringida a un gasto")) return "desglose_restringida";
  if (m.includes("No se mezclan partidas")) return "desglose_mezcla";
  if (m.includes("va en una solicitud aparte")) return "desglose_aparte";
  if (m.includes("requiere el periodo")) return "periodo_requerido";
  if (m.includes("no está disponible")) return "categoria";
  if (m.includes("desglose real debe sumar")) return "desglose_suma";
  if (m.includes("Falta el desglose real")) return "desglose_falta";
  if (m.includes("Falta clasificar")) return "desglose_por_clasificar";
  if (m.includes("Clasificar el desglose requiere")) return "sin_permiso";
  if (m.includes("Varias partidas en una solicitud todavía no están disponibles")) return "varias_bloqueadas";
  return null;
}

/**
 * Desglose del pago de un excedente de anticipo (21 dic 2026, 10:31). Si la compra se comprobó con desglose: lo
 * declarado sin acceso va «por clasificar» hasta que se clasifique (luego, lo clasificado); con acceso, el excedente ya
 * tiene sus partidas reales y el pago es igual a ellas. Si no, como cualquier pago de una sola partida.
 */
export async function desgloseDelExcedente(tx: Tx, gastoId: string, version: number): Promise<DesgloseListo> {
  const lineas = await tx<{ categoria: string | null; declarada: boolean; excedente: string; desde: string | null; hasta: string | null }[]>`
    -- Con la clasificación vigente de cada parte del excedente (también si se reclasificó antes de pagarlo; 22 dic 2026, 11:42).
    select e.categoria, l.descripcion is not null or e.reclasificada as declarada, l.excedente::text as excedente,
           to_char(e.periodo_desde, 'YYYY-MM-DD') as desde, to_char(e.periodo_hasta, 'YYYY-MM-DD') as hasta
    from anticipo_comprobado k join linea_comprobada l on l.anticipo_id = k.anticipo_id
    cross join lateral excedente_al(l.anticipo_id, l.orden, 'infinity') e
    where k.excedente_gasto_id = ${gastoId} and l.excedente > 0 order by l.orden`;
  if (!lineas.length) return { modo: "unica_partida", lineas: [] };
  if (lineas.some((l) => !l.categoria)) return { modo: "por_clasificar", lineas: [] };
  if (lineas.some((l) => l.declarada)) {
    return { modo: "clasificado", lineas: lineas.map((l) => ({ partida: null, categoria: l.categoria, importe: l.excedente, periodo: l.desde && l.hasta ? { desde: l.desde, hasta: l.hasta } : null, excedente: "0" })) };
  }
  const partidas = await partidasDe(tx, gastoId, version);
  if (partidas.length < 2) return { modo: "unica_partida", lineas: [] };
  return { modo: "igual_al_registrado", lineas: partidas.map((x) => ({ partida: x.orden, categoria: null, importe: x.importe, periodo: null, excedente: "0" })) };
}

/** Partidas de la parte del excedente (con acceso): por línea, con su subcuenta y periodo. */
function partidasDelExcedente(partidas: Awaited<ReturnType<typeof partidasDe>>, lineas: LineaLista[]) {
  return lineas.filter((l) => Number(l.excedente) > 0).map((l) => {
    const p = l.partida !== null ? partidas.find((x) => x.orden === l.partida)! : null;
    return { categoria: p ? p.categoria : l.categoria!, importe: l.excedente,
             periodo: p ? (p.desde && p.hasta ? { desde: p.desde, hasta: p.hasta } : null) : l.periodo };
  });
}

/** Lo que va al gasto original: cada línea menos su parte de excedente. */
const sinExcedente = (lineas: LineaLista[]) => lineas
  .map((l) => ({ ...l, importe: ((Math.round(Number(l.importe) * 100) - Math.round(Number(l.excedente) * 100)) / 100).toFixed(2), excedente: "0" }))
  .filter((l) => Number(l.importe) > 0);

/**
 * Subcuentas que se pueden capturar en el desglose real como «Cambio en lo comprado»: disponibles y del mismo tipo que el
 * gasto (restringidas, con acceso en ambas sucursales, solo si el gasto ya lo era; nunca se mezclan).
 */
export async function categoriasPara(db: Sql | Tx, usuarioId: string, gastoId: string, sucursalId: string, pagaId: string): Promise<Categoria[]> {
  // Con código y cuenta: puede haber subcuentas del mismo nombre en cuentas distintas.
  return db<Categoria[]>`
    select c.clave, c.codigo || ' · ' || cu.nombre || ' › ' || c.nombre as nombre, c.de_prueba as "dePrueba", c.requiere_periodo as "requierePeriodo"
    from categoria_gasto c join catalogo_cuenta cu on cu.id = c.cuenta_id
    where subcuenta_seleccionable(c.clave) and cu.restringida = gasto_restringido(${gastoId})
      and (not cu.restringida or (acceso_restringido_en(${usuarioId}, cu.id, ${sucursalId}) and acceso_restringido_en(${usuarioId}, cu.id, ${pagaId})))
    order by c.codigo`;
}

/** Partidas de una versión: varias, cada una con su periodo; una, solo si tiene periodo (si no, la crea la base). */
async function guardarPartidas(tx: Tx, gastoId: string, version: number, v: Validado) {
  if (!v.partidas) return partidaConPeriodo(tx, gastoId, version, v);
  for (const [n, p] of v.partidas.entries()) {
    await tx`insert into gasto_partida (gasto_id, version, orden, categoria, importe, periodo_desde, periodo_hasta, codigo, nombre, ruta)
             values (${gastoId}, ${version}, ${n + 1}, ${p.categoria}, ${p.importe}, ${p.periodo?.desde ?? null}, ${p.periodo?.hasta ?? null}, '', '', '')`;
  }
}

async function partidaConPeriodo(tx: Tx, gastoId: string, version: number, v: { categoria: string; importe: string; periodo: Periodo | null }) {
  if (!v.periodo) return;
  await tx`insert into gasto_partida (gasto_id, version, orden, categoria, importe, periodo_desde, periodo_hasta, codigo, nombre, ruta)
           values (${gastoId}, ${version}, 1, ${v.categoria}, ${v.importe}, ${v.periodo.desde}, ${v.periodo.hasta}, '', '', '')`;
}

const RESUMEN = (db: Sql | Tx, usuarioId: string) => db`
  select g.id, g.clave, v.concepto, nombre_subcuenta_al(v.categoria, v.en) as categoria, v.importe::text as importe, v.version,
         b.nombre as beneficiada, p.nombre as paga, g.sucursal_paga_id <> g.sucursal_id as "pagaOtra",
         o.clave as "compraDe", u.nombre as "solicitadoPor", g.solicitado_en as "solicitadoEn",
         g.solicitado_por = ${usuarioId} as propia,
         case when yp.gasto_id is not null then 'sin_autorizacion_previa' else coalesce(d.decision, 'por_autorizar') end as estado,
         -- Autorización previa por fecha y hora (PR 8; la regla está en autorizacion_previa_al, 0058).
         autorizacion_previa_al(g.id, now()) as "autorizacionPrevia", du.nombre as "decididoPor", d.en as "decididoEn", d.motivo as "motivoDecision",
         impedimento_decision_gasto(${usuarioId}, g.id) as impedimento,
         pg.origen as "origenPago", pg.importe::text as "importePagado",
         case when pg.id is null then null
              when exists (select 1 from comprobante_gasto c where c.gasto_id = g.id) then 'comprobado'
              when exists (select 1 from sin_comprobante_gasto c where c.gasto_id = g.id) then 'sin_comprobante'
              else 'por_comprobar' end as comprobacion,
         case when pg.origen is distinct from 'dinero_personal' then null
              when dr.pago_id is null then 'por_decidir'
              when dr.decision = 'rechazado' and exists (select 1 from reenvio_reembolso rv where rv.pago_id = pg.id and rv.ronda = dr.ronda + 1)
                then 'presentado_de_nuevo'
              when dr.decision = 'rechazado' then 'rechazado'
              when rg.id is null then 'por_pagar'
              when not exists (select 1 from reembolso_recibido rr where rr.reembolso_id = rg.id) then 'pagado'
              else 'recibido' end as reembolso,
         marca_gasto(${usuarioId}, g.id) as marca,
         revision_al(g.id, 'autorizacion', now()) as "revisionAutorizacion",
         revision_al(g.id, 'comprobante', now()) as "revisionComprobante",
         (select case when w.en is not null and (x.en is null or w.en > x.en) then 'Venció el plazo del anticipo · La plataforma'
                      else x.que || ' · ' || x.por end
          from (select 1) uno left join lateral (select * from ultimo_paso_ajeno(g.id, ${usuarioId})) x on true
          left join lateral (select max(z.en) as en from anticipo_gasto a cross join lateral vencimientos_anticipo(a.id) z where a.gasto_id = g.id) w on true
          where x.en is not null or w.en is not null) as "ultimoPasoAjeno"
  from gasto g
  left join gasto_ya_pagado yp on yp.gasto_id = g.id
  left join pago_gasto pg on pg.gasto_id = g.id
  left join lateral (select * from decision_reembolso x where x.pago_id = pg.id order by x.ronda desc limit 1) dr on true
  left join reembolso_gasto rg on rg.pago_id = pg.id
  join lateral (select * from gasto_version x where x.gasto_id = g.id order by x.version desc limit 1) v on true
  left join decision_gasto d on d.gasto_id = g.id and d.version = v.version
  left join usuario du on du.id = d.por
  join categoria_gasto c on c.clave = v.categoria
  join sucursal b on b.id = g.sucursal_id
  join sucursal p on p.id = g.sucursal_paga_id
  join usuario u on u.id = g.solicitado_por
  left join gasto o on o.id = g.compra_de`;

/**
 * Quien paga (gasto.pagar en la sucursal que paga) ve los gastos autorizados por pagar ahí y los que él mismo pagó, aunque
 * no consulte todos los gastos (Recepción).
 */
const VE_PARA_PAGAR = (db: Sql | Tx, usuarioId: string) => db`(
  (tiene_permiso(${usuarioId}, 'gasto.pagar', g.sucursal_paga_id)
   and exists (select 1 from decision_gasto dd where dd.gasto_id = g.id and dd.decision = 'autorizado'
               and dd.version = (select max(x.version) from gasto_version x where x.gasto_id = g.id))
   and not exists (select 1 from pago_gasto pp where pp.gasto_id = g.id))
  or exists (select 1 from pago_gasto pp where pp.gasto_id = g.id and ${usuarioId} in (pp.registrado_por, pp.pagado_por))
  or exists (select 1 from anticipo_gasto aa where aa.gasto_id = g.id and ${usuarioId} in (aa.recibe, aa.entregado_por))
  or exists (select 1 from pago_gasto pp join reembolso_gasto rr on rr.pago_id = pp.id where pp.gasto_id = g.id and rr.pagado_por = ${usuarioId})
  or (tiene_permiso(${usuarioId}, 'gasto.pagar', g.sucursal_paga_id)
      and exists (select 1 from pago_gasto pp join decision_reembolso dd on dd.pago_id = pp.id
                  where pp.gasto_id = g.id and dd.decision = 'autorizado' and not exists (select 1 from reembolso_gasto rr where rr.pago_id = pp.id)))
  or (tiene_permiso(${usuarioId}, 'gasto.pagar', g.sucursal_paga_id)
      and exists (select 1 from anticipo_gasto aa join anticipo_comprobado kk on kk.anticipo_id = aa.id
                  where aa.gasto_id = g.id and kk.cambio > (select coalesce(sum(cc.importe), 0) from anticipo_cambio cc where cc.anticipo_id = aa.id))))`;

/** Puede ver todos los gastos ligados a esa sucursal (beneficiada o que paga). */
const puedeConsultar = (db: Sql | Tx, usuarioId: string, sucursalId: string) =>
  db<{ ok: boolean }[]>`select tiene_permiso(${usuarioId}, 'gasto.consultar', ${sucursalId}) as ok`.then(([r]) => r.ok);

export async function sucursalDe(db: Sql | Tx, usuarioId: string, codigo: string) {
  if (!CODIGO.test(codigo)) return null;
  const [s] = await db<{ id: string; codigo: string; nombre: string; solicitar: boolean; consultar: boolean }[]>`
    select s.id, s.codigo, s.nombre, tiene_permiso(${usuarioId}, 'gasto.solicitar', s.id) as solicitar,
           tiene_permiso(${usuarioId}, 'gasto.consultar', s.id) as consultar
    from sucursal s where s.codigo = ${codigo} and tiene_permiso(${usuarioId}, 'sucursal.consultar', s.id)`;
  return s && (s.solicitar || s.consultar) ? s : null;
}

/**
 * Atajos del inicio (aprobados el 4 dic 2026): sucursales donde la persona puede solicitar un gasto o registrar uno ya
 * pagado, con las mismas condiciones que la pantalla de gastos de cada sucursal. No cambia permisos ni reglas. Las sucursales inactivas se
 * incluyen (acordado el 4 dic 2026: en ellas se solicitan y registran gastos con los mismos permisos y reglas), con la
 * etiqueta «Inactiva».
 */
export type SucursalAtajo = SucursalOpcion & { inactiva: boolean };
export async function atajosGasto(sql: Sql, usuarioId: string): Promise<{ solicitar: SucursalAtajo[]; yaPagado: SucursalAtajo[] }> {
  const filas = await sql<(SucursalAtajo & { solicitar: boolean; yaPagado: boolean })[]>`
    select id, codigo, nombre, inactiva, solicitar, ya_pagado as "yaPagado" from (
      select s.id, s.codigo, s.nombre, s.estado_operativo = 'inactiva' as inactiva,
             tiene_permiso(${usuarioId}, 'gasto.solicitar', s.id) as solicitar,
             tiene_permiso(${usuarioId}, 'gasto.consultar', s.id) as consultar,
             tiene_permiso(${usuarioId}, 'gasto.registrar_pagado', s.id) as ya_pagado
      from sucursal s where tiene_permiso(${usuarioId}, 'sucursal.consultar', s.id)) x
    where solicitar or (ya_pagado and consultar)
    order by nombre limit 300`;
  const de = (f: (x: (typeof filas)[number]) => boolean) => filas.filter(f).map(({ id, codigo, nombre, inactiva }) => ({ id, codigo, nombre, inactiva }));
  return { solicitar: de((x) => x.solicitar), yaPagado: de((x) => x.yaPagado) };
}

export type AtajoGasto = "solicitud" | "ya-pagado";
/** Con una sucursal, directo a su formulario abierto; con varias, primero se elige la sucursal. */
export function rutaAtajoGasto(tipo: AtajoGasto, sucursales: SucursalOpcion[]): string {
  if (sucursales.length === 1) return rutaFormularioGasto(tipo, sucursales[0].codigo);
  return `/gastos/nuevo?tipo=${tipo}`;
}
export function rutaFormularioGasto(tipo: AtajoGasto, codigo: string): string {
  return `/sucursales/${codigo}/gastos?abrir=${tipo}#${tipo === "solicitud" ? "solicitar-gasto" : "ya-pagado"}`;
}

export type PantallaGastos = {
  sucursal: { id: string; codigo: string; nombre: string };
  puedeSolicitar: boolean; consultaTodos: boolean;
  categorias: Categoria[]; sucursalesPaga: SucursalOpcion[];
  /** Solicitudes originales de esta sucursal (últimos 30 días) para ligar «parte de una compra ya solicitada». */
  compras: { id: string; clave: string; concepto: string }[];
  gastos: GastoResumen[];
  /** Registrar un gasto ya pagado (PR 8): null si esta persona no puede en esta sucursal. */
  yaPagado: OpcionesGastoPagado | null;
  /** Varias partidas en una solicitud: disponibles solo cuando la plataforma las habilita (PR 6). */
  variasPartidas: boolean;
};

/** Varias partidas habilitadas: sin el bloqueo de la base (una_partida_por_ahora). */
export async function variasPartidasDisponibles(db: Sql | Tx): Promise<boolean> {
  const [{ si }] = await db<{ si: boolean }[]>`
    select not exists (select 1 from pg_trigger where tgname = 'una_partida_por_ahora' and tgrelid = 'gasto_partida'::regclass and tgenabled <> 'D') as si`;
  return si;
}

export async function pantallaGastos(sql: Sql, usuarioId: string, codigo: string, pagaYaPagado = ""): Promise<PantallaGastos | null> {
  const s = await sucursalDe(sql, usuarioId, codigo);
  if (!s) return null;
  // Una subcuenta restringida solo se ofrece a quien tiene acceso vigente a ella en esta sucursal (8 dic 2026); la base
  // vuelve a exigirlo, también para la sucursal que paga.
  const categorias = await sql<Categoria[]>`
    select c.clave, c.nombre, c.de_prueba as "dePrueba", c.requiere_periodo as "requierePeriodo" from categoria_gasto c join catalogo_cuenta cu on cu.id = c.cuenta_id
    where subcuenta_seleccionable(c.clave) and (not cu.restringida or acceso_restringido_en(${usuarioId}, cu.id, ${s.id}))
    order by c.codigo`;
  const sucursalesPaga = s.solicitar ? await sql<SucursalOpcion[]>`
    select id, codigo, nombre from sucursal x
    where tiene_permiso(${usuarioId}, 'gasto.solicitar', x.id) and tiene_permiso(${usuarioId}, 'sucursal.consultar', x.id)
    order by x.id <> ${s.id}, nombre` : [];
  const compras = s.solicitar ? await sql<{ id: string; clave: string; concepto: string }[]>`
    select g.id, g.clave, v.concepto from gasto g
    join lateral (select concepto from gasto_version x where x.gasto_id = g.id order by x.version desc limit 1) v on true
    where g.sucursal_id = ${s.id} and g.compra_de is null and g.solicitado_en > now() - interval '30 days'
      and (${s.consultar} or g.solicitado_por = ${usuarioId}) and egreso_visible(${usuarioId}, g.id)
    order by g.numero desc limit 50` : [];
  const gastos = await sql<GastoResumen[]>`
    ${RESUMEN(sql, usuarioId)}
    where (g.sucursal_id = ${s.id} or g.sucursal_paga_id = ${s.id})
      and (tiene_permiso(${usuarioId}, 'gasto.consultar', g.sucursal_id) or tiene_permiso(${usuarioId}, 'gasto.consultar', g.sucursal_paga_id)
           or g.solicitado_por = ${usuarioId} or ${VE_PARA_PAGAR(sql, usuarioId)})
      and egreso_visible(${usuarioId}, g.id)
    order by g.solicitado_en desc, g.numero desc limit 200`;
  return {
    sucursal: { id: s.id, codigo: s.codigo, nombre: s.nombre }, puedeSolicitar: s.solicitar, consultaTodos: s.consultar,
    categorias: [...categorias], sucursalesPaga: [...sucursalesPaga], compras: [...compras], gastos: [...gastos],
    yaPagado: await opcionesGastoPagado(sql, usuarioId, s.id, pagaYaPagado), variasPartidas: await variasPartidasDisponibles(sql),
  };
}

export type VersionGasto = {
  version: number; concepto: string; categoria: string; importe: string; proveedor: string | null; nota: string | null;
  motivo: string | null; registradaPor: string; en: Date;
  /** Partida (17 dic 2026): código y ruta con que se registró, y el periodo que cubre. Por ahora, una por versión. */
  codigo: string | null; ruta: string | null; periodo: Periodo | null;
  /** Todas las partidas de la versión (con varias, cada una con su importe). Las versiones anteriores se conservan. */
  partidas: { codigo: string; ruta: string; importe: string; periodo: Periodo | null }[];
};
export type DecisionGasto = {
  version: number; decision: "autorizado" | "rechazado"; importe: string; por: string; en: Date; motivo: string | null;
  sinLimite: boolean; limite: string | null; diario: string | null;
};
export type DetalleGasto = {
  gasto: GastoResumen & { categoriaClave: string; proveedor: string | null; nota: string | null; partes: { clave: string; importe: string }[];
    /** null: la compra incluye solicitudes que no puede consultar (no se revela el total). */
    totalCompra: string | null };
  versiones: VersionGasto[];
  decisiones: DecisionGasto[];
  /** Quiénes pueden decidir la versión vigente ahora (solo si está por autorizar). */
  puedenDecidir: string[];
  puedeCorregir: boolean;
  categorias: Categoria[];
  pago: { origen: OrigenPago; importe: string; pagadoEl: string; pagadoPor: string; registradoPor: string; en: Date;
          aQuien: string | null; cuenta: string | null; referencia: string | null;
          /** Registrado después de pagarse; si fue en efectivo, el turno cerrado del que salió (sin salida en el turno actual). */
          /** Hora del pago declarada por quien registra (opcional; transferencia, tarjeta o dinero personal). `en` es el registro automático. */
          horaDeclarada: string | null;
          posterior: boolean; turnoCerrado: { abierto: Date; cerrado: Date } | null;
          /** Si salió de caja: la responsable del lugar en el movimiento (en un gasto ya pagado, la vigente al registrarlo). */
          salidaResponsable: string | null } | null;
  /** Gasto registrado ya pagado (PR 8): por qué no se pidió antes, quién y cuándo lo registró. */
  yaPagado: { motivo: string; registradoPor: string; en: Date } | null;
  comprobantes: { tipo: "ticket" | "nota" | "factura"; folio: string | null; registradoPor: string; en: Date }[];
  sinComprobante: { motivo: string; registradoPor: string; en: Date } | null;
  /** Orígenes con los que esta persona puede registrar el pago ahora (vacío si no puede). */
  puedePagar: OrigenPago[];
  /** Lo autorizado en la versión vigente (tope del pago). */
  autorizado: string | null;
  /** Es el excedente de un anticipo: ya se pagó al proveedor (solo «dinero personal», con esa fecha). */
  excedenteDeAnticipo: { clave: string; pagadoEl: string } | null;
  puedeComprobar: boolean;
  puedePedirExcedente: boolean;
  /** Anticipo para la compra (bloque 6, PR 6), si se entregó. */
  anticipo: Anticipo | null;
  /** A quién y de dónde puede esta persona entregar un anticipo ahora (null si no puede). */
  entregarAnticipo: OpcionesAnticipo | null;
  puedeConfirmarAnticipo: boolean;
  puedeComprobarAnticipo: boolean;
  puedeRecibirCambio: boolean;
  /** Lo realmente pagado de toda la compra (original y sus partes), una vez cada pago. */
  pagosCompra: { clave: string; origen: OrigenPago; importe: string }[];
  /** Reembolso de lo pagado con dinero personal (PR 7). */
  reembolsoDetalle: ReembolsoDetalle | null;
  puedeDecidirReembolso: boolean;
  /** Orígenes con los que esta persona puede pagar el reembolso ahora (vacío si no puede). */
  origenesReembolso: OrigenReembolso[];
  puedeConfirmarReembolso: boolean;
  puedePresentarReembolso: boolean;
  totalPagadoCompra: string;
  /** Revisiones de Dirección (1 dic 2026), en orden. Nada se borra. */
  revisiones: { asunto: AsuntoRevision; resultado: ResultadoRevision; motivo: string | null; por: string; en: Date }[];
  /** Opciones de revisión que esta persona puede registrar ahora, por asunto (vacías si no puede). */
  revisar: Record<AsuntoRevision, ResultadoRevision[]>;
  /**
   * Pago de un turno cerrado (1 dic 2026): faltantes del mismo lugar desde el pago hasta el siguiente cierre. Solo
   * sugerencias: nada se liga solo; Dirección decide con motivo, sin cambiar importes ni cerrar la diferencia.
   */
  faltantes: FaltanteSugerido[];
  puedeRelacionar: boolean;
  /**
   * Posible compra dividida (5 dic 2026): solicitudes del mismo día, proveedor y alguna sucursal en común que no están
   * ya en la misma compra. Solo alerta; mientras haya alguna sin resolver no se autoriza. null: no hay ninguna.
   */
  compraDividida: CompraDividida | null;
  /** Detecciones y decisiones de compra dividida, para el historial. */
  eventosCompra: { en: Date; texto: string; por: string | null }[];
  /** Partidas solicitadas de la versión vigente (o de la pagada), en orden: lo que se propone al pagar el mismo importe. */
  partidas: PartidaSolicitada[];
  /**
   * Desglose real de lo pagado (21 dic 2026), con la clasificación con que se registró. `nueva`: subcuenta que no estaba
   * en lo solicitado («Cambio en lo comprado»).
   */
  desglosePagado: { modo: DesgloseListo["modo"]; lineas: LineaPagada[] } | null;
  reclasificaciones: Reclasificacion[];
  /**
   * Desglose de la compra completa (21 dic 2026, 10:31): al comprobar un anticipo con varias partidas, o al pedir un
   * excedente antes de pagar. Cada línea con la parte que fue excedente; lo declarado sin acceso, con su clasificación.
   */
  desgloseCompra: { origen: "comprobacion" | "excedente_previo"; lineas: LineaCompra[]; porClasificar: boolean;
                    /** Notas internas: solo para quien tiene acceso (quien declaró no las ve). */
                    notasInternas: { nota: string; por: string; en: Date }[];
                    /** Preguntas a quien declaró, sobre su propia declaración, con su respuesta (no reemplaza lo declarado). */
                    preguntas: { orden: number | null; pregunta: string; por: string; en: Date; respuesta: { texto: string; en: Date } | null }[] } | null;
  puedeClasificar: boolean;
  variasPartidas: boolean;
  /** Subcuentas que esta persona puede asignar al clasificar (del mismo tipo que el gasto). */
  subcuentasClasificar: Categoria[];
  /** «Cambio en lo comprado»: por revisar, o revisado (quién, cuándo y por qué). No es autorización previa. */
  cambioComprado: { revision: { motivo: string; por: string; en: Date } | null } | null;
  puedeRevisarCambio: boolean;
  /** Subcuentas que esta persona puede elegir al capturar una subcuenta que no estaba en lo solicitado. */
  subcuentasPago: Categoria[];
};
export type PartidaSolicitada = { orden: number; categoria: string; importe: string; codigo: string; ruta: string; periodo: Periodo | null };
export type LineaPagada = { codigo: string; ruta: string; importe: string; periodo: Periodo | null; nueva: boolean; solicitado: string | null; reclasificada: boolean };
/** Reclasificación de Dirección (22 dic 2026): de qué subcuenta a cuál, con el mismo importe y su motivo. */
export type Reclasificacion = { en: Date; por: string; parte: "pago" | "excedente"; antes: string; despues: string; importe: string; motivo: string };

/** Quién puede consultar hoy el egreso, entre quienes lo consultan en sus sucursales o participaron en él. */
export async function consultan(tx: Sql | Tx, gastoId: string): Promise<{ id: string; nombre: string }[]> {
  return tx<{ id: string; nombre: string }[]>`
    with g as (select * from gasto where id = ${gastoId})
    select u.id, u.nombre from usuario u, g
    where egreso_visible(u.id, g.id)
      and (exists (select 1 from perfiles_en_sucursal(u.id, g.sucursal_id)) or exists (select 1 from perfiles_en_sucursal(u.id, g.sucursal_paga_id))
           or u.id in (select v.registrada_por from gasto_version v where v.gasto_id = g.id
                       union select p.pagado_por from pago_gasto p where p.gasto_id = g.id
                       union select p.registrado_por from pago_gasto p where p.gasto_id = g.id
                       union select a.recibe from anticipo_gasto a where a.gasto_id = g.id))
    order by u.nombre, u.id`;
}

export async function reclasificacionesDe(db: Sql | Tx, gastoId: string): Promise<Reclasificacion[]> {
  const xs = await db<(Reclasificacion & { orden: number })[]>`
    select r.en, u.nombre as por, 'pago' as parte, r.antes_codigo || ' · ' || r.antes_ruta as antes,
           r.codigo || ' · ' || r.ruta || coalesce(' · periodo ' || to_char(r.periodo_desde, 'YYYY-MM-DD') || ' a ' || to_char(r.periodo_hasta, 'YYYY-MM-DD'), '') as despues,
           x.importe::text as importe, r.motivo, r.orden
    from reclasificacion_partida r join pago_gasto p on p.id = r.pago_id join pago_partida x on x.pago_id = r.pago_id and x.orden = r.orden
    join usuario u on u.id = r.por where p.gasto_id = ${gastoId}
    union all
    -- Parte del excedente de lo declarado (antes de registrar su pago): en el gasto original y en el excedente.
    select r.en, u.nombre, 'excedente', r.antes_codigo || ' · ' || r.antes_ruta,
           r.codigo || ' · ' || r.ruta || coalesce(' · periodo ' || to_char(r.periodo_desde, 'YYYY-MM-DD') || ' a ' || to_char(r.periodo_hasta, 'YYYY-MM-DD'), ''),
           l.excedente::text, r.motivo, r.orden
    from reclasificacion_excedente r join anticipo_comprobado k on k.anticipo_id = r.anticipo_id
    join anticipo_gasto a on a.id = k.anticipo_id join linea_comprobada l on l.anticipo_id = r.anticipo_id and l.orden = r.orden
    join usuario u on u.id = r.por where a.gasto_id = ${gastoId} or k.excedente_gasto_id = ${gastoId}
    order by en, parte desc, orden`;
  return xs.map(({ orden: _o, ...x }) => x);
}
export type LineaCompra = { orden: number; descripcion: string | null; importe: string; excedente: string; codigo: string | null; ruta: string | null;
                            periodo: Periodo | null; clasificada: { por: string; en: Date } | null };
export type CompraDividida = {
  pendiente: boolean;
  /**
   * La compra incluye solicitudes que esta persona no puede consultar (egresos restringidos, 8 dic 2026): no se muestra
   * ningún dato de la compra (ni total, claves o importes) y la resuelve alguien con acceso y facultad suficientes. El
   * cálculo de límites y de la alerta no cambia.
   */
  oculta: boolean;
  /** Total revisado: cada solicitud una vez, en su versión vigente, sin rechazadas (la compra de esta y de las posibles partes sin resolver). */
  total: string;
  miembros: { clave: string; importe: string; proveedor: string | null; estado: EstadoGasto; pagado: boolean; estaSolicitud: boolean; pendiente: boolean; decision: "misma" | "independientes" | null }[];
  puedeResolver: boolean;
};
export type FaltanteSugerido = {
  clase: "turno" | "retiro_esperado"; casoId: string; clave: string; importe: string; registrado: Date;
  decision: { decision: "relacionado" | "sin_relacion"; motivo: string; por: string; en: Date } | null;
};

export type ReembolsoDetalle = {
  estado: EstadoReembolso; importe: string; beneficiario: string;
  /** Última decisión (la vigente). */
  decision: { decision: "autorizado" | "rechazado"; por: string; motivo: string | null; en: Date; ronda: number; sinComprobante: boolean } | null;
  /** Todas las rondas: decisiones y presentaciones de nuevo, en orden. Nada se borra. */
  rondas: { tipo: "decision" | "reenvio"; ronda: number; decision: "autorizado" | "rechazado" | null; por: string; motivo: string | null; sinComprobante: boolean; en: Date }[];
  /** Lo que Dirección revisa al decidir. */
  revision: {
    clave: string; concepto: string; compraDe: string | null; autorizadoPor: string | null; autorizadoImporte: string | null; autorizadoEn: Date | null;
    pagadoEl: string; deAnticipo: string | null; comprobantes: { tipo: string; folio: string | null }[]; sinComprobanteMotivo: string | null;
  };
  pago: { origen: OrigenReembolso; importe: string; pagadoPor: string; cuenta: string | null; referencia: string | null; en: Date } | null;
  recibidoEn: Date | null;
};

export type Anticipo = {
  lugar: LugarAnticipo; importe: string; entregadoPor: string; recibe: string; recibeId: string; en: Date; recibidoEn: Date | null;
  comprobado: { gastado: string; cambio: string; excedente: string; excedenteClave: string | null; en: Date } | null;
  /** Devoluciones del cambio (pueden ser parciales); mientras falte, el anticipo sigue abierto por lo pendiente. */
  cambios: { importe: string; recibidoPor: string; en: Date }[];
  devuelto: string;
  pendiente: string;
  /**
   * Plazos (5 dic 2026). null: anticipo entregado antes de los plazos; conserva sus condiciones («Sin plazo»).
   * `vencimientos` se conservan aunque después se amplíe.
   */
  plazo: {
    comprobarAntes: Date; devolverAntes: Date | null; vencidoComprobar: boolean; vencidoCambio: boolean;
    vencimientos: { plazo: "comprobar" | "cambio"; en: Date }[];
    ampliaciones: { plazo: "comprobar" | "cambio"; anterior: Date; nuevo: Date; motivo: string; por: string; en: Date }[];
    /** Qué plazo puede ampliar esta persona ahora (Dirección de la sucursal que paga). */
    ampliar: ("comprobar" | "cambio")[];
  } | null;
};

/** Con qué orígenes puede esta persona pagar el gasto ahora mismo (servidor; la base lo vuelve a comprobar). */
async function opcionesPago(db: Sql | Tx, usuarioId: string, gastoId: string): Promise<{ origenes: OrigenPago[]; autorizado: string | null; deAnticipo: { clave: string; pagadoEl: string } | null }> {
  const [o] = await db<{ autorizado: string | null; pagado: boolean; puede: boolean; autorizo: boolean; direccion: boolean; admin: boolean;
                         bolsa: boolean; cajon: boolean; entrega: boolean; anticipo: boolean; de_anticipo: string | null; pagado_proveedor: string | null; cubrio: boolean | null }[]>`
    with g as (select * from gasto where id = ${gastoId}),
         v as (select version from gasto_version where gasto_id = ${gastoId} order by version desc limit 1),
         d as (select * from decision_gasto where gasto_id = ${gastoId} and version = (select version from v)),
         t as (select id from turno where sucursal_id = (select sucursal_paga_id from g) and cerrado_en is null)
    select (select importe::text from d where decision = 'autorizado') as autorizado,
           exists (select 1 from pago_gasto where gasto_id = ${gastoId}) as pagado,
           tiene_permiso(${usuarioId}, 'gasto.pagar', (select sucursal_paga_id from g)) as puede,
           coalesce((select por = ${usuarioId} from d), false) as autorizo,
           exists (select 1 from perfiles_en_sucursal(${usuarioId}, (select sucursal_paga_id from g)) r where r = 'direccion') as direccion,
           exists (select 1 from perfiles_en_sucursal(${usuarioId}, (select sucursal_paga_id from g)) r
                   where r in ('administracion', 'gestion_administrativa', 'direccion')) as admin,
           exists (select 1 from responsable_lugar r join lugar_efectivo l on l.id = r.lugar_id
                   where r.turno_id = (select id from t) and r.hasta is null and r.usuario_id = ${usuarioId} and l.tipo = 'bolsa_visitas') as bolsa,
           exists (select 1 from responsable_lugar r join lugar_efectivo l on l.id = r.lugar_id
                   where r.turno_id = (select id from t) and r.hasta is null and r.usuario_id = ${usuarioId} and l.tipo = 'cajon_mensualidades') as cajon,
           exists (select 1 from entrega_turno e where e.turno_id = (select id from t) and e.estado in ('pendiente', 'recuento')) as entrega,
           exists (select 1 from anticipo_gasto a where a.gasto_id = ${gastoId}) as anticipo,
           (select case when egreso_visible(${usuarioId}, x.id) then x.clave end
            from anticipo_comprobado k join anticipo_gasto a on a.id = k.anticipo_id join gasto x on x.id = a.gasto_id
            where k.excedente_gasto_id = ${gastoId}) as de_anticipo,
           (select to_char(p.pagado_el, 'YYYY-MM-DD') from anticipo_comprobado k join pago_gasto p on p.id = k.pago_id
            where k.excedente_gasto_id = ${gastoId}) as pagado_proveedor,
           (select p.pagado_por = ${usuarioId} from anticipo_comprobado k join pago_gasto p on p.id = k.pago_id
            where k.excedente_gasto_id = ${gastoId}) as cubrio`;
  const deAnticipo = o.de_anticipo ? { clave: o.de_anticipo, pagadoEl: o.pagado_proveedor! } : null;
  if (!o.autorizado || o.pagado || o.anticipo || !o.puede || (o.autorizo && !o.direccion)) return { origenes: [], autorizado: o.autorizado, deAnticipo };
  // El excedente de un anticipo ya se pagó al proveedor con dinero de alguien: solo «dinero personal» (se reembolsa aparte).
  if (deAnticipo) return { origenes: o.cubrio ? ["dinero_personal"] : [], autorizado: o.autorizado, deAnticipo };
  const origenes: OrigenPago[] = [];
  if (o.bolsa && !o.entrega) origenes.push("bolsa_visitas");
  if (o.cajon && !o.entrega) origenes.push("cajon_mensualidades");
  if (o.admin) origenes.push("transferencia");
  origenes.push("tarjeta", "dinero_personal");
  return { origenes, autorizado: o.autorizado, deAnticipo };
}

/** Detalle con todas sus versiones. Sin permiso, la misma respuesta que si no existiera. */
export async function detalleGasto(sql: Sql, usuarioId: string, codigo: string, clave: string): Promise<DetalleGasto | null> {
  if (!CODIGO.test(codigo) || !CLAVE.test(clave)) return null;
  const s = await sucursalDe(sql, usuarioId, codigo);
  if (!s) return null;
  const [g] = await sql<(GastoResumen & { categoriaClave: string; proveedor: string | null; nota: string | null; sucursalId: string; pagaId: string })[]>`
    select r.*, v.categoria as "categoriaClave", v.proveedor, v.nota, g2.sucursal_id as "sucursalId", g2.sucursal_paga_id as "pagaId"
    from (${RESUMEN(sql, usuarioId)} where g.clave = ${clave}) r
    join gasto g2 on g2.id = r.id
    join lateral (select * from gasto_version x where x.gasto_id = g2.id order by x.version desc limit 1) v on true
    where (g2.sucursal_id = ${s.id} or g2.sucursal_paga_id = ${s.id}) and egreso_visible(${usuarioId}, g2.id)`;
  if (!g) return null;
  const [{ paraPagar }] = await sql<{ paraPagar: boolean }[]>`select ${VE_PARA_PAGAR(sql, usuarioId)} as "paraPagar" from gasto g where g.id = ${g.id}`;
  const ve = g.propia || paraPagar || (await puedeConsultar(sql, usuarioId, g.sucursalId)) || (await puedeConsultar(sql, usuarioId, g.pagaId));
  if (!ve) return null;
  const versiones = await sql<VersionGasto[]>`
    select v.version, v.concepto, nombre_subcuenta_al(v.categoria, v.en) as categoria, v.importe::text as importe, v.proveedor, v.nota, v.motivo,
           u.nombre as "registradaPor", v.en, p.codigo, p.ruta,
           case when p.periodo_desde is not null
                then json_build_object('desde', to_char(p.periodo_desde, 'YYYY-MM-DD'), 'hasta', to_char(p.periodo_hasta, 'YYYY-MM-DD')) end as periodo,
           coalesce((select json_agg(json_build_object('codigo', x.codigo, 'ruta', x.ruta, 'importe', x.importe::text,
                                                       'periodo', case when x.periodo_desde is not null then json_build_object('desde', to_char(x.periodo_desde, 'YYYY-MM-DD'), 'hasta', to_char(x.periodo_hasta, 'YYYY-MM-DD')) end)
                                     order by x.orden)
                     from gasto_partida x where x.gasto_id = v.gasto_id and x.version = v.version), '[]') as partidas
    from gasto_version v join categoria_gasto c on c.clave = v.categoria join usuario u on u.id = v.registrada_por
    left join gasto_partida p on p.gasto_id = v.gasto_id and p.version = v.version and p.orden = 1
    where v.gasto_id = ${g.id} order by v.version`;
  const partes = await sql<{ clave: string; importe: string }[]>`
    select p.clave, v.importe::text as importe from gasto p
    join lateral (select importe from gasto_version x where x.gasto_id = p.id order by x.version desc limit 1) v on true
    where p.compra_de = ${g.id} and egreso_visible(${usuarioId}, p.id) order by p.numero`;
  const categorias = g.propia ? await sql<Categoria[]>`
    select c.clave, c.nombre, c.de_prueba as "dePrueba", c.requiere_periodo as "requierePeriodo" from categoria_gasto c join catalogo_cuenta cu on cu.id = c.cuenta_id
    where subcuenta_seleccionable(c.clave) and (not cu.restringida or acceso_restringido_en(${usuarioId}, cu.id, ${g.sucursalId}))
    order by c.codigo` : [];
  const decisiones = await sql<DecisionGasto[]>`
    select d.version, d.decision, d.importe::text as importe, u.nombre as por, d.en, d.motivo, d.sin_limite as "sinLimite",
           d.limite_monto::text as limite, d.limite_diario::text as diario
    from decision_gasto d join usuario u on u.id = d.por where d.gasto_id = ${g.id} order by d.version`;
  const puedenDecidir = g.estado === "por_autorizar" ? (await sql<{ nombre: string }[]>`
    select u.nombre from usuario u
    where exists (select 1 from facultad_otorgada f where f.usuario_id = u.id and f.permiso = 'autorizacion.gasto' and f.revocada_en is null)
      and impedimento_decision_gasto(u.id, ${g.id}) is null
    order by u.nombre`).map((x) => x.nombre) : [];
  // Si la compra incluye solicitudes que esta persona no puede consultar, no se muestra su total (lo revelaría).
  const [{ total }] = await sql<{ total: string | null }[]>`
    select case when bool_and(egreso_visible(${usuarioId}, x)) then total_compra_gasto(${g.id})::text end as total
    from gastos_de_la_compra(${g.id}) x`;
  const [pago] = await sql<NonNullable<DetalleGasto["pago"]>[]>`
    select p.origen, p.importe::text as importe, to_char(p.pagado_el, 'YYYY-MM-DD') as "pagadoEl", a.nombre as "pagadoPor",
           r.nombre as "registradoPor", p.en, p.a_quien as "aQuien", p.cuenta, p.referencia, p.posterior,
           to_char(p.hora_declarada, 'HH24:MI') as "horaDeclarada",
           case when t.id is null then null else json_build_object('abierto', t.abierto_en, 'cerrado', t.cerrado_en) end as "turnoCerrado",
           mr.nombre as "salidaResponsable"
    from pago_gasto p join usuario a on a.id = p.pagado_por join usuario r on r.id = p.registrado_por
    left join turno t on t.id = p.turno_cerrado_id
    left join movimiento_efectivo m on m.pago_gasto_id = p.id left join usuario mr on mr.id = m.responsable_id
    where p.gasto_id = ${g.id}`;
  if (pago?.turnoCerrado) pago.turnoCerrado = { abierto: new Date(pago.turnoCerrado.abierto), cerrado: new Date(pago.turnoCerrado.cerrado) };
  const [yaPagado] = await sql<NonNullable<DetalleGasto["yaPagado"]>[]>`
    select y.motivo, u.nombre as "registradoPor", y.en from gasto_ya_pagado y join usuario u on u.id = y.registrado_por where y.gasto_id = ${g.id}`;
  const comprobantes = await sql<DetalleGasto["comprobantes"]>`
    select c.tipo, c.folio, u.nombre as "registradoPor", c.en from comprobante_gasto c join usuario u on u.id = c.registrado_por
    where c.gasto_id = ${g.id} order by c.en`;
  const [sinComprobante] = await sql<NonNullable<DetalleGasto["sinComprobante"]>[]>`
    select c.motivo, u.nombre as "registradoPor", c.en from sin_comprobante_gasto c join usuario u on u.id = c.registrado_por where c.gasto_id = ${g.id}`;
  const op = await opcionesPago(sql, usuarioId, g.id);
  const [anticipoFila] = await sql<(Omit<Anticipo, "comprobado" | "cambio"> & { gastado: string | null; cambioComprobado: string | null; excedente: string | null;
                                    excedenteClave: string | null; comprobadoEn: Date | null; id: string })[]>`
    select a.lugar, a.importe::text as importe, e.nombre as "entregadoPor", r.nombre as recibe, a.recibe as "recibeId", a.en, ar.en as "recibidoEn",
           k.gastado::text as gastado, k.cambio::text as "cambioComprobado", k.excedente::text as excedente,
           case when egreso_visible(${usuarioId}, x.id) then x.clave end as "excedenteClave", k.en as "comprobadoEn",
           a.id
    from anticipo_gasto a join usuario e on e.id = a.entregado_por join usuario r on r.id = a.recibe
    left join anticipo_recibido ar on ar.anticipo_id = a.id
    left join anticipo_comprobado k on k.anticipo_id = a.id left join gasto x on x.id = k.excedente_gasto_id
    where a.gasto_id = ${g.id}`;
  const anticipo: Anticipo | null = anticipoFila ? {
    lugar: anticipoFila.lugar, importe: anticipoFila.importe, entregadoPor: anticipoFila.entregadoPor, recibe: anticipoFila.recibe,
    recibeId: anticipoFila.recibeId, en: anticipoFila.en, recibidoEn: anticipoFila.recibidoEn,
    comprobado: anticipoFila.gastado ? { gastado: anticipoFila.gastado, cambio: anticipoFila.cambioComprobado!, excedente: anticipoFila.excedente!,
                                         excedenteClave: anticipoFila.excedenteClave, en: anticipoFila.comprobadoEn! } : null,
    cambios: [], devuelto: "0.00", pendiente: "0.00", plazo: null,
  } : null;
  if (anticipo && anticipoFila) {
    anticipo.cambios = [...await sql<Anticipo["cambios"]>`
      select c.importe::text as importe, u.nombre as "recibidoPor", c.en from anticipo_cambio c join usuario u on u.id = c.recibido_por
      where c.anticipo_id = ${anticipoFila.id} order by c.en`];
    const devuelto = anticipo.cambios.reduce((n, c) => n + Math.round(Number(c.importe) * 100), 0);
    anticipo.devuelto = (devuelto / 100).toFixed(2);
    anticipo.pendiente = anticipo.comprobado ? ((Math.round(Number(anticipo.comprobado.cambio) * 100) - devuelto) / 100).toFixed(2) : "0.00";
    anticipo.plazo = await plazoDeAnticipo(sql, usuarioId, anticipoFila.id);
  }
  const entregar = anticipo ? null : await opcionesAnticipo(sql, usuarioId, g.id);
  const lugarCambio = anticipo && Number(anticipo.pendiente) > 0 && anticipo.recibeId !== usuarioId
    ? await responsableVigente(sql, usuarioId, g.pagaId, anticipo.lugar) : false;
  const pagosCompra = await sql<{ clave: string; origen: OrigenPago; importe: string }[]>`
    select x.clave, p.origen, p.importe::text as importe from gasto x join pago_gasto p on p.gasto_id = x.id
    where coalesce(x.compra_de, x.id) = (select coalesce(compra_de, id) from gasto where id = ${g.id}) and egreso_visible(${usuarioId}, x.id)
    order by x.numero`;
  const reembolsoDetalle = pago?.origen === "dinero_personal" ? await detalleReembolso(sql, usuarioId, g.id, g.reembolso!) : null;
  const reembolsoAcciones = reembolsoDetalle ? await accionesReembolso(sql, usuarioId, g.id) : null;
  const totalPagadoCompra = (pagosCompra.reduce((n, p) => n + Math.round(Number(p.importe) * 100), 0) / 100).toFixed(2);
  const [{ comprueba }] = await sql<{ comprueba: boolean }[]>`
    select exists (select 1 from pago_gasto p where p.gasto_id = ${g.id} and (p.registrado_por = ${usuarioId} or ${g.propia}))
           and (not exists (select 1 from sin_comprobante_gasto c where c.gasto_id = ${g.id})
                or revision_al(${g.id}, 'comprobante', now()) = 'comprobante_pedido') as comprueba`;
  const [{ solicita }] = await sql<{ solicita: boolean }[]>`select tiene_permiso(${usuarioId}, 'gasto.solicitar', ${g.sucursalId}) as solicita`;
  const revisiones = await sql<DetalleGasto["revisiones"]>`
    select r.asunto, r.resultado, r.motivo, u.nombre as por, r.en from revision_gasto r join usuario u on u.id = r.por
    where r.gasto_id = ${g.id} order by r.en, r.id`;
  const revisar = await opcionesRevision(sql, usuarioId, g.id);
  const faltantes = pago?.turnoCerrado ? await faltantesDelPago(sql, g.id) : [];
  const [{ relaciona }] = await sql<{ relaciona: boolean }[]>`
    select exists (select 1 from perfiles_en_sucursal(${usuarioId}, ${g.pagaId}) r where r = 'direccion')
           and tiene_permiso(${usuarioId}, 'gasto.consultar', ${g.pagaId}) as relaciona`;
  const compraDividida = await detalleCompraDividida(sql, usuarioId, g.id);
  const [{ compraVisible }] = await sql<{ compraVisible: boolean }[]>`select compra_visible(${usuarioId}, ${g.id}) as "compraVisible"`;
  const eventosCompra = compraDividida?.oculta || !compraVisible ? [] : await sql<DetalleGasto["eventosCompra"]>`
    select e.en, e.texto, u.nombre as por from eventos_compra_dividida(${g.id}) e left join usuario u on u.id = e.por order by e.en, e.orden`;
  const versionPartidas = pago ? (await sql<{ version: number }[]>`select version from pago_gasto where gasto_id = ${g.id}`)[0].version : versiones[versiones.length - 1].version;
  const partidas = (await partidasDe(sql, g.id, versionPartidas)).map((x) => ({
    orden: x.orden, categoria: x.categoria, importe: x.importe, codigo: x.codigo, ruta: x.ruta, periodo: x.desde && x.hasta ? { desde: x.desde, hasta: x.hasta } : null,
  }));
  let desglosePagado: DetalleGasto["desglosePagado"] = null;
  let cambioComprado: DetalleGasto["cambioComprado"] = null;
  let puedeRevisarCambio = false;
  if (pago) {
    const [pg] = await sql<{ id: string; version: number; desglose: DesgloseListo["modo"]; cambio: boolean }[]>`
      select id, version, desglose, cambio_en_lo_comprado(id) as cambio from pago_gasto where gasto_id = ${g.id}`;
    // Con la clasificación de hoy (la reclasificación de Dirección no cambia el importe).
    const lineas = await sql<(LineaPagada & { desde: string | null; hasta: string | null })[]>`
      select e.codigo, e.ruta, x.importe::text as importe, e.reclasificada,
             x.partida_orden is null and not exists (select 1 from anticipo_comprobado k where k.excedente_gasto_id = ${g.id}) as nueva,
             (select gp.importe::text from gasto_partida gp where gp.gasto_id = ${g.id} and gp.version = ${pg.version} and gp.orden = x.partida_orden) as solicitado,
             to_char(e.periodo_desde, 'YYYY-MM-DD') as desde, to_char(e.periodo_hasta, 'YYYY-MM-DD') as hasta
      from pago_partida x cross join lateral partida_al(x.pago_id, x.orden, now()) e where x.pago_id = ${pg.id} order by x.orden`;
    desglosePagado = { modo: pg.desglose, lineas: lineas.map(({ desde, hasta, ...l }) => ({ ...l, periodo: desde && hasta ? { desde, hasta } : null })) };
    if (pg.cambio) {
      const [r] = await sql<{ motivo: string; por: string; en: Date }[]>`
        select r.motivo, u.nombre as por, r.en from revision_cambio_compra r join usuario u on u.id = r.por where r.pago_id = ${pg.id}`;
      cambioComprado = { revision: r ?? null };
      const [{ impedimento }] = await sql<{ impedimento: string | null }[]>`select impedimento_revision_cambio(${usuarioId}, ${pg.id}) as impedimento`;
      puedeRevisarCambio = impedimento === null;
    }
  }
  const subcuentasPago = partidas.length > 1 ? await categoriasPara(sql, usuarioId, g.id, g.sucursalId, g.pagaId) : [];
  // Desglose de la compra: el de la comprobación del anticipo de este gasto (o del que originó este excedente), o el
  // capturado al pedir este excedente antes de pagar.
  const [ant] = await sql<{ id: string; puede: boolean }[]>`
    select a.id, puede_clasificar_desglose(${usuarioId}, a.id) as puede from anticipo_gasto a
    where a.gasto_id = ${g.id} or a.id = (select k.anticipo_id from anticipo_comprobado k where k.excedente_gasto_id = ${g.id}) limit 1`;
  let desgloseCompra: DetalleGasto["desgloseCompra"] = null;
  const deLinea = (l: { desde: string | null; hasta: string | null; por: string | null; clasificadaEn: Date | null } & Omit<LineaCompra, "periodo" | "clasificada">): LineaCompra => {
    const { desde, hasta, por, clasificadaEn, ...r } = l;
    return { ...r, periodo: desde && hasta ? { desde, hasta } : null, clasificada: por && clasificadaEn ? { por, en: clasificadaEn } : null };
  };
  if (ant) {
    const lc = await sql<({ desde: string | null; hasta: string | null; por: string | null; clasificadaEn: Date | null } & Omit<LineaCompra, "periodo" | "clasificada">)[]>`
      select l.orden, l.descripcion, l.importe::text as importe, l.excedente::text as excedente, coalesce(l.codigo, c.codigo) as codigo, coalesce(l.ruta, c.ruta) as ruta,
             to_char(coalesce(l.periodo_desde, c.periodo_desde), 'YYYY-MM-DD') as desde, to_char(coalesce(l.periodo_hasta, c.periodo_hasta), 'YYYY-MM-DD') as hasta,
             u.nombre as por, c.en as "clasificadaEn"
      from linea_comprobada l left join clasificacion_linea c on c.anticipo_id = l.anticipo_id and c.orden = l.orden left join usuario u on u.id = c.por
      where l.anticipo_id = ${ant.id} order by l.orden`;
    if (lc.length) {
      const notasInternas = await sql<{ nota: string; por: string; en: Date }[]>`
        select x.nota, u.nombre as por, x.en from nota_interna_desglose x join usuario u on u.id = x.por where x.anticipo_id = ${ant.id} order by x.en`;
      const preguntas = await sql<{ orden: number | null; pregunta: string; por: string; en: Date; respuesta: { texto: string; en: string } | null }[]>`
        select q.orden, q.pregunta, u.nombre as por, q.en,
               case when r.pregunta_id is not null then json_build_object('texto', r.respuesta, 'en', r.en) end as respuesta
        from pregunta_desglose q join usuario u on u.id = q.por left join respuesta_desglose r on r.pregunta_id = q.id
        where q.anticipo_id = ${ant.id} order by q.en`;
      desgloseCompra = { origen: "comprobacion", lineas: lc.map(deLinea), porClasificar: lc.some((l) => !l.codigo), notasInternas: [...notasInternas],
                         preguntas: preguntas.map((q) => ({ ...q, respuesta: q.respuesta ? { texto: q.respuesta.texto, en: new Date(q.respuesta.en) } : null })) };
    }
  } else {
    const lp = await sql<({ desde: string | null; hasta: string | null; por: string | null; clasificadaEn: Date | null } & Omit<LineaCompra, "periodo" | "clasificada">)[]>`
      select orden, null as descripcion, importe::text as importe, excedente::text as excedente, codigo, ruta,
             to_char(periodo_desde, 'YYYY-MM-DD') as desde, to_char(periodo_hasta, 'YYYY-MM-DD') as hasta, null as por, null as "clasificadaEn"
      from linea_excedente_previo where excedente_gasto_id = ${g.id} order by orden`;
    if (lp.length) desgloseCompra = { origen: "excedente_previo", lineas: lp.map(deLinea), porClasificar: false, notasInternas: [], preguntas: [] };
  }
  const puedeClasificar = Boolean(desgloseCompra?.porClasificar && ant?.puede);
  const subcuentasClasificar = puedeClasificar ? await categoriasPara(sql, usuarioId, g.id, g.sucursalId, g.pagaId) : [];
  const { sucursalId, pagaId, ...resto } = g;
  void pagaId;
  void sucursalId;
  return {
    partidas, desglosePagado, reclasificaciones: await reclasificacionesDe(sql, g.id), cambioComprado, puedeRevisarCambio, subcuentasPago, desgloseCompra, puedeClasificar, subcuentasClasificar,
    variasPartidas: await variasPartidasDisponibles(sql),
    revisiones: [...revisiones], revisar, faltantes, puedeRelacionar: relaciona && faltantes.length > 0, compraDividida, eventosCompra: [...eventosCompra],
    gasto: { ...resto, partes: [...partes], totalCompra: total }, versiones: [...versiones], decisiones: [...decisiones], puedenDecidir,
    puedeCorregir: g.propia && !pago && !anticipoFila && !op.deAnticipo, categorias: [...categorias],
    pago: pago ?? null, yaPagado: yaPagado ?? null, comprobantes: [...comprobantes], sinComprobante: sinComprobante ?? null,
    puedePagar: op.origenes, autorizado: op.autorizado, excedenteDeAnticipo: op.deAnticipo, puedeComprobar: comprueba,
    puedePedirExcedente: Boolean(op.autorizado) && !pago && !anticipo && !op.deAnticipo && solicita && g.estado === "autorizado",
    anticipo, entregarAnticipo: entregar,
    puedeConfirmarAnticipo: Boolean(anticipo && !anticipo.recibidoEn && anticipo.recibeId === usuarioId),
    puedeComprobarAnticipo: Boolean(anticipo && anticipo.recibidoEn && !anticipo.comprobado && anticipo.recibeId === usuarioId),
    puedeRecibirCambio: Boolean(lugarCambio),
    pagosCompra: [...pagosCompra], totalPagadoCompra,
    reembolsoDetalle, puedeDecidirReembolso: reembolsoAcciones?.decidir ?? false, origenesReembolso: reembolsoAcciones?.origenes ?? [],
    puedeConfirmarReembolso: reembolsoAcciones?.confirmar ?? false, puedePresentarReembolso: reembolsoAcciones?.presentar ?? false,
  };
}

/**
 * Opciones de revisión de Dirección por asunto (1 dic 2026). Solo Dirección en la sucursal a la que se carga el gasto.
 * Pago sin autorización previa: mientras no esté cerrada («procede» u observación atendida); una observación pendiente
 * se cierra después. Sin comprobante: mientras no se haya aceptado; pedirlo deja el pendiente abierto. La base repite
 * estas reglas (revision_gasto_valida, 0061).
 */
async function opcionesRevision(db: Sql | Tx, usuarioId: string, gastoId: string): Promise<Record<AsuntoRevision, ResultadoRevision[]>> {
  const [x] = await db<{ direccion: boolean; previa: string | null; comprobacion: string | null; aut: ResultadoRevision | null; comp: ResultadoRevision | null }[]>`
    select exists (select 1 from perfiles_en_sucursal(${usuarioId}, g.sucursal_id) r where r = 'direccion')
             and tiene_permiso(${usuarioId}, 'gasto.consultar', g.sucursal_id) as direccion,
           autorizacion_previa_al(g.id, now()) as previa, comprobacion_al(g.id, now()) as comprobacion,
           revision_al(g.id, 'autorizacion', now()) as aut, revision_al(g.id, 'comprobante', now()) as comp
    from gasto g where g.id = ${gastoId}`;
  const sin = { autorizacion: [] as ResultadoRevision[], comprobante: [] as ResultadoRevision[] };
  if (!x?.direccion) return sin;
  if (x.previa && x.previa !== "comprobada" && x.aut !== "procede" && x.aut !== "observacion_atendida") {
    sin.autorizacion = RESULTADOS_REVISION.autorizacion.filter((r) => !(x.aut === "observacion_pendiente" && r === "observacion_pendiente"));
  }
  if (x.comprobacion === "sin_comprobante" && x.comp !== "aceptado_sin_comprobante") {
    sin.comprobante = RESULTADOS_REVISION.comprobante.filter((r) => !(x.comp === "comprobante_pedido" && r === "comprobante_pedido"));
  }
  return sin;
}

/**
 * Registra una revisión de Dirección (1 dic 2026). No cambia importes, dinero ni el total; no autoriza el reembolso ni
 * acepta por sí sola la falta de comprobante; la marca de «sin autorización previa» se conserva.
 */
export async function revisarGasto(
  sql: Sql, usuarioId: string, codigo: string, d: { clave: string; asunto: string; resultado: string; motivo: string },
  { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  const asunto = (["autorizacion", "comprobante"] as const).find((a) => a === d.asunto);
  if (!asunto) return { ok: false, error: "revision" };
  const resultado = RESULTADOS_REVISION[asunto].find((r) => r === d.resultado);
  if (!resultado) return { ok: false, error: "revision" };
  const motivo = texto(d.motivo);
  if ((REVISION_CON_MOTIVO.includes(resultado) || motivo) && (motivo.length < 5 || motivo.length > 300)) return { ok: false, error: "motivo_revision" };
  return sql.begin(async (tx) => {
    const s = await sucursalDe(tx, usuarioId, codigo);
    if (!s) return { ok: false as const, error: "no_encontrada" as const };
    const [g] = await tx<{ id: string }[]>`
      select id from gasto where clave = ${d.clave} and (sucursal_id = ${s.id} or sucursal_paga_id = ${s.id}) and egreso_visible(${usuarioId}, id) for update`;
    if (!g) return { ok: false as const, error: "no_encontrada" as const };
    const op = await opcionesRevision(tx, usuarioId, g.id);
    if (!op.autorizacion.length && !op.comprobante.length) {
      const [{ direccion }] = await tx<{ direccion: boolean }[]>`
        select exists (select 1 from gasto x, perfiles_en_sucursal(${usuarioId}, x.sucursal_id) r where x.id = ${g.id} and r = 'direccion') as direccion`;
      if (!direccion) return { ok: false as const, error: "no_direccion" as const };
    }
    if (!op[asunto].includes(resultado)) return { ok: false as const, error: "revision_no_aplica" as const };
    await tx`insert into revision_gasto (gasto_id, asunto, resultado, motivo, por) values (${g.id}, ${asunto}, ${resultado}, ${motivo || null}, ${usuarioId})`;
    return { ok: true as const };
  });
}

/**
 * Revisión posterior de un «Cambio en lo comprado» ya pagado (21 dic 2026), con motivo. La hace quien tiene acceso
 * completo y facultad suficiente para la compra completa en todas las sucursales involucradas, nunca quien pagó o recibió
 * el anticipo (salvo Dirección con lo propio). No es autorización previa, no suma de nuevo ni mueve dinero; la
 * reclasificación sigue siendo de Dirección.
 */
export async function revisarCambioComprado(
  sql: Sql, usuarioId: string, codigo: string, d: { clave: string; motivo: string }, { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  const motivo = texto(d.motivo);
  if (motivo.length < 5 || motivo.length > 300) return { ok: false, error: "motivo_revision" };
  return sql.begin(async (tx) => {
    const s = await sucursalDe(tx, usuarioId, codigo);
    if (!s) return { ok: false as const, error: "no_encontrada" as const };
    const [p] = await tx<{ id: string }[]>`
      select p.id from gasto g join pago_gasto p on p.gasto_id = g.id
      where g.clave = ${d.clave} and (g.sucursal_id = ${s.id} or g.sucursal_paga_id = ${s.id}) and egreso_visible(${usuarioId}, g.id) for update of g`;
    if (!p) return { ok: false as const, error: "no_encontrada" as const };
    const [{ impedimento }] = await tx<{ impedimento: string | null }[]>`select impedimento_revision_cambio(${usuarioId}, ${p.id}) as impedimento`;
    if (impedimento === "no_encontrado") return { ok: false as const, error: "no_encontrada" as const };
    if (impedimento === "sin_cambio" || impedimento === "ya_revisado") return { ok: false as const, error: "revision_no_aplica" as const };
    if (impedimento) return { ok: false as const, error: "revision_cambio" as const };
    await tx`insert into revision_cambio_compra (pago_id, gasto_id, motivo, por) values (${p.id}, (select gasto_id from pago_gasto where id = ${p.id}), ${motivo}, ${usuarioId})`;
    return { ok: true as const };
  });
}

/**
 * Clasifica lo declarado sin acceso al comprobar un anticipo (21 dic 2026, 10:31): asigna una subcuenta (y su periodo,
 * si lo requiere) a cada línea por clasificar, sin modificar lo declarado. Lo hace quien tiene acceso completo y
 * Dirección en las dos sucursales. Al completarse, el pago del gasto y, si ya se registró, el del excedente toman su
 * desglose real (lo pagado no cambia ni se suma de nuevo). No autoriza el excedente ni su reembolso.
 */
export async function clasificarDesglose(
  sql: Sql, usuarioId: string, codigo: string,
  d: { clave: string; lineas: { orden: number; categoria: string; periodoDesde?: string; periodoHasta?: string }[] },
  { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  try {
    return await sql.begin(async (tx) => {
      const s = await sucursalDe(tx, usuarioId, codigo);
      if (!s) return { ok: false as const, error: "no_encontrada" as const };
      const [g] = await tx<{ id: string; anticipo: string; version: number; puede: boolean }[]>`
        select g.id, a.id as anticipo, a.version, puede_clasificar_desglose(${usuarioId}, a.id) as puede
        from gasto g join anticipo_gasto a on a.gasto_id = g.id
        where g.clave = ${d.clave} and (g.sucursal_id = ${s.id} or g.sucursal_paga_id = ${s.id}) and egreso_visible(${usuarioId}, g.id) for update of g, a`;
      if (!g) return { ok: false as const, error: "no_encontrada" as const };
      if (!g.puede) return { ok: false as const, error: "sin_permiso" as const };
      const pendientes = await tx<{ orden: number }[]>`
        select l.orden from linea_comprobada l
        where l.anticipo_id = ${g.anticipo} and l.categoria is null
          and not exists (select 1 from clasificacion_linea c where c.anticipo_id = l.anticipo_id and c.orden = l.orden) order by l.orden`;
      if (!pendientes.length) return { ok: false as const, error: "ya_clasificado" as const };
      const fecha = /^\d{4}-\d{2}-\d{2}$/;
      for (const p of pendientes) {
        const l = d.lineas.find((x) => x.orden === p.orden);
        const categoria = texto(l?.categoria ?? "");
        if (!l || !categoria) return { ok: false as const, error: "clasificacion" as const };
        const desde = texto(l.periodoDesde ?? ""), hasta = texto(l.periodoHasta ?? "");
        if (!!desde !== !!hasta || (desde && (!fecha.test(desde) || !fecha.test(hasta) || desde > hasta))) return { ok: false as const, error: "periodo" as const };
        await tx`insert into clasificacion_linea (anticipo_id, orden, categoria, periodo_desde, periodo_hasta, codigo, nombre, ruta, por)
                 values (${g.anticipo}, ${p.orden}, ${categoria}, ${desde || null}, ${hasta || null}, '', '', '', ${usuarioId})`;
      }
      // Pago del gasto: lo que no es excedente, por subcuenta y periodo; con la partida solicitada que le corresponde.
      const partidas = await partidasDe(tx, g.id, g.version);
      const [pago] = await tx<{ id: string; desglose: string }[]>`
        select p.id, p.desglose from anticipo_comprobado k join pago_gasto p on p.id = k.pago_id where k.anticipo_id = ${g.anticipo}`;
      const todas = await tx<{ categoria: string; desde: string | null; hasta: string | null; importe: string; excedente: string }[]>`
        select coalesce(l.categoria, c.categoria) as categoria, to_char(coalesce(l.periodo_desde, c.periodo_desde), 'YYYY-MM-DD') as desde,
               to_char(coalesce(l.periodo_hasta, c.periodo_hasta), 'YYYY-MM-DD') as hasta, l.importe::text as importe, l.excedente::text as excedente
        from linea_comprobada l left join clasificacion_linea c on c.anticipo_id = l.anticipo_id and c.orden = l.orden
        where l.anticipo_id = ${g.anticipo} order by l.orden`;
      const agrupar = (parte: (x: (typeof todas)[number]) => number) => {
        const m = new Map<string, { categoria: string; periodo: Periodo | null; c: number }>();
        for (const x of todas) {
          const c = parte(x);
          if (c <= 0) continue;
          const k = `${x.categoria}|${x.desde ?? ""}|${x.hasta ?? ""}`;
          const y = m.get(k) ?? { categoria: x.categoria, periodo: x.desde && x.hasta ? { desde: x.desde, hasta: x.hasta } : null, c: 0 };
          y.c += c;
          m.set(k, y);
        }
        return [...m.values()];
      };
      const c100 = (v: string) => Math.round(Number(v) * 100);
      if (pago?.desglose === "por_clasificar") {
        const usadas = new Set<number>();
        const lineas: LineaLista[] = agrupar((x) => c100(x.importe) - c100(x.excedente)).map((y) => {
          const p = partidas.find((z) => !usadas.has(z.orden) && z.categoria === y.categoria && (z.desde ?? "") === (y.periodo?.desde ?? "") && (z.hasta ?? "") === (y.periodo?.hasta ?? ""))
                 ?? partidas.find((z) => !usadas.has(z.orden) && z.categoria === y.categoria);
          if (p) usadas.add(p.orden);
          return { partida: p ? p.orden : null, categoria: y.categoria, importe: (y.c / 100).toFixed(2), periodo: y.periodo, excedente: "0" };
        });
        await guardarDesglose(tx, pago.id, { lineas });
      }
      // Pago del excedente, si ya se registró: su parte de cada línea.
      const [pe] = await tx<{ id: string }[]>`
        select p.id from anticipo_comprobado k join pago_gasto p on p.gasto_id = k.excedente_gasto_id
        where k.anticipo_id = ${g.anticipo} and p.desglose = 'por_clasificar'`;
      if (pe) {
        await guardarDesglose(tx, pe.id, { lineas: agrupar((x) => c100(x.excedente)).map((y) => ({ partida: null, categoria: y.categoria, importe: (y.c / 100).toFixed(2), periodo: y.periodo, excedente: "0" })) });
      }
      return { ok: true as const };
    });
  } catch (e) {
    const x = errorDeDesglose(e);
    if (x) return { ok: false, error: x };
    throw e;
  }
}

/**
 * Aclaraciones de lo declarado sin acceso (21 dic 2026, 11:24). Las hace quien puede clasificar; no modifican nada.
 *   - Nota interna: solo para quien tiene acceso.
 *   - Pregunta: concreta, sobre la propia declaración (puede señalar una línea); la ve y la responde quien declaró, así
 *     que no puede mencionar subcuentas, cuentas ni claves de egresos.
 */
export async function aclararDesglose(
  sql: Sql, usuarioId: string, codigo: string, d: { clave: string; tipo: "nota" | "pregunta"; texto: string; orden?: number | null },
  { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  if (d.tipo !== "nota" && d.tipo !== "pregunta") return { ok: false, error: "pregunta" };
  const t = texto(d.texto);
  if (t.length < 5 || t.length > 300) return { ok: false, error: d.tipo === "nota" ? "motivo_aclaracion" : "pregunta" };
  return sql.begin(async (tx) => {
    const s = await sucursalDe(tx, usuarioId, codigo);
    if (!s) return { ok: false as const, error: "no_encontrada" as const };
    const [g] = await tx<{ anticipo: string; puede: boolean; hay: boolean }[]>`
      select a.id as anticipo, puede_clasificar_desglose(${usuarioId}, a.id) as puede,
             exists (select 1 from linea_comprobada l where l.anticipo_id = a.id and l.descripcion is not null) as hay
      from gasto g join anticipo_gasto a on a.gasto_id = g.id
      where g.clave = ${d.clave} and (g.sucursal_id = ${s.id} or g.sucursal_paga_id = ${s.id}) and egreso_visible(${usuarioId}, g.id)`;
    if (!g || !g.hay) return { ok: false as const, error: "no_encontrada" as const };
    if (!g.puede) return { ok: false as const, error: "sin_permiso" as const };
    if (d.tipo === "nota") {
      await tx`insert into nota_interna_desglose (anticipo_id, nota, por) values (${g.anticipo}, ${t}, ${usuarioId})`;
      return { ok: true as const };
    }
    const orden = d.orden ?? null;
    if (orden !== null && !(await tx`select 1 from linea_comprobada where anticipo_id = ${g.anticipo} and orden = ${orden} and descripcion is not null`).length) {
      return { ok: false as const, error: "pregunta" as const };
    }
    // La pregunta la lee quien no tiene acceso: no menciona subcuentas, cuentas, grupos ni claves de egresos.
    const bajo = t.toLowerCase();
    const [{ revela }] = await tx<{ revela: boolean }[]>`
      select exists (
        select 1 from (select s.nombre, s.codigo from categoria_gasto s join catalogo_cuenta cu on cu.id = s.cuenta_id where cu.restringida
                       union select cu.nombre, cu.codigo from catalogo_cuenta cu where cu.restringida
                       union select g.nombre, g.codigo from catalogo_grupo g where exists (select 1 from catalogo_cuenta cu where cu.grupo_id = g.id and cu.restringida)) x
        where position(lower(x.nombre) in ${bajo}) > 0 or (length(x.codigo) > 2 and position(lower(x.codigo) in ${bajo}) > 0)) as revela`;
    if (revela || /\b[A-Z0-9]{2,6}-G\d+\b/i.test(t)) return { ok: false as const, error: "pregunta_restringida" as const };
    await tx`insert into pregunta_desglose (anticipo_id, orden, pregunta, por) values (${g.anticipo}, ${orden}, ${t}, ${usuarioId})`;
    return { ok: true as const };
  });
}

/**
 * Anticipos vencidos de los que se avisa a esta persona (5 dic 2026): los que recibió, los que autorizó y, si es
 * Dirección de la sucursal que paga, todos los de esa sucursal. Nada se cobra ni se descuenta.
 */
export async function anticiposVencidosParaAviso(sql: Sql, usuarioId: string): Promise<{ clave: string; codigo: string; aCargo: boolean; que: string }[]> {
  return [...await sql<{ clave: string; codigo: string; aCargo: boolean; que: string }[]>`
    select g.clave, s.codigo, a.recibe = ${usuarioId} as "aCargo",
           case when p.vencido_comprobar then 'por comprobar' else 'cambio por devolver' end as que
    from anticipo_gasto a join gasto g on g.id = a.gasto_id join sucursal s on s.id = g.sucursal_paga_id
    cross join lateral plazo_anticipo_al(a.id, now()) p
    where (p.vencido_comprobar or p.vencido_cambio)
      and (a.recibe = ${usuarioId}
           or exists (select 1 from decision_gasto d where d.gasto_id = a.gasto_id and d.version = a.version and d.decision = 'autorizado' and d.por = ${usuarioId})
           or direccion_vigente_en(${usuarioId}, false, g.sucursal_paga_id))
      and egreso_visible(${usuarioId}, g.id)
    order by a.recibe = ${usuarioId} desc, g.clave
    limit 50`];
}

async function plazoDeAnticipo(db: Sql | Tx, usuarioId: string, anticipoId: string): Promise<Anticipo["plazo"]> {
  const [p] = await db<{ comprobar: Date | null; devolver: Date | null; por_comprobar: boolean; por_devolver: string; vc: boolean; vd: boolean; direccion: boolean }[]>`
    select p.comprobar_antes as comprobar, p.devolver_antes as devolver, p.por_comprobar, p.por_devolver::text, p.vencido_comprobar as vc, p.vencido_cambio as vd,
           direccion_vigente_en(${usuarioId}, false, (select g.sucursal_paga_id from anticipo_gasto a join gasto g on g.id = a.gasto_id where a.id = ${anticipoId})) as direccion
    from plazo_anticipo_al(${anticipoId}, now()) p`;
  if (!p?.comprobar) return null;
  const vencimientos = await db<{ plazo: "comprobar" | "cambio"; en: Date }[]>`select plazo, en from vencimientos_anticipo(${anticipoId}) order by en`;
  const ampliaciones = await db<NonNullable<Anticipo["plazo"]>["ampliaciones"]>`
    select x.plazo, x.anterior, x.nuevo, x.motivo, u.nombre as por, x.en from ampliacion_plazo_anticipo x join usuario u on u.id = x.por
    where x.anticipo_id = ${anticipoId} order by x.en`;
  const ampliar: ("comprobar" | "cambio")[] = [];
  if (p.direccion && p.por_comprobar) ampliar.push("comprobar");
  if (p.direccion && p.devolver && Number(p.por_devolver) > 0) ampliar.push("cambio");
  return { comprobarAntes: p.comprobar, devolverAntes: p.devolver, vencidoComprobar: p.vc, vencidoCambio: p.vd,
           vencimientos: [...vencimientos], ampliaciones: [...ampliaciones], ampliar };
}

/**
 * Ampliar el plazo de un anticipo (5 dic 2026): solo Dirección vigente en la sucursal que paga, hacia adelante, sobre el
 * plazo vigente y con motivo. El vencimiento anterior, si lo hubo, se conserva en el historial.
 */
export async function ampliarPlazoAnticipo(
  sql: Sql, usuarioId: string, codigo: string, d: { clave: string; plazo: string; fecha: string; hora: string; motivo: string },
  { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  if (d.plazo !== "comprobar" && d.plazo !== "cambio") return { ok: false, error: "plazo" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.fecha) || !/^\d{2}:\d{2}$/.test(d.hora)) return { ok: false, error: "fecha" };
  const motivo = d.motivo.trim();
  if (motivo.length < 5 || motivo.length > 300) return { ok: false, error: "motivo" };
  return sql.begin(async (tx) => {
    const g = await gastoParaAnticipo(tx, usuarioId, codigo, d.clave);
    if (!g) return { ok: false as const, error: "no_encontrada" as const };
    const [a] = await tx<{ id: string }[]>`select id from anticipo_gasto where gasto_id = ${g.id} for update`;
    if (!a) return { ok: false as const, error: "no_encontrada" as const };
    const plazo = await plazoDeAnticipo(tx, usuarioId, a.id);
    const cual = d.plazo as "comprobar" | "cambio";
    if (!plazo?.ampliar.includes(cual)) return { ok: false as const, error: "no_amplia" as const };
    const anterior = d.plazo === "comprobar" ? plazo.comprobarAntes : plazo.devolverAntes!;
    const [{ nuevo }] = await tx<{ nuevo: Date }[]>`
      select (${d.fecha}::date + ${d.hora}::time) at time zone (select zona_horaria from sucursal where id = ${g.sucursal_paga_id}) as nuevo`;
    if (nuevo.getTime() <= anterior.getTime()) return { ok: false as const, error: "plazo" as const };
    // El plazo anterior se toma de la base (precisión completa), no del navegador.
    await tx`insert into ampliacion_plazo_anticipo (anticipo_id, plazo, anterior, nuevo, motivo, por)
             select ${a.id}, ${d.plazo}, case when ${d.plazo} = 'comprobar' then p.comprobar_antes else p.devolver_antes end, ${nuevo}, ${motivo}, ${usuarioId}
             from plazo_anticipo_al(${a.id}, now()) p`;
    return { ok: true as const };
  });
}

async function detalleCompraDividida(db: Sql | Tx, usuarioId: string, gastoId: string): Promise<CompraDividida | null> {
  const posibles = await db<{ otro: string; decision: "misma" | "independientes" | null }[]>`
    select otro_id as otro, decision from posible_compra_dividida(${gastoId})`;
  if (!posibles.length) return null;
  const pendientes = new Set(posibles.filter((p) => p.decision === null).map((p) => p.otro));
  const decididas = new Map(posibles.map((p) => [p.otro, p.decision]));
  // La compra de esta solicitud y la de cada posible parte: cada gasto una sola vez.
  const miembros = await db<{ id: string; clave: string; importe: string; proveedor: string | null; estado: EstadoGasto; pagado: boolean; propia: boolean }[]>`
    with ids as (
      select gastos_de_la_compra(${gastoId}) as id
      union select gastos_de_la_compra(p.otro_id) from posible_compra_dividida(${gastoId}) p
    )
    select g.id, g.clave, v.importe::text as importe, v.proveedor,
           case when exists (select 1 from gasto_ya_pagado y where y.gasto_id = g.id) then 'sin_autorizacion_previa'
                else coalesce((select d.decision from decision_gasto d where d.gasto_id = g.id and d.version = v.version), 'por_autorizar') end as estado,
           exists (select 1 from pago_gasto p where p.gasto_id = g.id) as pagado, g.id = ${gastoId} as propia
    from ids join gasto g on g.id = ids.id
    join lateral (select version, importe, proveedor from gasto_version x where x.gasto_id = g.id order by x.version desc limit 1) v on true
    order by g.solicitado_en, g.clave`;
  const [{ todas }] = await db<{ todas: boolean }[]>`
    select bool_and(egreso_visible(${usuarioId}, x)) as todas from unnest(${miembros.map((m) => m.id)}::uuid[]) x`;
  if (!todas) return { pendiente: pendientes.size > 0, oculta: true, total: "", miembros: [], puedeResolver: false };
  const [r] = await db<{ total: string; puede: boolean }[]>`
    select (select total::text from revision_compra_dividida(${gastoId})) as total,
           puede_resolver_compra_dividida(${usuarioId}, ${gastoId}) as puede`;
  const total = pendientes.size ? r.total
    : (miembros.filter((m) => m.estado !== "rechazado").reduce((n, m) => n + Math.round(Number(m.importe) * 100), 0) / 100).toFixed(2);
  return {
    pendiente: pendientes.size > 0, oculta: false, total,
    miembros: miembros.map((m) => ({ clave: m.clave, importe: m.importe, proveedor: m.proveedor, estado: m.estado, pagado: m.pagado, estaSolicitud: m.propia,
                                     pendiente: pendientes.has(m.id), decision: decididas.get(m.id) ?? null })),
    puedeResolver: r.puede,
  };
}

/**
 * Resolver la posible compra dividida (5 dic 2026): «Misma compra» o «Compras independientes», con motivo, para todas
 * las posibles partes sin resolver a la vez (un lote). Solo quien tiene facultad suficiente para el total y en todas
 * las sucursales involucradas. Vale para las versiones revisadas; no toca autorizaciones ni pagos anteriores.
 */
export async function resolverCompraDividida(
  sql: Sql, usuarioId: string, codigo: string, d: { clave: string; decision: string; motivo: string }, { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  if (d.decision !== "misma" && d.decision !== "independientes") return { ok: false, error: "decision" };
  const motivo = d.motivo.trim();
  if (motivo.length < 5 || motivo.length > 300) return { ok: false, error: "motivo" };
  try {
    return await sql.begin(async (tx) => {
      const s = await sucursalDe(tx, usuarioId, codigo);
      if (!s) return { ok: false as const, error: "no_encontrada" as const };
      const [g] = await tx<{ id: string }[]>`
        select id from gasto where clave = ${d.clave} and (sucursal_id = ${s.id} or sucursal_paga_id = ${s.id}) and egreso_visible(${usuarioId}, id) for update`;
      if (!g) return { ok: false as const, error: "no_encontrada" as const };
      const pend = await tx<{ otro: string }[]>`select otro_id as otro from posible_compra_dividida(${g.id}) where decision_id is null`;
      if (!pend.length) return { ok: false as const, error: "sin_alerta" as const };
      const [{ puede }] = await tx<{ puede: boolean }[]>`
        select puede_resolver_compra_dividida(${usuarioId}, ${g.id})
               and not exists (select 1 from (select gastos_de_la_compra(${g.id}) as x
                                              union select gastos_de_la_compra(p.otro_id) from posible_compra_dividida(${g.id}) p) t
                               where not egreso_visible(${usuarioId}, t.x)) as puede`;
      if (!puede) return { ok: false as const, error: "no_resuelve_compra" as const };
      const [{ total }] = await tx<{ total: string }[]>`select total::text from revision_compra_dividida(${g.id})`;
      const [{ lote }] = await tx<{ lote: string }[]>`select gen_random_uuid() as lote`;
      for (const p of pend) {
        await tx`insert into compra_dividida_decision (lote, gasto_id, gasto_version, otro_id, otro_version, decision, motivo, total, por)
                 values (${lote}, ${g.id}, (select version from version_vigente_gasto(${g.id})), ${p.otro},
                         (select version from version_vigente_gasto(${p.otro})), ${d.decision}, ${motivo}, ${total}, ${usuarioId})`;
      }
      return { ok: true as const };
    });
  } catch (e) {
    if (e instanceof Error && "code" in e && (e.code === "40001" || e.code === "23514")) return { ok: false, error: "version" };
    throw e;
  }
}

async function faltantesDelPago(db: Sql | Tx, gastoId: string): Promise<FaltanteSugerido[]> {
  const filas = await db<(Omit<FaltanteSugerido, "decision"> & { d: "relacionado" | "sin_relacion" | null; motivo: string | null; por: string | null; en: Date | null })[]>`
    select f.clase, f.caso_id as "casoId", f.clave, f.importe::text as importe, f.registrado,
           x.decision as d, x.motivo, u.nombre as por, x.en
    from pago_gasto p cross join lateral faltantes_sugeridos(p.id) f
    left join relacion_gasto_diferencia x on x.pago_id = p.id and x.clase = f.clase and x.caso_id = f.caso_id
    left join usuario u on u.id = x.por
    where p.gasto_id = ${gastoId} order by f.registrado`;
  return filas.map(({ d, motivo, por, en, ...f }) => ({ ...f, decision: d ? { decision: d, motivo: motivo!, por: por!, en: en! } : null }));
}

/**
 * Dirección decide si un faltante sugerido está relacionado con el pago de un turno cerrado (1 dic 2026), con motivo.
 * Una decisión por faltante; no cambia importes, no cierra la diferencia ni toca su revisión. La base lo respalda.
 */
export async function relacionarDiferencia(
  sql: Sql, usuarioId: string, codigo: string, d: { clave: string; clase: string; caso: string; decision: string; motivo: string },
  { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  if ((d.clase !== "turno" && d.clase !== "retiro_esperado") || !esIdentificadorValido(d.caso)) return { ok: false, error: "relacion" };
  if (d.decision !== "relacionado" && d.decision !== "sin_relacion") return { ok: false, error: "relacion" };
  const motivo = texto(d.motivo);
  if (motivo.length < 5 || motivo.length > 300) return { ok: false, error: "motivo" };
  try {
    return await sql.begin(async (tx) => {
      const s = await sucursalDe(tx, usuarioId, codigo);
      if (!s) return { ok: false as const, error: "no_encontrada" as const };
      const [g] = await tx<{ id: string; paga: string; pago: string | null }[]>`
        select g.id, g.sucursal_paga_id as paga, (select p.id from pago_gasto p where p.gasto_id = g.id and p.turno_cerrado_id is not null) as pago
        from gasto g where g.clave = ${d.clave} and (g.sucursal_id = ${s.id} or g.sucursal_paga_id = ${s.id}) and egreso_visible(${usuarioId}, g.id)`;
      if (!g) return { ok: false as const, error: "no_encontrada" as const };
      const [{ direccion }] = await tx<{ direccion: boolean }[]>`
        select exists (select 1 from perfiles_en_sucursal(${usuarioId}, ${g.paga}) r where r = 'direccion')
               and tiene_permiso(${usuarioId}, 'gasto.consultar', ${g.paga}) as direccion`;
      if (!direccion) return { ok: false as const, error: "no_direccion" as const };
      if (!g.pago) return { ok: false as const, error: "relacion_no_aplica" as const };
      const f = (await faltantesDelPago(tx, g.id)).find((x) => x.clase === d.clase && x.casoId === d.caso);
      if (!f) return { ok: false as const, error: "relacion_no_aplica" as const };
      if (f.decision) return { ok: false as const, error: "ya_relacionado" as const };
      await tx`insert into relacion_gasto_diferencia (pago_id, clase, caso_id, decision, motivo, por)
               values (${g.pago}, ${d.clase}, ${d.caso}, ${d.decision}, ${motivo}, ${usuarioId})`;
      return { ok: true as const };
    });
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "23505") return { ok: false, error: "ya_relacionado" };
    throw e;
  }
}

/** Registra una solicitud con su versión 1 y su clave. Idempotente por la clave de envío del formulario. */
/**
 * Subcuenta restringida (8 dic 2026): solo la elige quien tiene acceso vigente a su cuenta en la sucursal beneficiada y
 * en la que paga (además de poder solicitar). La base lo exige también; esto da el mensaje.
 */
async function subcuentaSinAcceso(tx: Tx, usuarioId: string, categoria: string, sucursalId: string, pagaId: string) {
  const [x] = await tx<{ no: boolean }[]>`
    select exists (select 1 from categoria_gasto c join catalogo_cuenta cu on cu.id = c.cuenta_id
                   where c.clave = ${categoria} and cu.restringida
                     and not (acceso_restringido_en(${usuarioId}, cu.id, ${sucursalId}) and acceso_restringido_en(${usuarioId}, cu.id, ${pagaId}))) as no`;
  return x.no;
}
/**
 * Entregas nuevas de dinero (pago de la bolsa o el cajón, anticipo) para egresos restringidos: bloqueadas hasta que
 * exista su flujo (8 dic 2026). Registrar un pago en efectivo que ya se hizo no se bloquea (14:26).
 */
const gastoRestringido = async (tx: Tx, gastoId: string) => (await tx<{ si: boolean }[]>`select gasto_restringido(${gastoId}) as si`)[0].si;

export async function solicitarGasto(
  sql: Sql, usuarioId: string, codigo: string,
  d: CamposGasto & { pagaId: string; compraDe: string; envio: string;
       /** Algo más que se guarda en la misma operación (p. ej., el desglose completo de la compra). */
       alGuardar?: (tx: Tx, gastoId: string) => Promise<void> },
  { entorno }: { entorno: Entorno },
): Promise<{ ok: true; clave: string } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!esIdentificadorValido(d.envio)) return { ok: false, error: "repetida" };
  try {
    return await solicitarEnTransaccion(sql, usuarioId, codigo, d);
  } catch (e) {
    const x = errorDeDesglose(e);
    if (x) return { ok: false, error: x === "desglose_mezcla" || x === "desglose_aparte" || x === "varias_bloqueadas" ? x : x === "periodo_requerido" ? x : "categoria" };
    throw e;
  }
}

function solicitarEnTransaccion(sql: Sql, usuarioId: string, codigo: string, d: Parameters<typeof solicitarGasto>[3]) {
  return sql.begin(async (tx) => {
    const s = await sucursalDe(tx, usuarioId, codigo);
    if (!s) return { ok: false as const, error: "no_encontrada" as const };
    if (!s.solicitar) return { ok: false as const, error: "sin_permiso" as const };
    const [ya] = await tx<{ clave: string; solicitado_por: string }[]>`select clave, solicitado_por from gasto where clave_envio = ${d.envio}`;
    if (ya) return ya.solicitado_por === usuarioId ? { ok: true as const, clave: ya.clave } : { ok: false as const, error: "repetida" as const };
    const v = await validar(tx, d);
    if (!v.ok) return v;
    const pagaId = d.pagaId || s.id;
    if (!esIdentificadorValido(pagaId)) return { ok: false as const, error: "sucursal_paga" as const };
    const [paga] = await tx<{ ok: boolean }[]>`
      select tiene_permiso(${usuarioId}, 'gasto.solicitar', ${pagaId}) and tiene_permiso(${usuarioId}, 'sucursal.consultar', ${pagaId}) as ok`;
    if (!paga?.ok) return { ok: false as const, error: "sucursal_paga" as const };
    for (const cat of v.v.partidas?.map((p) => p.categoria) ?? [v.v.categoria]) {
      if (await subcuentaSinAcceso(tx, usuarioId, cat, s.id, pagaId)) return { ok: false as const, error: "categoria" as const };
    }
    let compraDe: string | null = null;
    if (d.compraDe) {
      if (!esIdentificadorValido(d.compraDe)) return { ok: false as const, error: "compra" as const };
      const [o] = await tx`select 1 from gasto where id = ${d.compraDe} and sucursal_id = ${s.id} and compra_de is null
                           and (${s.consultar} or solicitado_por = ${usuarioId})`;
      if (!o) return { ok: false as const, error: "compra" as const };
      compraDe = d.compraDe;
    }
    const [g] = await tx<{ id: string; clave: string }[]>`
      insert into gasto (sucursal_id, sucursal_paga_id, compra_de, solicitado_por, clave_envio, numero, clave)
      values (${s.id}, ${pagaId}, ${compraDe}, ${usuarioId}, ${d.envio}, 0, '')
      returning id, clave`;
    await tx`insert into gasto_version (gasto_id, version, concepto, categoria, importe, proveedor, nota, registrada_por)
             values (${g.id}, 1, ${v.v.concepto}, ${v.v.categoria}, ${v.v.importe}, ${v.v.proveedor}, ${v.v.nota}, ${usuarioId})`;
    await guardarPartidas(tx, g.id, 1, v.v);
    await d.alGuardar?.(tx, g.id);
    return { ok: true as const, clave: g.clave };
  });
}

/** Corrección de quien solicitó: una versión nueva con motivo; las anteriores se conservan. */
/**
 * Corrección que cambia quién puede consultar la solicitud (22 dic 2026, 11:42 y 23 dic, 15:36): el acceso lo da la
 * versión vigente, sin acumular las anteriores. Si alguien gana o pierde acceso, se muestra y se exige confirmación
 * expresa; si alguien lo gana, se advierte además que verá el historial y lo antes restringido. Sin confirmar no se guarda.
 */
class CorreccionSinConfirmar extends Error {
  constructor(readonly ganan: string[], readonly pierden: string[]) { super("confirmar acceso"); }
}
export async function corregirGasto(
  sql: Sql, usuarioId: string, codigo: string,
  d: CamposGasto & { clave: string; version: number; motivo: string; confirmoAcceso?: boolean },
  { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorGasto; ganan?: string[]; pierden?: string[] }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  try {
    return await corregirEnTransaccion(sql, usuarioId, codigo, d);
  } catch (e) {
    if (e instanceof CorreccionSinConfirmar) return { ok: false, error: "confirmar_acceso", ganan: e.ganan, pierden: e.pierden };
    const x = errorDeDesglose(e);
    if (x) return { ok: false, error: x === "desglose_mezcla" || x === "desglose_aparte" || x === "varias_bloqueadas" || x === "periodo_requerido" ? x : "categoria" };
    throw e;
  }
}

function corregirEnTransaccion(sql: Sql, usuarioId: string, codigo: string, d: CamposGasto & { clave: string; version: number; motivo: string; confirmoAcceso?: boolean }) {
  return sql.begin(async (tx) => {
    const s = await sucursalDe(tx, usuarioId, codigo);
    if (!s) return { ok: false as const, error: "no_encontrada" as const };
    const [g] = await tx<{ id: string; solicitado_por: string }[]>`
      select id, solicitado_por from gasto where clave = ${d.clave} and (sucursal_id = ${s.id} or sucursal_paga_id = ${s.id}) and egreso_visible(${usuarioId}, id) for update`;
    if (!g) return { ok: false as const, error: "no_encontrada" as const };
    if (g.solicitado_por !== usuarioId) return { ok: false as const, error: "sin_permiso" as const };
    if ((await tx`select 1 from pago_gasto where gasto_id = ${g.id}`).length) return { ok: false as const, error: "ya_pagado" as const };
    if ((await tx`select 1 from anticipo_gasto where gasto_id = ${g.id}`).length) return { ok: false as const, error: "con_anticipo" as const };
    if ((await tx`select 1 from anticipo_comprobado where excedente_gasto_id = ${g.id}`).length) return { ok: false as const, error: "excedente_anticipo" as const };
    const [u] = await tx<{ version: number; concepto: string; categoria: string; importe: string; proveedor: string | null; nota: string | null }[]>`
      select version, concepto, categoria, importe::text as importe, proveedor, nota from gasto_version where gasto_id = ${g.id} order by version desc limit 1`;
    if (u.version !== d.version) return { ok: false as const, error: "version" as const };
    const v = await validar(tx, d);
    if (!v.ok) return v;
    const [lugar] = await tx<{ sucursal_id: string; sucursal_paga_id: string }[]>`select sucursal_id, sucursal_paga_id from gasto where id = ${g.id}`;
    for (const cat of v.v.partidas?.map((p) => p.categoria) ?? [v.v.categoria]) {
      if (await subcuentaSinAcceso(tx, usuarioId, cat, lugar.sucursal_id, lugar.sucursal_paga_id)) return { ok: false as const, error: "categoria" as const };
    }
    const motivo = d.motivo.trim();
    if (motivo.length < 5 || motivo.length > 300) return { ok: false as const, error: "motivo" as const };
    // Sin cambio: mismos datos y mismas partidas (subcuenta, importe y periodo, en orden).
    const antes = (await partidasDe(tx, g.id, u.version)).map((p) => `${p.categoria}|${p.importe}|${p.desde ?? ""}|${p.hasta ?? ""}`).join(";");
    const ahora = (v.v.partidas ?? [{ categoria: v.v.categoria, importe: v.v.importe, periodo: v.v.periodo }])
      .map((p) => `${p.categoria}|${Number(p.importe).toFixed(2)}|${p.periodo?.desde ?? ""}|${p.periodo?.hasta ?? ""}`).join(";");
    if (v.v.concepto === u.concepto && v.v.categoria === u.categoria && v.v.importe === u.importe && v.v.proveedor === u.proveedor && v.v.nota === u.nota && antes === ahora) {
      return { ok: false as const, error: "sin_cambio" as const };
    }
    const antesAcceso = await consultan(tx, g.id);
    await tx`insert into gasto_version (gasto_id, version, concepto, categoria, importe, proveedor, nota, motivo, registrada_por)
             values (${g.id}, ${u.version + 1}, ${v.v.concepto}, ${v.v.categoria}, ${v.v.importe}, ${v.v.proveedor}, ${v.v.nota}, ${motivo}, ${usuarioId})`;
    await guardarPartidas(tx, g.id, u.version + 1, v.v);
    const despuesAcceso = await consultan(tx, g.id);
    const ganan = despuesAcceso.filter((x) => !antesAcceso.some((y) => y.id === x.id)).map((x) => x.nombre);
    const pierden = antesAcceso.filter((x) => !despuesAcceso.some((y) => y.id === x.id)).map((x) => x.nombre);
    if ((ganan.length || pierden.length) && !d.confirmoAcceso) throw new CorreccionSinConfirmar(ganan, pierden);
    return { ok: true as const };
  });
}

/**
 * Autorizar o rechazar la versión vigente. Se comprueba en el servidor (y la base lo respalda): facultad vigente en la
 * beneficiada y en la que paga, límites, separación, y que nadie haya decidido antes.
 */
export async function decidirGasto(
  sql: Sql, usuarioId: string, codigo: string,
  d: { clave: string; version: number; decision: string; motivo: string },
  { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  if (d.decision !== "autorizado" && d.decision !== "rechazado") return { ok: false, error: "decision" };
  const motivo = d.motivo.trim();
  if ((d.decision === "rechazado" || motivo) && (motivo.length < 5 || motivo.length > 300)) return { ok: false, error: "motivo" };
  try {
    return await sql.begin(async (tx) => {
      const s = await sucursalDe(tx, usuarioId, codigo);
      if (!s) return { ok: false as const, error: "no_encontrada" as const };
      const [g] = await tx<{ id: string; sucursal_id: string; sucursal_paga_id: string; solicitado_por: string }[]>`
        select id, sucursal_id, sucursal_paga_id, solicitado_por from gasto
        where clave = ${d.clave} and (sucursal_id = ${s.id} or sucursal_paga_id = ${s.id}) and egreso_visible(${usuarioId}, id) for update`;
      if (!g) return { ok: false as const, error: "no_encontrada" as const };
      const [v] = await tx<{ version: number; importe: string }[]>`
        select version, importe::text as importe from gasto_version where gasto_id = ${g.id} order by version desc limit 1`;
      if (v.version !== d.version) return { ok: false as const, error: "version" as const };
      const [{ impedimento }] = await tx<{ impedimento: Impedimento | "no_encontrado" | null }[]>`
        select impedimento_decision_gasto(${usuarioId}, ${g.id}) as impedimento`;
      if (impedimento === "no_encontrado") return { ok: false as const, error: "no_encontrada" as const };
      if (impedimento) return { ok: false as const, error: impedimento };
      if (d.decision === "autorizado") {
        const [{ pendiente }] = await tx<{ pendiente: boolean }[]>`select compra_dividida_pendiente(${g.id}) as pendiente`;
        if (pendiente) return { ok: false as const, error: "compra_dividida" as const };
      }
      const [f] = await tx<{ facultad_id: string; sin_limite: boolean; limite_monto: string | null; limite_diario: string | null }[]>`
        select facultad_id, sin_limite, limite_monto, limite_diario from facultad_gasto(${usuarioId}, ${g.sucursal_id})`;
      await tx`insert into decision_gasto (gasto_id, version, decision, importe, por, motivo, facultad_id, sin_limite, limite_monto, limite_diario)
               values (${g.id}, ${v.version}, ${d.decision}, ${v.importe}, ${usuarioId}, ${motivo || null}, ${f.facultad_id}, ${f.sin_limite},
                       ${f.limite_monto}, ${f.limite_diario})`;
      return { ok: true as const };
    });
  } catch (e) {
    // Dos personas decidieron al mismo tiempo: la base deja solo una decisión por versión.
    if (e instanceof Error && "code" in e && e.code === "23505") return { ok: false, error: "ya_decidido" };
    throw e;
  }
}

export type VistaBandeja = "nuevos" | "por_autorizar" | "tuyos" | "autorizados" | "rechazados" | "reembolsos" | "sin_autorizacion" | "todos";
export type Bandeja = {
  vista: VistaBandeja;
  cuentas: Record<VistaBandeja, number>;
  gastos: (GastoResumen & { codigo: string })[];
};

/**
 * Bandeja de seguimiento: todos los gastos de las sucursales donde la persona consulta gastos (Dirección: todas;
 * Gestión administrativa: las que se le asignen). «Tuyos por decidir» son los que esta persona puede decidir ahora.
 * Sin gasto.consultar en ninguna sucursal: null.
 */
export async function bandejaGastos(sql: Sql, usuarioId: string, vista: string): Promise<Bandeja | null> {
  const [{ alguna }] = await sql<{ alguna: boolean }[]>`
    select exists (select 1 from sucursal s where tiene_permiso(${usuarioId}, 'gasto.consultar', s.id)) as alguna`;
  if (!alguna) return null;
  const v: VistaBandeja = (["nuevos", "por_autorizar", "tuyos", "autorizados", "rechazados", "reembolsos", "sin_autorizacion", "todos"] as const).find((x) => x === vista) ?? "tuyos";
  const todos = await sql<(GastoResumen & { codigo: string })[]>`
    select r.*, s.codigo from (${RESUMEN(sql, usuarioId)}
      where (tiene_permiso(${usuarioId}, 'gasto.consultar', g.sucursal_id) or tiene_permiso(${usuarioId}, 'gasto.consultar', g.sucursal_paga_id))
        and egreso_visible(${usuarioId}, g.id)) r
    join gasto g2 on g2.id = r.id join sucursal s on s.id = g2.sucursal_id
    order by r."solicitadoEn" desc limit 500`;
  const filtro: Record<VistaBandeja, (g: GastoResumen) => boolean> = {
    nuevos: (g) => g.marca !== null,
    por_autorizar: (g) => g.estado === "por_autorizar",
    tuyos: (g) => g.estado === "por_autorizar" && g.impedimento === null,
    autorizados: (g) => g.estado === "autorizado",
    rechazados: (g) => g.estado === "rechazado",
    reembolsos: (g) => g.reembolso === "por_decidir" || g.reembolso === "presentado_de_nuevo",
    sin_autorizacion: (g) => g.autorizacionPrevia === "sin_autorizacion_previa" || g.autorizacionPrevia === "no_comprobada" || g.autorizacionPrevia === "pendiente",
    todos: () => true,
  };
  const cuentas = Object.fromEntries(Object.entries(filtro).map(([k, f]) => [k, todos.filter(f).length])) as Record<VistaBandeja, number>;
  return { vista: v, cuentas, gastos: todos.filter(filtro[v]) };
}

/**
 * Abrir el gasto quita la marca «Nuevo para ti» de esta persona (solo si le aplica). No cambia el gasto ni su historial.
 * Ver no es autorizar.
 */
export async function marcarVisto(sql: Sql, usuarioId: string, gastoId: string): Promise<void> {
  await sql`
    insert into gasto_visto (usuario_id, gasto_id)
    select ${usuarioId}, ${gastoId} where marca_nuevo_aplica(${usuarioId}, ${gastoId}) and egreso_visible(${usuarioId}, ${gastoId})
    on conflict (usuario_id, gasto_id) do update set visto_en = greatest(gasto_visto.visto_en, excluded.visto_en)`;
}

/** Cuántos gastos tienen la marca «Nuevo para ti» o «Actualizado» para esta persona (para el enlace del inicio). */
export async function nuevosParaTi(sql: Sql, usuarioId: string): Promise<number> {
  const [{ n }] = await sql<{ n: number }[]>`
    select count(*)::int as n from gasto g
    where (tiene_permiso(${usuarioId}, 'gasto.consultar', g.sucursal_id) or tiene_permiso(${usuarioId}, 'gasto.consultar', g.sucursal_paga_id))
      and egreso_visible(${usuarioId}, g.id) and marca_gasto(${usuarioId}, g.id) is not null`;
  return n;
}

/** Cuántos gastos de esa sucursal puede decidir ahora esta persona (para «Requiere tu acción»). */
export async function gastosPorDecidir(sql: Sql, usuarioId: string, sucursalId: string): Promise<number> {
  const [{ n }] = await sql<{ n: number }[]>`
    select count(*)::int as n from gasto g
    where (g.sucursal_id = ${sucursalId} or g.sucursal_paga_id = ${sucursalId})
      and exists (select 1 from facultad_otorgada f where f.usuario_id = ${usuarioId} and f.permiso = 'autorizacion.gasto' and f.revocada_en is null)
      and impedimento_decision_gasto(${usuarioId}, g.id) is null and egreso_visible(${usuarioId}, g.id)`;
  return n;
}



/**
 * Hora del pago declarada (opcional) en transferencia, tarjeta y dinero personal: «HH:MM». null si no se declaró;
 * false si no es válida o no aplica a ese origen.
 */
function leerHora(origen: string, hora = ""): string | null | false {
  const h = hora.trim();
  if (!h) return null;
  if (!["transferencia", "tarjeta", "dinero_personal"].includes(origen)) return false;
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(h) ? h : false;
}

/** La fecha y hora declaradas quedarían en el futuro (en la zona de la sucursal que paga). */
async function horaFutura(tx: Tx, sucursalId: string, fecha: string, hora: string | null): Promise<boolean> {
  if (!hora) return false;
  const [x] = await tx<{ futura: boolean }[]>`
    select ((${fecha}::date + ${hora}::time) at time zone s.zona_horaria) > now() as futura from sucursal s where s.id = ${sucursalId}`;
  return x.futura;
}

const TIPOS_COMPROBANTE = ["ticket", "nota", "factura"] as const;
export type DatosComprobante = { tipo: string; folio: string; motivoSin: string };

/** Valida el comprobante: ticket, nota o factura (folio opcional), o «sin comprobante» con motivo. Vacío: se agrega después. */
export function leerComprobante(c: DatosComprobante): { ok: true; v: { tipo: "ticket" | "nota" | "factura"; folio: string | null } | { sin: string } | null } | { ok: false; error: ErrorGasto } {
  if (!c.tipo) return { ok: true, v: null };
  if (c.tipo === "sin") {
    const m = texto(c.motivoSin);
    if (m.length < 5 || m.length > 300) return { ok: false, error: "motivo" };
    return { ok: true, v: { sin: m } };
  }
  const tipo = TIPOS_COMPROBANTE.find((t) => t === c.tipo);
  if (!tipo) return { ok: false, error: "comprobante" };
  const folio = texto(c.folio);
  if (folio.length > 60) return { ok: false, error: "folio" };
  return { ok: true, v: { tipo, folio: folio || null } };
}

async function guardarComprobante(tx: Tx, usuarioId: string, gastoId: string, v: { tipo: "ticket" | "nota" | "factura"; folio: string | null } | { sin: string }) {
  if ("sin" in v) await tx`insert into sin_comprobante_gasto (gasto_id, motivo, registrado_por) values (${gastoId}, ${v.sin}, ${usuarioId})`;
  else await tx`insert into comprobante_gasto (gasto_id, tipo, folio, registrado_por) values (${gastoId}, ${v.tipo}, ${v.folio}, ${usuarioId})`;
}

/**
 * Registra el pago de un gasto autorizado (y, si se da, su comprobante). Efectivo: la salida de la bolsa o el cajón del
 * turno abierto, una sola vez. Dinero personal: queda pendiente de reembolso (no sale de caja).
 */
export async function registrarPago(
  sql: Sql, usuarioId: string, codigo: string,
  d: { clave: string; version: number; origen: string; importe: string; aQuien: string; pagadoEl: string; cuenta: string; referencia: string; hora?: string; desglose?: DatosDesglose;
       /** Se compró algo distinto o adicional (21 dic 2026, 11:24): «Cambio en lo comprado · por revisar», aunque el total no aumente. */
       cambioDeclarado?: boolean } & DatosComprobante,
  { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  const origen = (Object.keys(NOMBRE_ORIGEN) as OrigenPago[]).find((o) => o === d.origen);
  if (!origen) return { ok: false, error: "origen" };
  const i = leerImporte(d.importe);
  if (!i.ok || Number(i.valor) <= 0) return { ok: false, error: "importe" };
  const aQuien = texto(d.aQuien);
  if (aQuien && (aQuien.length < 2 || aQuien.length > 120)) return { ok: false, error: "a_quien" };
  const efectivo = origen === "bolsa_visitas" || origen === "cajon_mensualidades";
  const cuenta = texto(d.cuenta);
  const referencia = texto(d.referencia);
  if (origen === "transferencia" || origen === "tarjeta") {
    if (cuenta.length < 2 || cuenta.length > 40 || /\d{4}/.test(cuenta)) return { ok: false, error: "cuenta" };
    if (referencia.length > 60 || (origen === "transferencia" && referencia.length < 3) || (referencia && referencia.length < 3)) return { ok: false, error: "referencia" };
  }
  if (!efectivo && !/^\d{4}-\d{2}-\d{2}$/.test(d.pagadoEl)) return { ok: false, error: "fecha" };
  const hora = leerHora(origen, d.hora);
  if (hora === false) return { ok: false, error: "hora" };
  const c = leerComprobante(d);
  if (!c.ok) return c;
  try {
    return await sql.begin(async (tx) => {
      const s = await sucursalDe(tx, usuarioId, codigo);
      if (!s) return { ok: false as const, error: "no_encontrada" as const };
      const [g] = await tx<{ id: string; sucursal_paga_id: string; ve: boolean }[]>`
        select id, sucursal_paga_id,
               solicitado_por = ${usuarioId} or tiene_permiso(${usuarioId}, 'gasto.consultar', sucursal_id)
                 or tiene_permiso(${usuarioId}, 'gasto.consultar', sucursal_paga_id) or tiene_permiso(${usuarioId}, 'gasto.pagar', sucursal_paga_id) as ve
        from gasto where clave = ${d.clave} and (sucursal_id = ${s.id} or sucursal_paga_id = ${s.id}) and egreso_visible(${usuarioId}, id) for update`;
      if (!g || !g.ve) return { ok: false as const, error: "no_encontrada" as const };
      const [v] = await tx<{ version: number }[]>`select version from gasto_version where gasto_id = ${g.id} order by version desc limit 1`;
      if (v.version !== d.version) return { ok: false as const, error: "version" as const };
      if ((await tx`select 1 from pago_gasto where gasto_id = ${g.id}`).length) return { ok: false as const, error: "ya_pagado" as const };
      if ((await tx`select 1 from anticipo_gasto where gasto_id = ${g.id}`).length) return { ok: false as const, error: "con_anticipo" as const };
      if (efectivo && await gastoRestringido(tx, g.id)) return { ok: false as const, error: "restringido_pendiente" as const };
      const op = await opcionesPago(tx, usuarioId, g.id);
      if (!op.autorizado) return { ok: false as const, error: "no_autorizado" as const };
      if (Number(i.valor) > Number(op.autorizado)) return { ok: false as const, error: "excede" as const };
      if (op.deAnticipo && (origen !== "dinero_personal" || !op.origenes.length)) return { ok: false as const, error: "excedente_anticipo" as const };
      if (!op.origenes.includes(origen)) {
        const [x] = await tx<{ autorizo: boolean; puede: boolean }[]>`
          select exists (select 1 from decision_gasto dd where dd.gasto_id = ${g.id} and dd.version = ${v.version} and dd.por = ${usuarioId}) as autorizo,
                 tiene_permiso(${usuarioId}, 'gasto.pagar', ${g.sucursal_paga_id}) as puede`;
        if (!x.puede) return { ok: false as const, error: "sin_permiso" as const };
        if (x.autorizo && !op.origenes.length) return { ok: false as const, error: "autorizo" as const };
        if (efectivo) {
          const [t] = await tx<{ id: string }[]>`select id from turno where sucursal_id = ${g.sucursal_paga_id} and cerrado_en is null`;
          if (!t) return { ok: false as const, error: "sin_turno" as const };
          if ((await tx`select 1 from entrega_turno where turno_id = ${t.id} and estado in ('pendiente', 'recuento')`).length) {
            return { ok: false as const, error: "entrega_en_curso" as const };
          }
          return { ok: false as const, error: "no_responsable" as const };
        }
        return { ok: false as const, error: "origen" as const };
      }
      let pagadoEl = d.pagadoEl;
      if (op.deAnticipo) {
        pagadoEl = op.deAnticipo.pagadoEl;
      } else if (efectivo) {
        const [h] = await tx<{ hoy: string }[]>`select to_char(dia_en_sucursal(${g.sucursal_paga_id}, now()), 'YYYY-MM-DD') as hoy`;
        pagadoEl = h.hoy;
      } else {
        const [f] = await tx<{ ok: boolean }[]>`
          select ${pagadoEl}::date between dia_en_sucursal(${g.sucursal_paga_id}, (select en from decision_gasto where gasto_id = ${g.id} and version = ${v.version}))
                                       and dia_en_sucursal(${g.sucursal_paga_id}, now()) as ok`;
        if (!f.ok) return { ok: false as const, error: "fecha" as const };
      }
      if (await horaFutura(tx, g.sucursal_paga_id, pagadoEl, hora)) return { ok: false as const, error: "hora" as const };
      // El excedente de un anticipo ya tiene su desglose (de la comprobación): no se captura otra vez.
      const desglose = op.deAnticipo ? { ok: true as const, v: await desgloseDelExcedente(tx, g.id, v.version) } : await leerDesglose(tx, g.id, v.version, i.valor, d.desglose);
      if (!desglose.ok) return desglose;
      const [p] = await tx<{ id: string }[]>`
        insert into pago_gasto (gasto_id, version, origen, importe, pagado_el, pagado_por, registrado_por, a_quien, cuenta, referencia, hora_declarada, desglose, cambio_declarado)
        values (${g.id}, ${v.version}, ${origen}, ${i.valor}, ${pagadoEl}, ${usuarioId}, ${usuarioId}, ${aQuien || null},
                ${origen === "transferencia" || origen === "tarjeta" ? cuenta : null}, ${referencia || null}, ${hora}, ${desglose.v.modo}, ${Boolean(d.cambioDeclarado) && !op.deAnticipo})
        returning id`;
      await guardarDesglose(tx, p.id, desglose.v);
      if (efectivo) {
        const [t] = await tx<{ id: string }[]>`select id from turno where sucursal_id = ${g.sucursal_paga_id} and cerrado_en is null for update`;
        const [r] = await tx<{ lugar_id: string }[]>`
          select r.lugar_id from responsable_lugar r join lugar_efectivo l on l.id = r.lugar_id
          where r.turno_id = ${t.id} and r.hasta is null and l.tipo = ${origen} and r.usuario_id = ${usuarioId}`;
        await tx`insert into movimiento_efectivo (lugar_id, turno_id, tipo, importe, pago_gasto_id, responsable_id, registrado_por)
                 values (${r.lugar_id}, ${t.id}, 'salida_pago_gasto', ${(-Number(i.valor)).toFixed(2)}, ${p.id}, ${usuarioId}, ${usuarioId})`;
      }
      if (c.v) await guardarComprobante(tx, usuarioId, g.id, c.v);
      return { ok: true as const };
    });
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "23505") return { ok: false, error: "ya_pagado" };
    const x = errorDeDesglose(e);
    if (x) return { ok: false, error: x };
    throw e;
  }
}

/** Agrega un comprobante después del pago (o registra «sin comprobante» con motivo, para revisión de Dirección). */
export async function registrarComprobante(
  sql: Sql, usuarioId: string, codigo: string, d: { clave: string } & DatosComprobante, { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  const c = leerComprobante(d);
  if (!c.ok) return c;
  if (!c.v) return { ok: false, error: "comprobante" };
  return sql.begin(async (tx) => {
    const s = await sucursalDe(tx, usuarioId, codigo);
    if (!s) return { ok: false as const, error: "no_encontrada" as const };
    const [g] = await tx<{ id: string; registrado_por: string | null; solicitado_por: string; sin: boolean }[]>`
      select g.id, p.registrado_por, g.solicitado_por,
             exists (select 1 from sin_comprobante_gasto x where x.gasto_id = g.id)
               and revision_al(g.id, 'comprobante', now()) is distinct from 'comprobante_pedido' as sin
      from gasto g left join pago_gasto p on p.gasto_id = g.id
      where g.clave = ${d.clave} and (g.sucursal_id = ${s.id} or g.sucursal_paga_id = ${s.id}) and egreso_visible(${usuarioId}, g.id) for update of g`;
    if (!g) return { ok: false as const, error: "no_encontrada" as const };
    if (!g.registrado_por) return { ok: false as const, error: "no_autorizado" as const };
    if (usuarioId !== g.registrado_por && usuarioId !== g.solicitado_por) return { ok: false as const, error: "sin_permiso" as const };
    if (g.sin) return { ok: false as const, error: "comprobante" as const };
    if (c.v && "sin" in c.v && (await tx`select 1 from comprobante_gasto where gasto_id = ${g.id}`).length) return { ok: false as const, error: "comprobante" as const };
    // Dirección pidió el comprobante: se registra uno de verdad, no otro «sin comprobante».
    if (c.v && "sin" in c.v && (await tx`select 1 from sin_comprobante_gasto where gasto_id = ${g.id}`).length) return { ok: false as const, error: "comprobante" as const };
    await guardarComprobante(tx, usuarioId, g.id, c.v!);
    return { ok: true as const };
  });
}

/**
 * Costó más de lo autorizado: se pide autorización por el excedente como parte de la misma compra (otra solicitud
 * ligada a la original, con su propia clave). Lo autorizado se paga aparte.
 */
export async function pedirExcedente(
  sql: Sql, usuarioId: string, codigo: string, d: { clave: string; importeReal: string; envio: string; desglose?: DatosDesglose }, { entorno }: { entorno: Entorno },
): Promise<{ ok: true; clave: string } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  const i = leerImporte(d.importeReal);
  if (!i.ok || Number(i.valor) <= 0) return { ok: false, error: "importe" };
  const [g] = await sql<{ id: string; raiz: string; codigo: string; paga: string; concepto: string; categoria: string; proveedor: string | null; autorizado: string | null; pagado: boolean }[]>`
    select g.id, coalesce(g.compra_de, g.id) as raiz, b.codigo, g.sucursal_paga_id as paga, v.concepto, v.categoria, v.proveedor,
           (select d.importe::text from decision_gasto d where d.gasto_id = g.id and d.version = v.version and d.decision = 'autorizado') as autorizado,
           exists (select 1 from pago_gasto p where p.gasto_id = g.id) or exists (select 1 from anticipo_gasto a where a.gasto_id = g.id) as pagado
    from gasto g join sucursal b on b.id = g.sucursal_id
    join lateral (select * from gasto_version x where x.gasto_id = g.id order by x.version desc limit 1) v on true
    where g.clave = ${d.clave} and egreso_visible(${usuarioId}, g.id)`;
  if (!g) return { ok: false, error: "no_encontrada" };
  if (!g.autorizado || g.pagado) return { ok: false, error: "no_autorizado" };
  const excedente = Math.round((Number(i.valor) - Number(g.autorizado)) * 100) / 100;
  if (excedente <= 0) return { ok: false, error: "no_excede" };
  // Con varias partidas (21 dic 2026, 10:31): desglose de la compra completa y, en cada línea, la parte del excedente,
  // que suma la diferencia exacta. El excedente se solicita con esas partidas y requiere su autorización antes de
  // entregar más dinero; el desglose completo se conserva para consultar la compra.
  const [{ version }] = await sql<{ version: number }[]>`select max(version)::int as version from gasto_version where gasto_id = ${g.id}`;
  const partidas = await partidasDe(sql, g.id, version);
  if (partidas.length > 1) {
    if (!d.desglose?.lineas.length) return { ok: false, error: "excedente_varias_partidas" };
    const r = await leerDesglose(sql, g.id, version, i.valor, d.desglose, excedente.toFixed(2));
    if (!r.ok) return r;
    const exc = partidasDelExcedente(partidas, r.v.lineas);
    return solicitarGasto(sql, usuarioId, g.codigo, {
      concepto: `Excedente de ${d.clave}: ${g.concepto}`.slice(0, 120), categoria: exc[0].categoria, importe: excedente.toFixed(2),
      periodoDesde: exc[0].periodo?.desde, periodoHasta: exc[0].periodo?.hasta,
      proveedor: g.proveedor ?? "", nota: `Costó ${i.valor}; autorizado ${g.autorizado}.`, pagaId: g.paga, compraDe: g.raiz, envio: d.envio,
      partidas: exc.length > 1 ? exc.map((e) => ({ categoria: e.categoria, importe: e.importe, periodoDesde: e.periodo?.desde, periodoHasta: e.periodo?.hasta })) : undefined,
      alGuardar: async (tx, excedenteId) => {
        for (const [n, l] of r.v.lineas.entries()) {
          const p = l.partida !== null ? partidas.find((x) => x.orden === l.partida)! : null;
          await tx`insert into linea_excedente_previo (excedente_gasto_id, orden, partida_orden, categoria, importe, excedente, periodo_desde, periodo_hasta, codigo, nombre, ruta)
                   values (${excedenteId}, ${n + 1}, ${l.partida}, ${p ? p.categoria : l.categoria}, ${l.importe}, ${l.excedente},
                           ${p ? p.desde : l.periodo?.desde ?? null}, ${p ? p.hasta : l.periodo?.hasta ?? null}, '', '', '')`;
        }
      },
    }, { entorno });
  }
  const r = await solicitarGasto(sql, usuarioId, g.codigo, {
    concepto: `Excedente de ${d.clave}: ${g.concepto}`.slice(0, 120), categoria: g.categoria, importe: excedente.toFixed(2),
    proveedor: g.proveedor ?? "", nota: `Costó ${i.valor}; autorizado ${g.autorizado}.`, pagaId: g.paga, compraDe: g.raiz, envio: d.envio,
  }, { entorno });
  return r;
}

/** Gastos autorizados sin pagar que esta persona puede pagar en efectivo ahora (responsable vigente con turno abierto). */
export async function gastosPorPagar(sql: Sql, usuarioId: string, sucursalId: string): Promise<number> {
  const [{ n }] = await sql<{ n: number }[]>`
    select count(*)::int as n from gasto g
    join lateral (select version from gasto_version x where x.gasto_id = g.id order by x.version desc limit 1) v on true
    join decision_gasto d on d.gasto_id = g.id and d.version = v.version and d.decision = 'autorizado'
    where g.sucursal_paga_id = ${sucursalId} and d.por <> ${usuarioId}
      and not exists (select 1 from pago_gasto p where p.gasto_id = g.id)
      and not exists (select 1 from anticipo_gasto a where a.gasto_id = g.id)
      and tiene_permiso(${usuarioId}, 'gasto.pagar', ${sucursalId}) and egreso_visible(${usuarioId}, g.id)
      and exists (select 1 from turno t join responsable_lugar r on r.turno_id = t.id and r.hasta is null
                  where t.sucursal_id = ${sucursalId} and t.cerrado_en is null and r.usuario_id = ${usuarioId})`;
  return n;
}

/*
 * Anticipos para compras (bloque 6, PR 6; acordado el 27 nov 2026; solo datos ficticios). La base lo respalda (0050).
 * - La responsable vigente de la bolsa o el cajón entrega, por lo autorizado, a otra persona de la sucursal que paga;
 *   sale de caja al entregarse. Quien lo recibe lo confirma desde su cuenta y queda a su cargo.
 * - Al regresar, quien lo recibió comprueba lo pagado al proveedor (fecha del pago, a quién, comprobante). Se registra el
 *   pago con origen «anticipo» por lo pagado con el anticipo, sin otra salida de caja.
 *   · Gastó menos: el cambio lo recibe la responsable vigente de ese lugar, por el importe exacto (entra a caja).
 *   · Necesitó más: el excedente es otra solicitud de la misma compra, por la diferencia, con su propia autorización y
 *     su propio pago. Lo pagado de la compra es la suma de sus pagos, cada uno una vez.
 */
const LUGARES: LugarAnticipo[] = ["bolsa_visitas", "cajon_mensualidades"];

/** Es responsable vigente de ese lugar en el turno abierto de la sucursal, sin entrega en curso. */
async function responsableVigente(db: Sql | Tx, usuarioId: string, sucursalId: string, lugar: LugarAnticipo): Promise<{ lugarId: string; turnoId: string } | false> {
  const [r] = await db<{ lugar_id: string; turno_id: string; entrega: boolean }[]>`
    select r.lugar_id, t.id as turno_id,
           exists (select 1 from entrega_turno e where e.turno_id = t.id and e.estado in ('pendiente', 'recuento')) as entrega
    from turno t join responsable_lugar r on r.turno_id = t.id and r.hasta is null join lugar_efectivo l on l.id = r.lugar_id
    where t.sucursal_id = ${sucursalId} and t.cerrado_en is null and l.tipo = ${lugar} and r.usuario_id = ${usuarioId}`;
  return r && !r.entrega ? { lugarId: r.lugar_id, turnoId: r.turno_id } : false;
}

/** De qué lugares y a quién puede esta persona entregar un anticipo ahora (null si no puede). */
export type OpcionesAnticipo = {
  lugares: LugarAnticipo[];
  /** `vencido`: clave del anticipo vencido a su cargo (no se le entrega otro). */
  personas: { id: string; nombre: string; vencido: string | null }[];
  /** Plazos vigentes de la sucursal que paga; null: sin configurar (no se entregan anticipos). */
  plazo: { horasComprobar: number; horasCambio: number } | null;
};
async function opcionesAnticipo(db: Sql | Tx, usuarioId: string, gastoId: string): Promise<OpcionesAnticipo | null> {
  const [g] = await db<{ paga: string; autorizado: string | null; por: string | null; libre: boolean }[]>`
    select g.sucursal_paga_id as paga, d.importe::text as autorizado, d.por,
           not exists (select 1 from pago_gasto p where p.gasto_id = g.id) and not exists (select 1 from anticipo_gasto a where a.gasto_id = g.id) as libre
    from gasto g
    join lateral (select version from gasto_version x where x.gasto_id = g.id order by x.version desc limit 1) v on true
    left join decision_gasto d on d.gasto_id = g.id and d.version = v.version and d.decision = 'autorizado'
    where g.id = ${gastoId}`;
  if (!g?.autorizado || !g.libre) return null;
  // El excedente de un anticipo ya se pagó al proveedor: no lleva otro anticipo.
  if ((await db`select 1 from anticipo_comprobado where excedente_gasto_id = ${gastoId}`).length) return null;
  const lugares: LugarAnticipo[] = [];
  for (const l of LUGARES) if (await responsableVigente(db, usuarioId, g.paga, l)) lugares.push(l);
  if (!lugares.length) return null;
  const personas = await db<{ id: string; nombre: string; vencido: string | null }[]>`
    select u.id, u.nombre,
           -- La clave solo si puede consultar ese gasto; si no, se dice que hay uno vencido sin revelar cuál (8 dic 2026).
           (select case when egreso_visible(${usuarioId}, g2.id) then g2.clave else 'un egreso restringido' end
            from anticipos_vencidos_de(u.id) x(id) join anticipo_gasto a on a.id = x.id join gasto g2 on g2.id = a.gasto_id
            order by egreso_visible(${usuarioId}, g2.id) desc, g2.clave limit 1) as vencido
    from usuario u
    where u.id <> ${usuarioId} and u.activo and tiene_permiso(u.id, 'gasto.pagar', ${g.paga})
      and (u.id <> ${g.por} or exists (select 1 from perfiles_en_sucursal(u.id, ${g.paga}) r where r = 'direccion'))
    order by u.nombre`;
  const [p] = await db<{ horas_comprobar: number; horas_cambio: number }[]>`select horas_comprobar, horas_cambio from plazo_anticipo_vigente(${g.paga})`;
  return personas.length ? { lugares, personas: [...personas], plazo: p ? { horasComprobar: p.horas_comprobar, horasCambio: p.horas_cambio } : null } : null;
}

async function gastoParaAnticipo(tx: Tx, usuarioId: string, codigo: string, clave: string) {
  const s = await sucursalDe(tx, usuarioId, codigo);
  if (!s) return null;
  const [g] = await tx<{ id: string; sucursal_id: string; sucursal_paga_id: string; compra_de: string | null }[]>`
    select id, sucursal_id, sucursal_paga_id, compra_de from gasto
    where clave = ${clave} and (sucursal_id = ${s.id} or sucursal_paga_id = ${s.id}) and egreso_visible(${usuarioId}, id) for update`;
  return g ?? null;
}

/** Entrega el anticipo (por lo autorizado) a otra persona de la sucursal que paga. Sale de caja una vez. */
export async function entregarAnticipo(
  sql: Sql, usuarioId: string, codigo: string, d: { clave: string; version: number; lugar: string; recibe: string },
  { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  const lugar = LUGARES.find((l) => l === d.lugar);
  if (!lugar) return { ok: false, error: "lugar" };
  if (!esIdentificadorValido(d.recibe)) return { ok: false, error: "recibe" };
  try {
    return await sql.begin(async (tx) => {
      const g = await gastoParaAnticipo(tx, usuarioId, codigo, d.clave);
      if (!g) return { ok: false as const, error: "no_encontrada" as const };
      const [v] = await tx<{ version: number }[]>`select version from gasto_version where gasto_id = ${g.id} order by version desc limit 1`;
      if (v.version !== d.version) return { ok: false as const, error: "version" as const };
      if ((await tx`select 1 from pago_gasto where gasto_id = ${g.id}`).length) return { ok: false as const, error: "ya_pagado" as const };
      if ((await tx`select 1 from anticipo_gasto where gasto_id = ${g.id}`).length) return { ok: false as const, error: "con_anticipo" as const };
      if (await gastoRestringido(tx, g.id)) return { ok: false as const, error: "restringido_pendiente" as const };
      const [a] = await tx<{ importe: string }[]>`
        select importe::text as importe from decision_gasto where gasto_id = ${g.id} and version = ${v.version} and decision = 'autorizado'`;
      if (!a) return { ok: false as const, error: "no_autorizado" as const };
      const r = await responsableVigente(tx, usuarioId, g.sucursal_paga_id, lugar);
      if (!r) return { ok: false as const, error: "no_responsable" as const };
      const op = await opcionesAnticipo(tx, usuarioId, g.id);
      if (!op?.personas.some((p) => p.id === d.recibe)) return { ok: false as const, error: "recibe" as const };
      // Plazos (5 dic 2026): sin plazos en la sucursal no se entrega; a quien tiene uno vencido, tampoco.
      if (!op.plazo) return { ok: false as const, error: "sin_plazo_anticipo" as const };
      if (op.personas.find((p) => p.id === d.recibe)!.vencido) return { ok: false as const, error: "anticipo_vencido" as const };
      const [n] = await tx<{ id: string }[]>`
        insert into anticipo_gasto (gasto_id, version, lugar, importe, entregado_por, recibe)
        values (${g.id}, ${v.version}, ${lugar}, ${a.importe}, ${usuarioId}, ${d.recibe}) returning id`;
      await tx`insert into movimiento_efectivo (lugar_id, turno_id, tipo, importe, anticipo_id, responsable_id, registrado_por)
               values (${r.lugarId}, ${r.turnoId}, 'salida_anticipo_gasto', ${(-Number(a.importe)).toFixed(2)}, ${n.id}, ${usuarioId}, ${usuarioId})`;
      return { ok: true as const };
    });
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "23505") return { ok: false, error: "con_anticipo" };
    throw e;
  }
}

/** Quien recibió el anticipo confirma, desde su cuenta, que lo tiene. Desde ahí queda a su cargo. */
export async function confirmarAnticipo(
  sql: Sql, usuarioId: string, codigo: string, d: { clave: string }, { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  return sql.begin(async (tx) => {
    const g = await gastoParaAnticipo(tx, usuarioId, codigo, d.clave);
    if (!g) return { ok: false as const, error: "no_encontrada" as const };
    return nucleoConfirmarAnticipo(tx, usuarioId, g.id);
  });
}
/** Parte común con «Mis obligaciones» (obligaciones.ts): quien lo recibió confirma que lo tiene. */
export async function nucleoConfirmarAnticipo(tx: Tx, usuarioId: string, gastoId: string): Promise<{ ok: true } | { ok: false; error: ErrorGasto }> {
  const [a] = await tx<{ id: string; recibe: string; recibido: boolean }[]>`
    select a.id, a.recibe, exists (select 1 from anticipo_recibido r where r.anticipo_id = a.id) as recibido
    from anticipo_gasto a where a.gasto_id = ${gastoId} for update`;
  if (!a) return { ok: false, error: "anticipo_estado" };
  if (a.recibe !== usuarioId) return { ok: false, error: "no_recibe" };
  if (a.recibido) return { ok: true };
  await tx`insert into anticipo_recibido (anticipo_id) values (${a.id})`;
  return { ok: true };
}

/**
 * Comprobación del anticipo por quien lo recibió: lo pagado al proveedor (y en qué fecha), a quién y su comprobante.
 * Registra el pago con origen «anticipo» por lo pagado con el anticipo. Si gastó más, pide en el mismo paso la
 * autorización por el excedente, como otra solicitud de la misma compra.
 */
export async function comprobarAnticipo(
  sql: Sql, usuarioId: string, codigo: string,
  d: { clave: string; gastado: string; pagadoEl: string; aQuien: string; envio: string; desglose?: DatosDesglose; cambioDeclarado?: boolean } & DatosComprobante,
  { entorno }: { entorno: Entorno },
): Promise<{ ok: true; cambio: string; excedente: string | null } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  const i = leerImporte(d.gastado);
  if (!i.ok || Number(i.valor) <= 0) return { ok: false, error: "importe" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.pagadoEl)) return { ok: false, error: "fecha" };
  const aQuien = texto(d.aQuien);
  if (aQuien && (aQuien.length < 2 || aQuien.length > 120)) return { ok: false, error: "a_quien" };
  const c = leerComprobante(d);
  if (!c.ok) return c;
  if (!c.v) return { ok: false, error: "comprobante" };
  if (!esIdentificadorValido(d.envio)) return { ok: false, error: "repetida" };
  try {
    return await sql.begin(async (tx) => {
      const g = await gastoParaAnticipo(tx, usuarioId, codigo, d.clave);
      if (!g) return { ok: false as const, error: "no_encontrada" as const };
      return nucleoComprobarAnticipo(tx, usuarioId, g, { ...d, gastado: i.valor, aQuien, comprobante: c.v!, excedente: { clave: d.clave }, cambioDeclarado: d.cambioDeclarado });
    });
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "23505") return { ok: false, error: "anticipo_estado" };
    const x = errorDeDesglose(e);
    if (x) return { ok: false, error: x };
    throw e;
  }
}
/**
 * Parte común con «Mis obligaciones» (obligaciones.ts). Si se gastó más que lo entregado, el excedente es otra
 * solicitud de la misma compra, de quien recibió el anticipo (8 dic 2026, 16:03, también sin acceso al egreso).
 */
export async function nucleoComprobarAnticipo(
  tx: Tx, usuarioId: string, g: { id: string; sucursal_id: string; sucursal_paga_id: string; compra_de: string | null },
  d: { gastado: string; pagadoEl: string; aQuien: string; envio: string; comprobante: { tipo: "ticket" | "nota" | "factura"; folio: string | null } | { sin: string };
       excedente: { clave: string }; desglose?: DatosDesglose;
       /** Sin acceso («Mis obligaciones», 21 dic 2026): lo que compró, sin subcuentas; queda por clasificar. */
       declaradas?: LineaDeclarada[]; cambioDeclarado?: boolean },
): Promise<{ ok: true; cambio: string; excedente: string | null } | { ok: false; error: ErrorGasto }> {
  const i = { valor: d.gastado };
  const aQuien = d.aQuien;
  const [a] = await tx<{ id: string; recibe: string; importe: string; version: number; en: Date; recibido: boolean; comprobado: boolean }[]>`
    select a.id, a.recibe, a.importe::text as importe, a.version, a.en,
           exists (select 1 from anticipo_recibido r where r.anticipo_id = a.id) as recibido,
           exists (select 1 from anticipo_comprobado k where k.anticipo_id = a.id) as comprobado
    from anticipo_gasto a where a.gasto_id = ${g.id} for update`;
  if (!a) return { ok: false as const, error: "anticipo_estado" as const };
  if (a.recibe !== usuarioId) return { ok: false as const, error: "no_recibe" as const };
  if (!a.recibido || a.comprobado) return { ok: false as const, error: "anticipo_estado" as const };
  const [f] = await tx<{ ok: boolean }[]>`
    select ${d.pagadoEl}::date between dia_en_sucursal(${g.sucursal_paga_id}, ${a.en}) and dia_en_sucursal(${g.sucursal_paga_id}, now()) as ok`;
  if (!f.ok) return { ok: false as const, error: "fecha" as const };
  const c100 = (v: string) => Math.round(Number(v) * 100);
  const gastado = c100(i.valor), entregado = c100(a.importe);
  const pagado = (Math.min(gastado, entregado) / 100).toFixed(2);
  const cambio = (Math.max(entregado - gastado, 0) / 100).toFixed(2);
  const excedente = (Math.max(gastado - entregado, 0) / 100).toFixed(2);
  let excedenteId: string | null = null;
  let excedenteClave: string | null = null;
  // Desglose real de lo comprobado (21 dic 2026, 10:31). Con varias partidas, de la compra completa: la parte del
  // excedente coincide con la diferencia exacta; el resto va al gasto original. Cada importe se suma una sola vez.
  const partidas = await partidasDe(tx, g.id, a.version);
  const varias = partidas.length > 1;
  let modo: DesgloseListo["modo"];
  let lineasOriginal: LineaLista[] = [];
  let lineasCompra: LineaLista[] | null = null;
  let declaradas: { descripcion: string; importe: string; excedente: string }[] | null = null;
  if (varias && d.declaradas) {
    declaradas = [];
    for (const l of d.declaradas) {
      const descripcion = texto(l.descripcion);
      if (!descripcion && !texto(l.importe)) continue;
      const im = leerImporte(l.importe);
      const ex = texto(l.excedente) ? leerImporte(l.excedente) : { ok: true as const, valor: "0.00" };
      if (descripcion.length < 2 || descripcion.length > 120 || !im.ok || Number(im.valor) <= 0) return { ok: false as const, error: "declarado" as const };
      if (!ex.ok || Number(ex.valor) < 0 || Number(ex.valor) > Number(im.valor)) return { ok: false as const, error: "desglose_excedente" as const };
      declaradas.push({ descripcion, importe: im.valor, excedente: ex.valor });
    }
    if (!declaradas.length || declaradas.length > 50) return { ok: false as const, error: "declarado" as const };
    if (declaradas.reduce((n, l) => n + c100(l.importe), 0) !== gastado) return { ok: false as const, error: "desglose_suma" as const };
    if (declaradas.reduce((n, l) => n + c100(l.excedente), 0) !== c100(excedente)) return { ok: false as const, error: "desglose_excedente" as const };
    modo = "por_clasificar";
  } else {
    const r = await leerDesglose(tx, g.id, a.version, varias ? i.valor : pagado, d.desglose, varias ? excedente : "0");
    if (!r.ok) return r;
    modo = r.v.modo;
    lineasOriginal = r.v.lineas;
    if (varias && gastado > entregado) {
      lineasCompra = r.v.lineas;
      lineasOriginal = sinExcedente(r.v.lineas);
    }
  }
  if (gastado > entregado) {
    const [ok] = await tx<{ ok: boolean }[]>`
      select tiene_permiso(${usuarioId}, 'gasto.solicitar', ${g.sucursal_id}) and tiene_permiso(${usuarioId}, 'gasto.solicitar', ${g.sucursal_paga_id}) as ok`;
    if (!ok.ok) return { ok: false as const, error: "sin_permiso" as const };
    const [v] = await tx<{ concepto: string; categoria: string; proveedor: string | null }[]>`
      select concepto, categoria, proveedor from gasto_version where gasto_id = ${g.id} and version = ${a.version}`;
    const [x] = await tx<{ id: string; clave: string }[]>`
      insert into gasto (sucursal_id, sucursal_paga_id, compra_de, solicitado_por, clave_envio, numero, clave)
      values (${g.sucursal_id}, ${g.sucursal_paga_id}, ${g.compra_de ?? g.id}, ${usuarioId}, ${d.envio}, 0, '')
      returning id, clave`;
    // Con el desglose de la compra: el excedente lleva solo su parte de cada línea (sus subcuentas reales). Sin acceso,
    // queda la subcuenta de la compra mientras se clasifica (el reporte lo muestra «por clasificar», no como real).
    const exc = lineasCompra ? partidasDelExcedente(partidas, lineasCompra) : null;
    await tx`insert into gasto_version (gasto_id, version, concepto, categoria, importe, proveedor, nota, registrada_por)
             values (${x.id}, 1, ${`Excedente de ${d.excedente.clave}: ${v.concepto}`.slice(0, 120)}, ${exc ? exc[0].categoria : v.categoria}, ${excedente}, ${v.proveedor},
                     ${`Anticipo entregado ${a.importe}; se pagó ${i.valor} al proveedor.`}, ${usuarioId})`;
    if (exc) {
      for (const [n, e] of exc.entries()) {
        await tx`insert into gasto_partida (gasto_id, version, orden, categoria, importe, periodo_desde, periodo_hasta, codigo, nombre, ruta)
                 values (${x.id}, 1, ${n + 1}, ${e.categoria}, ${e.importe}, ${e.periodo?.desde ?? null}, ${e.periodo?.hasta ?? null}, '', '', '')`;
      }
    } else {
      // El excedente cubre el mismo periodo que la compra original.
      const [po] = await tx<{ desde: string | null; hasta: string | null }[]>`
        select to_char(periodo_desde, 'YYYY-MM-DD') as desde, to_char(periodo_hasta, 'YYYY-MM-DD') as hasta
        from gasto_partida where gasto_id = ${g.id} and version = ${a.version} and orden = 1`;
      await partidaConPeriodo(tx, x.id, 1, { categoria: v.categoria, importe: excedente,
                                             periodo: po?.desde && po.hasta ? { desde: po.desde, hasta: po.hasta } : null });
    }
    excedenteId = x.id;
    excedenteClave = x.clave;
  }
  const [p] = await tx<{ id: string }[]>`
    insert into pago_gasto (gasto_id, version, origen, importe, pagado_el, pagado_por, registrado_por, a_quien, desglose, cambio_declarado)
    values (${g.id}, ${a.version}, 'anticipo', ${pagado}, ${d.pagadoEl}, ${usuarioId}, ${usuarioId}, ${aQuien || null}, ${modo}, ${Boolean(d.cambioDeclarado)}) returning id`;
  await guardarDesglose(tx, p.id, { lineas: lineasOriginal });
  await tx`insert into anticipo_comprobado (anticipo_id, gastado, cambio, excedente, pago_id, excedente_gasto_id)
           values (${a.id}, ${i.valor}, ${cambio}, ${excedente}, ${p.id}, ${excedenteId})`;
  // El desglose completo de la compra se conserva para consultarla.
  for (const [n, l] of (lineasCompra ?? []).entries()) {
    await tx`insert into linea_comprobada (anticipo_id, orden, importe, excedente, partida_orden, categoria, periodo_desde, periodo_hasta)
             values (${a.id}, ${n + 1}, ${l.importe}, ${l.excedente}, ${l.partida}, ${l.partida !== null ? partidas.find((x) => x.orden === l.partida)!.categoria : l.categoria},
                     ${l.periodo?.desde ?? null}, ${l.periodo?.hasta ?? null})`;
  }
  for (const [n, l] of (declaradas ?? []).entries()) {
    await tx`insert into linea_comprobada (anticipo_id, orden, descripcion, importe, excedente) values (${a.id}, ${n + 1}, ${l.descripcion}, ${l.importe}, ${l.excedente})`;
  }
  await guardarComprobante(tx, usuarioId, g.id, d.comprobante);
  return { ok: true as const, cambio, excedente: excedenteClave };
}

/** La responsable vigente del lugar del anticipo recibe el cambio, por el importe exacto (lo cuenta antes). */
export async function recibirCambioAnticipo(
  sql: Sql, usuarioId: string, codigo: string, d: { clave: string; importe: string }, { entorno }: { entorno: Entorno },
): Promise<{ ok: true; pendiente: string } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  const i = leerImporte(d.importe);
  if (!i.ok || Number(i.valor) <= 0) return { ok: false, error: "importe" };
  try {
    return await sql.begin(async (tx) => {
      const g = await gastoParaAnticipo(tx, usuarioId, codigo, d.clave);
      if (!g) return { ok: false as const, error: "no_encontrada" as const };
      return nucleoRecibirCambio(tx, usuarioId, g, i.valor, null);
    });
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "23505") return { ok: false, error: "anticipo_estado" };
    const x = errorDeDesglose(e);
    if (x) return { ok: false, error: x };
    throw e;
  }
}
/**
 * Parte común con «Mis obligaciones» (obligaciones.ts). Queda registrado quién entrega (quien recibió el anticipo) y
 * quién recibe (la responsable vigente). `envio`: el mismo envío repetido no registra otra entrada.
 */
export async function nucleoRecibirCambio(
  tx: Tx, usuarioId: string, g: { id: string; sucursal_paga_id: string }, importe: string, envio: string | null,
): Promise<{ ok: true; pendiente: string } | { ok: false; error: ErrorGasto }> {
  const i = { valor: importe };
  if (envio) {
    const [ya] = await tx<{ recibido_por: string; pendiente: string }[]>`
      select c.recibido_por, (k.cambio - (select coalesce(sum(x.importe), 0) from anticipo_cambio x where x.anticipo_id = c.anticipo_id))::numeric(12, 2)::text as pendiente
      from anticipo_cambio c join anticipo_comprobado k on k.anticipo_id = c.anticipo_id where c.clave_envio = ${envio}`;
    if (ya) return ya.recibido_por === usuarioId ? { ok: true, pendiente: ya.pendiente } : { ok: false, error: "repetida" };
  }
  const [a] = await tx<{ id: string; recibe: string; lugar: LugarAnticipo; pendiente: string | null }[]>`
    select a.id, a.recibe, a.lugar,
           (k.cambio - (select coalesce(sum(c.importe), 0) from anticipo_cambio c where c.anticipo_id = a.id))::numeric(12, 2)::text as pendiente
    from anticipo_gasto a left join anticipo_comprobado k on k.anticipo_id = a.id where a.gasto_id = ${g.id} for update of a`;
  if (!a || !a.pendiente || Number(a.pendiente) <= 0) return { ok: false as const, error: "anticipo_estado" as const };
  if (a.recibe === usuarioId) return { ok: false as const, error: "devuelve" as const };
  const r = await responsableVigente(tx, usuarioId, g.sucursal_paga_id, a.lugar);
  if (!r) return { ok: false as const, error: "no_responsable" as const };
  const c100 = (v: string) => Math.round(Number(v) * 100);
  if (c100(i.valor) > c100(a.pendiente)) return { ok: false as const, error: "cambio" as const };
  const [c] = await tx<{ id: string }[]>`
    insert into anticipo_cambio (anticipo_id, importe, recibido_por, entregado_por, clave_envio)
    values (${a.id}, ${i.valor}, ${usuarioId}, ${a.recibe}, ${envio}) returning id`;
  await tx`insert into movimiento_efectivo (lugar_id, turno_id, tipo, importe, anticipo_id, cambio_anticipo_id, responsable_id, registrado_por)
           values (${r.lugarId}, ${r.turnoId}, 'entrada_cambio_anticipo', ${i.valor}, ${a.id}, ${c.id}, ${usuarioId}, ${usuarioId})`;
  return { ok: true as const, pendiente: ((c100(a.pendiente) - c100(i.valor)) / 100).toFixed(2) };
}

/** Pendientes de anticipos de esta persona en la sucursal (para «Requiere tu acción»). */
export async function anticiposPendientes(sql: Sql, usuarioId: string, sucursalId: string): Promise<{ aTuCargo: number; cambioPorRecibir: number }> {
  const [r] = await sql<{ a_tu_cargo: number; cambio: number }[]>`
    select (count(*) filter (where a.recibe = ${usuarioId} and k.anticipo_id is null))::int as a_tu_cargo,
           (count(*) filter (where k.cambio > (select coalesce(sum(cc.importe), 0) from anticipo_cambio cc where cc.anticipo_id = a.id) and a.recibe <> ${usuarioId}
                             and exists (select 1 from turno t join responsable_lugar rl on rl.turno_id = t.id and rl.hasta is null
                                         join lugar_efectivo l on l.id = rl.lugar_id
                                         where t.sucursal_id = g.sucursal_paga_id and t.cerrado_en is null and l.tipo = a.lugar and rl.usuario_id = ${usuarioId})))::int as cambio
    from anticipo_gasto a join gasto g on g.id = a.gasto_id
    left join anticipo_comprobado k on k.anticipo_id = a.id
    where g.sucursal_paga_id = ${sucursalId} and egreso_visible(${usuarioId}, g.id)`;
  return { aTuCargo: r.a_tu_cargo, cambioPorRecibir: r.cambio };
}

/*
 * Reembolsos (bloque 6, PR 7; acordado el 27 nov 2026 en la maqueta; solo datos ficticios). La base lo respalda (0053).
 * - Lo pagado con dinero personal queda pendiente de reembolso. Registrar ese pago no autoriza el reembolso: lo decide
 *   Dirección desde su cuenta (perfil de Dirección en la sucursal que paga y facultad de gasto vigente).
 * - Autorizado, se paga una sola vez y por lo pagado: de la bolsa o el cajón (la responsable vigente, una salida
 *   «Reembolso» que baja el esperado) o por transferencia (Administración, Gestión administrativa o Dirección).
 *   Quien lo recibe no se lo paga a sí misma, y lo confirma desde su cuenta.
 * - No es un gasto nuevo: el gasto ya contó al pagarse con dinero personal.
 */
async function detalleReembolso(db: Sql | Tx, usuarioId: string, gastoId: string, estado: EstadoReembolso): Promise<ReembolsoDetalle> {
  const [r] = await db<{ pago: string; importe: string; beneficiario: string; pagado_el: string; origen: OrigenReembolso | null; rimporte: string | null;
                         rpor: string | null; cuenta: string | null; referencia: string | null; ren: Date | null; recibido: Date | null;
                         clave: string; concepto: string; compra_de: string | null; apor: string | null; aimporte: string | null; aen: Date | null;
                         de_anticipo: string | null; sin_motivo: string | null }[]>`
    select p.id as pago, p.importe::text as importe, b.nombre as beneficiario, to_char(p.pagado_el, 'YYYY-MM-DD') as pagado_el,
           r.origen, r.importe::text as rimporte, ru.nombre as rpor, r.cuenta, r.referencia, r.en as ren, rr.en as recibido,
           g.clave, v.concepto, o.clave as compra_de, au.nombre as apor, dg.importe::text as aimporte, dg.en as aen,
           (select case when egreso_visible(${usuarioId}, x.id) then x.clave end
            from anticipo_comprobado k join anticipo_gasto a on a.id = k.anticipo_id join gasto x on x.id = a.gasto_id
            where k.excedente_gasto_id = g.id) as de_anticipo,
           (select s.motivo from sin_comprobante_gasto s where s.gasto_id = g.id) as sin_motivo
    from pago_gasto p join usuario b on b.id = p.pagado_por join gasto g on g.id = p.gasto_id
    join gasto_version v on v.gasto_id = g.id and v.version = p.version
    left join gasto o on o.id = g.compra_de
    left join decision_gasto dg on dg.gasto_id = g.id and dg.version = p.version left join usuario au on au.id = dg.por
    left join reembolso_gasto r on r.pago_id = p.id left join usuario ru on ru.id = r.pagado_por
    left join reembolso_recibido rr on rr.reembolso_id = r.id
    where p.gasto_id = ${gastoId}`;
  const rondas = await db<ReembolsoDetalle["rondas"]>`
    select 'decision' as tipo, d.ronda, d.decision, u.nombre as por, d.motivo, d.sin_comprobante as "sinComprobante", d.en
    from decision_reembolso d join usuario u on u.id = d.por where d.pago_id = ${r.pago}
    union all
    select 'reenvio', x.ronda, null, u.nombre, x.nota, false, x.en from reenvio_reembolso x join usuario u on u.id = x.por where x.pago_id = ${r.pago}
    order by en`;
  const ultima = [...rondas].reverse().find((x) => x.tipo === "decision");
  const comprobantes = await db<{ tipo: string; folio: string | null }[]>`select tipo, folio from comprobante_gasto where gasto_id = ${gastoId} order by en`;
  return {
    estado, importe: r.importe, beneficiario: r.beneficiario,
    decision: ultima ? { decision: ultima.decision!, por: ultima.por, motivo: ultima.motivo, en: ultima.en, ronda: ultima.ronda, sinComprobante: ultima.sinComprobante } : null,
    rondas: [...rondas],
    revision: {
      clave: r.clave, concepto: r.concepto, compraDe: r.compra_de, autorizadoPor: r.apor, autorizadoImporte: r.aimporte, autorizadoEn: r.aen,
      pagadoEl: r.pagado_el, deAnticipo: r.de_anticipo, comprobantes: [...comprobantes], sinComprobanteMotivo: r.sin_motivo,
    },
    pago: r.origen ? { origen: r.origen, importe: r.rimporte!, pagadoPor: r.rpor!, cuenta: r.cuenta, referencia: r.referencia, en: r.ren! } : null,
    recibidoEn: r.recibido,
  };
}

type EstadoRonda = { pago: string; ronda: number; pendiente: boolean; autorizada: boolean; rechazada: boolean; reenviada: boolean };
/** La ronda vigente del reembolso de un pago: si hay una decisión pendiente (la primera, o después de presentarlo de nuevo). */
async function rondaReembolso(db: Sql | Tx, pagoId: string): Promise<EstadoRonda> {
  const [u] = await db<{ ronda: number | null; decision: string | null }[]>`
    select ronda, decision from decision_reembolso where pago_id = ${pagoId} order by ronda desc limit 1`;
  const ronda = (u?.ronda ?? 0) + 1;
  const reenviada = Boolean(u?.ronda) && (await db`select 1 from reenvio_reembolso where pago_id = ${pagoId} and ronda = ${ronda}`).length > 0;
  return {
    pago: pagoId, ronda, pendiente: !u?.ronda || (u.decision === "rechazado" && reenviada),
    autorizada: u?.decision === "autorizado", rechazada: u?.decision === "rechazado" && !reenviada, reenviada,
  };
}

/** Qué puede hacer esta persona con el reembolso de ese gasto ahora mismo (servidor; la base lo vuelve a comprobar). */
async function accionesReembolso(db: Sql | Tx, usuarioId: string, gastoId: string): Promise<{ decidir: boolean; origenes: OrigenReembolso[]; confirmar: boolean; presentar: boolean }> {
  const [o] = await db<{ pago: string; personal: boolean; pagado: boolean; recibido: boolean; beneficiario: boolean; direccion: boolean; puede: boolean; admin: boolean; paga: string }[]>`
    select p.id as pago, p.origen = 'dinero_personal' as personal,
           r.id is not null as pagado, exists (select 1 from reembolso_recibido x where x.reembolso_id = r.id) as recibido,
           p.pagado_por = ${usuarioId} as beneficiario,
           exists (select 1 from perfiles_en_sucursal(${usuarioId}, g.sucursal_paga_id) x where x = 'direccion')
             and exists (select 1 from facultad_gasto(${usuarioId}, g.sucursal_id)) and exists (select 1 from facultad_gasto(${usuarioId}, g.sucursal_paga_id)) as direccion,
           tiene_permiso(${usuarioId}, 'gasto.pagar', g.sucursal_paga_id) as puede,
           exists (select 1 from perfiles_en_sucursal(${usuarioId}, g.sucursal_paga_id) x where x in ('administracion', 'gestion_administrativa', 'direccion')) as admin,
           g.sucursal_paga_id as paga
    from gasto g join pago_gasto p on p.gasto_id = g.id left join reembolso_gasto r on r.pago_id = p.id
    where g.id = ${gastoId}`;
  if (!o?.personal) return { decidir: false, origenes: [], confirmar: false, presentar: false };
  const e = await rondaReembolso(db, o.pago);
  const origenes: OrigenReembolso[] = [];
  if (e.autorizada && !o.pagado && !o.beneficiario && o.puede) {
    for (const l of LUGARES) if (await responsableVigente(db, usuarioId, o.paga, l)) origenes.push(l);
    if (o.admin) origenes.push("transferencia");
  }
  return { decidir: e.pendiente && o.direccion, origenes, confirmar: o.pagado && !o.recibido && o.beneficiario, presentar: e.rechazada && o.beneficiario };
}

async function pagoPersonal(tx: Tx, usuarioId: string, codigo: string, clave: string) {
  const g = await gastoParaAnticipo(tx, usuarioId, codigo, clave);
  if (!g) return null;
  const [p] = await tx<{ id: string; origen: OrigenPago; importe: string; pagado_por: string }[]>`
    select id, origen, importe::text as importe, pagado_por from pago_gasto where gasto_id = ${g.id} for update`;
  return { g, p: p ?? null };
}

/**
 * Dirección autoriza o rechaza (con motivo) la ronda pendiente del reembolso. Si falta comprobante, queda señalado y
 * autorizar exige motivo expreso. No consume el acumulado diario: ese gasto ya se autorizó una vez.
 */
export async function decidirReembolso(
  sql: Sql, usuarioId: string, codigo: string, d: { clave: string; decision: string; motivo: string }, { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  if (d.decision !== "autorizado" && d.decision !== "rechazado") return { ok: false, error: "decision" };
  const motivo = texto(d.motivo);
  if ((d.decision === "rechazado" || motivo) && (motivo.length < 5 || motivo.length > 300)) return { ok: false, error: "motivo" };
  try {
    return await sql.begin(async (tx) => {
      const x = await pagoPersonal(tx, usuarioId, codigo, d.clave);
      if (!x) return { ok: false as const, error: "no_encontrada" as const };
      if (!x.p || x.p.origen !== "dinero_personal") return { ok: false as const, error: "sin_reembolso" as const };
      const e = await rondaReembolso(tx, x.p.id);
      if (!e.pendiente) return { ok: false as const, error: "reembolso_decidido" as const };
      const a = await accionesReembolso(tx, usuarioId, x.g.id);
      if (!a.decidir) return { ok: false as const, error: "no_direccion" as const };
      const sinComprobante = !(await tx`select 1 from comprobante_gasto where gasto_id = ${x.g.id}`).length;
      if (d.decision === "autorizado" && sinComprobante && !motivo) return { ok: false as const, error: "motivo_sin_comprobante" as const };
      await tx`insert into decision_reembolso (pago_id, ronda, decision, por, motivo, sin_comprobante)
               values (${x.p.id}, ${e.ronda}, ${d.decision}, ${usuarioId}, ${motivo || null}, ${sinComprobante})`;
      return { ok: true as const };
    });
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "23505") return { ok: false, error: "reembolso_decidido" };
    throw e;
  }
}

/**
 * Después de un rechazo, quien puso el dinero lo presenta de nuevo con lo que corrigió (por ejemplo, el comprobante que
 * faltaba). El rechazo anterior se conserva; queda un solo pendiente.
 */
export async function presentarReembolso(
  sql: Sql, usuarioId: string, codigo: string, d: { clave: string; nota: string }, { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  const nota = texto(d.nota);
  if (nota.length < 5 || nota.length > 300) return { ok: false, error: "nota" };
  try {
    return await sql.begin(async (tx) => {
      const x = await pagoPersonal(tx, usuarioId, codigo, d.clave);
      if (!x) return { ok: false as const, error: "no_encontrada" as const };
      if (!x.p || x.p.origen !== "dinero_personal") return { ok: false as const, error: "sin_reembolso" as const };
      if (x.p.pagado_por !== usuarioId) return { ok: false as const, error: "no_recibe" as const };
      const e = await rondaReembolso(tx, x.p.id);
      if (!e.rechazada) return { ok: false as const, error: "no_rechazado" as const };
      await tx`insert into reenvio_reembolso (pago_id, ronda, nota, por) values (${x.p.id}, ${e.ronda}, ${nota}, ${usuarioId})`;
      return { ok: true as const };
    });
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "23505") return { ok: false, error: "no_rechazado" };
    throw e;
  }
}

/** Paga el reembolso autorizado, completo y una sola vez (aunque falte confirmar). En efectivo, una salida del turno. */
export async function pagarReembolso(
  sql: Sql, usuarioId: string, codigo: string, d: { clave: string; origen: string; cuenta: string; referencia: string }, { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  const origen = (["bolsa_visitas", "cajon_mensualidades", "transferencia"] as const).find((o) => o === d.origen);
  if (!origen) return { ok: false, error: "origen" };
  const cuenta = texto(d.cuenta);
  const referencia = texto(d.referencia);
  if (origen === "transferencia") {
    if (cuenta.length < 2 || cuenta.length > 40 || /\d{4}/.test(cuenta)) return { ok: false, error: "cuenta" };
    if (referencia.length < 3 || referencia.length > 60) return { ok: false, error: "referencia" };
  }
  try {
    return await sql.begin(async (tx) => {
      const x = await pagoPersonal(tx, usuarioId, codigo, d.clave);
      if (!x) return { ok: false as const, error: "no_encontrada" as const };
      if (!x.p || x.p.origen !== "dinero_personal") return { ok: false as const, error: "sin_reembolso" as const };
      if ((await tx`select 1 from reembolso_gasto where pago_id = ${x.p.id}`).length) return { ok: false as const, error: "ya_reembolsado" as const };
      if (!(await rondaReembolso(tx, x.p.id)).autorizada) return { ok: false as const, error: "reembolso_no_autorizado" as const };
      if (x.p.pagado_por === usuarioId) return { ok: false as const, error: "propio_reembolso" as const };
      const a = await accionesReembolso(tx, usuarioId, x.g.id);
      if (!a.origenes.includes(origen)) {
        if (origen === "transferencia") return { ok: false as const, error: "origen" as const };
        const [t] = await tx<{ id: string }[]>`select id from turno where sucursal_id = ${x.g.sucursal_paga_id} and cerrado_en is null`;
        if (!t) return { ok: false as const, error: "sin_turno" as const };
        if ((await tx`select 1 from entrega_turno where turno_id = ${t.id} and estado in ('pendiente', 'recuento')`).length) {
          return { ok: false as const, error: "entrega_en_curso" as const };
        }
        return { ok: false as const, error: "no_responsable" as const };
      }
      const [r] = await tx<{ id: string }[]>`
        insert into reembolso_gasto (pago_id, origen, importe, pagado_por, cuenta, referencia)
        values (${x.p.id}, ${origen}, ${x.p.importe}, ${usuarioId}, ${origen === "transferencia" ? cuenta : null}, ${referencia || null}) returning id`;
      if (origen !== "transferencia") {
        const l = await responsableVigente(tx, usuarioId, x.g.sucursal_paga_id, origen);
        if (!l) return { ok: false as const, error: "no_responsable" as const };
        await tx`insert into movimiento_efectivo (lugar_id, turno_id, tipo, importe, reembolso_id, responsable_id, registrado_por)
                 values (${l.lugarId}, ${l.turnoId}, 'salida_reembolso_gasto', ${(-Number(x.p.importe)).toFixed(2)}, ${r.id}, ${usuarioId}, ${usuarioId})`;
      }
      return { ok: true as const };
    });
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "23505") return { ok: false, error: "ya_reembolsado" };
    throw e;
  }
}

/** Solo la cuenta de quien puso el dinero confirma que recibió el reembolso. */
export async function confirmarReembolso(
  sql: Sql, usuarioId: string, codigo: string, d: { clave: string }, { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CODIGO.test(codigo) || !CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  return sql.begin(async (tx) => {
    const x = await pagoPersonal(tx, usuarioId, codigo, d.clave);
    if (!x) return { ok: false as const, error: "no_encontrada" as const };
    return nucleoConfirmarReembolso(tx, usuarioId, x.p);
  });
}
/** Parte común con «Mis obligaciones» (obligaciones.ts): solo reconoce la recepción; no crea otro pago. */
export async function nucleoConfirmarReembolso(
  tx: Tx, usuarioId: string, p: { id: string; origen: OrigenPago; pagado_por: string } | null,
): Promise<{ ok: true } | { ok: false; error: ErrorGasto }> {
  if (!p || p.origen !== "dinero_personal") return { ok: false, error: "sin_reembolso" };
  const [r] = await tx<{ id: string; recibido: boolean }[]>`
    select r.id, exists (select 1 from reembolso_recibido x where x.reembolso_id = r.id) as recibido from reembolso_gasto r where r.pago_id = ${p.id}`;
  if (!r) return { ok: false, error: "reembolso_no_autorizado" };
  if (p.pagado_por !== usuarioId) return { ok: false, error: "no_recibe" };
  if (!r.recibido) await tx`insert into reembolso_recibido (reembolso_id, por) values (${r.id}, ${usuarioId})`;
  return { ok: true };
}

/** Pendientes de reembolsos de esta persona en la sucursal (para «Requiere tu acción»). */
export async function reembolsosPendientes(sql: Sql, usuarioId: string, sucursalId: string): Promise<{ porDecidir: number; porPagar: number; porConfirmar: number }> {
  const filas = await sql<{ id: string }[]>`
    select g.id from gasto g join pago_gasto p on p.gasto_id = g.id and p.origen = 'dinero_personal'
    where g.sucursal_paga_id = ${sucursalId} and egreso_visible(${usuarioId}, g.id)
      and not exists (select 1 from reembolso_gasto r join reembolso_recibido x on x.reembolso_id = r.id where r.pago_id = p.id)`;
  let porDecidir = 0, porPagar = 0, porConfirmar = 0;
  for (const f of filas) {
    const a = await accionesReembolso(sql, usuarioId, f.id);
    if (a.decidir) porDecidir++;
    if (a.origenes.length) porPagar++;
    if (a.confirmar) porConfirmar++;
  }
  return { porDecidir, porPagar, porConfirmar };
}

/*
 * Gastos ya pagados (bloque 6, PR 8; acordado el 27 nov 2026; solo datos ficticios). La base lo respalda (0055).
 * - Los registran Gestión administrativa, Encargados, Administración y Dirección (Recepción no: avisa a su Encargado),
 *   con quién pagó, de dónde salió el dinero, importe, fecha, motivo y comprobante (o «sin comprobante» con motivo).
 * - Registrar no es aprobar ni autorizar un reembolso: queda «Pagado sin autorización previa · por revisar · Dirección».
 * - Efectivo: solo de un turno ya cerrado (se conservan sus registros y no se descuenta del turno actual).
 */
export type TurnoOpcion = {
  id: string; abierto: Date;
  /** null: es el turno abierto (el efectivo sale ahora, una vez, y baja su esperado). */
  cerrado: Date | null;
  /** Responsables de cada lugar: en un turno cerrado, quienes lo fueron; en el abierto, quien lo es ahora. */
  responsables: { lugar: LugarAnticipo; usuarioId: string; nombre: string }[];
};
export type OpcionesGastoPagado = {
  /** Sucursales que pueden pagar (con el permiso para registrar gastos ya pagados); la beneficiada es esta. */
  sucursalesPaga: SucursalOpcion[];
  pagaId: string;
  origenes: OrigenPago[];
  personas: { id: string; nombre: string }[];
  turnos: TurnoOpcion[];
  hoy: string;
};

/**
 * Qué puede registrar esta persona como ya pagado para la sucursal beneficiada, pagado por `pagaId` (por omisión, la
 * misma). null si no puede registrar gastos ya pagados en la beneficiada.
 */
export async function opcionesGastoPagado(db: Sql | Tx, usuarioId: string, sucursalId: string, pagaId = ""): Promise<OpcionesGastoPagado | null> {
  const [b] = await db<{ puede: boolean }[]>`select tiene_permiso(${usuarioId}, 'gasto.registrar_pagado', ${sucursalId}) as puede`;
  if (!b.puede) return null;
  const sucursalesPaga = await db<SucursalOpcion[]>`
    select id, codigo, nombre from sucursal x
    where tiene_permiso(${usuarioId}, 'gasto.registrar_pagado', x.id) and tiene_permiso(${usuarioId}, 'sucursal.consultar', x.id)
    order by x.id <> ${sucursalId}, nombre limit 300`;
  const paga = sucursalesPaga.find((x) => x.id === pagaId)?.id ?? sucursalId;
  const [p] = await db<{ admin: boolean; hoy: string }[]>`
    select exists (select 1 from perfiles_en_sucursal(${usuarioId}, ${paga}) r where r in ('administracion', 'gestion_administrativa', 'direccion')) as admin,
           to_char(dia_en_sucursal(${paga}, now()), 'YYYY-MM-DD') as hoy`;
  const personas = await db<{ id: string; nombre: string }[]>`
    select u.id, u.nombre from usuario u
    where tiene_permiso(u.id, 'sucursal.consultar', ${paga}) and tiene_permiso(u.id, 'gasto.solicitar', ${paga})
    order by u.id <> ${usuarioId}, u.nombre limit 200`;
  const filas = await db<{ id: string; abierto: Date; cerrado: Date | null; lugar: LugarAnticipo; usuario_id: string; nombre: string }[]>`
    select t.id, t.abierto_en as abierto, t.cerrado_en as cerrado, l.tipo as lugar, r.usuario_id, u.nombre
    from turno t join responsable_lugar r on r.turno_id = t.id join lugar_efectivo l on l.id = r.lugar_id join usuario u on u.id = r.usuario_id
    where t.sucursal_id = ${paga} and (t.cerrado_en is null and r.hasta is null or t.cerrado_en > now() - interval '30 days')
    order by t.cerrado_en is not null, t.abierto_en desc, l.tipo, r.desde`;
  const turnos: TurnoOpcion[] = [];
  for (const f of filas) {
    let t = turnos.find((x) => x.id === f.id);
    if (!t) turnos.push(t = { id: f.id, abierto: f.abierto, cerrado: f.cerrado, responsables: [] });
    t.responsables.push({ lugar: f.lugar, usuarioId: f.usuario_id, nombre: f.nombre });
  }
  const origenes: OrigenPago[] = [];
  if (turnos.length) origenes.push("bolsa_visitas", "cajon_mensualidades");
  if (p.admin) origenes.push("transferencia");
  origenes.push("tarjeta", "dinero_personal");
  return { sucursalesPaga: [...sucursalesPaga], pagaId: paga, origenes, personas: [...personas], turnos: turnos.slice(0, 40), hoy: p.hoy };
}

/**
 * Registra un gasto que ya se pagó, con su pago (posterior) y su comprobante. Idempotente por la clave de envío.
 * Efectivo del turno abierto: una sola salida en ese turno (baja el esperado una vez). De un turno cerrado: sin salida.
 */
export async function registrarGastoPagado(
  sql: Sql, usuarioId: string, codigo: string,
  d: CamposGasto & DatosComprobante & {
    envio: string; pagaId: string; origen: string; pagadoPor: string; pagadoEl: string; turno: string; aQuien: string; cuenta: string;
    referencia: string; motivoPagado: string; hora?: string;
  },
  { entorno }: { entorno: Entorno },
): Promise<{ ok: true; clave: string } | { ok: false; error: ErrorGasto }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!esIdentificadorValido(d.envio)) return { ok: false, error: "repetida" };
  if (d.pagaId && !esIdentificadorValido(d.pagaId)) return { ok: false, error: "sucursal_paga" };
  const origen = (["bolsa_visitas", "cajon_mensualidades", "transferencia", "tarjeta", "dinero_personal"] as const).find((o) => o === d.origen);
  if (!origen) return { ok: false, error: "origen" };
  const efectivo = origen === "bolsa_visitas" || origen === "cajon_mensualidades";
  if (!esIdentificadorValido(d.pagadoPor)) return { ok: false, error: "pagado_por" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.pagadoEl)) return { ok: false, error: "fecha" };
  if (efectivo && !esIdentificadorValido(d.turno)) return { ok: false, error: "turno" };
  const hora = leerHora(origen, d.hora);
  if (hora === false) return { ok: false, error: "hora" };
  const aQuien = texto(d.aQuien);
  if (aQuien && (aQuien.length < 2 || aQuien.length > 120)) return { ok: false, error: "a_quien" };
  const cuenta = texto(d.cuenta);
  const referencia = texto(d.referencia);
  if (origen === "transferencia" || origen === "tarjeta") {
    if (cuenta.length < 2 || cuenta.length > 40 || /\d{4}/.test(cuenta)) return { ok: false, error: "cuenta" };
    if (referencia.length > 60 || (origen === "transferencia" && referencia.length < 3) || (referencia && referencia.length < 3)) return { ok: false, error: "referencia" };
  }
  const motivo = texto(d.motivoPagado);
  if (motivo.length < 5 || motivo.length > 300) return { ok: false, error: "motivo_ya_pagado" };
  const c = leerComprobante(d);
  if (!c.ok) return c;
  if (!c.v) return { ok: false, error: "comprobante" };
  try {
    return await sql.begin(async (tx) => {
      const s = await sucursalDe(tx, usuarioId, codigo);
      if (!s) return { ok: false as const, error: "no_encontrada" as const };
      const [ya] = await tx<{ clave: string; solicitado_por: string }[]>`select clave, solicitado_por from gasto where clave_envio = ${d.envio}`;
      if (ya) return ya.solicitado_por === usuarioId ? { ok: true as const, clave: ya.clave } : { ok: false as const, error: "repetida" as const };
      const op = await opcionesGastoPagado(tx, usuarioId, s.id, d.pagaId);
      if (!op) return { ok: false as const, error: "sin_permiso" as const };
      if (d.pagaId && op.pagaId !== d.pagaId) return { ok: false as const, error: "sucursal_paga" as const };
      const paga = op.pagaId;
      const v = await validar(tx, d);
      if (!v.ok) return v;
      for (const cat of v.v.partidas?.map((p) => p.categoria) ?? [v.v.categoria]) {
        if (await subcuentaSinAcceso(tx, usuarioId, cat, s.id, paga)) return { ok: false as const, error: "categoria" as const };
      }
      if (!op.origenes.includes(origen)) return { ok: false as const, error: efectivo ? "turno" as const : "origen" as const };
      if (!op.personas.some((p) => p.id === d.pagadoPor)) return { ok: false as const, error: "pagado_por" as const };
      if (d.pagadoEl > op.hoy) return { ok: false as const, error: "fecha" as const };
      if (await horaFutura(tx, paga, d.pagadoEl, hora)) return { ok: false as const, error: "hora" as const };
      let turnoCerrado: string | null = null;
      let salida: { turnoId: string; lugarId: string; responsableId: string } | null = null;
      if (efectivo) {
        const [t] = await tx<{ id: string; cerrado: boolean; dentro: boolean; fue_responsable: boolean; lugar_id: string; vigente: string | null; entrega: boolean }[]>`
          select t.id, t.cerrado_en is not null as cerrado, l.id as lugar_id,
                 ${d.pagadoEl}::date between dia_en_sucursal(t.sucursal_id, t.abierto_en) and dia_en_sucursal(t.sucursal_id, coalesce(t.cerrado_en, now())) as dentro,
                 exists (select 1 from responsable_lugar r where r.turno_id = t.id and r.lugar_id = l.id and r.usuario_id = ${d.pagadoPor}) as fue_responsable,
                 (select r.usuario_id from responsable_lugar r where r.turno_id = t.id and r.lugar_id = l.id and r.hasta is null) as vigente,
                 exists (select 1 from entrega_turno e where e.turno_id = t.id and e.estado in ('pendiente', 'recuento')) as entrega
          from turno t join lugar_efectivo l on l.sucursal_id = t.sucursal_id and l.tipo = ${origen}
          where t.id = ${d.turno} and t.sucursal_id = ${paga} for update of t`;
        if (!t) return { ok: false as const, error: "turno" as const };
        if (!t.dentro) return { ok: false as const, error: "fecha" as const };
        if (t.cerrado) {
          if (!t.fue_responsable) return { ok: false as const, error: "pagado_por" as const };
          turnoCerrado = t.id;
        } else {
          if (!t.vigente) return { ok: false as const, error: "no_responsable" as const };
          if (t.entrega) return { ok: false as const, error: "entrega_en_curso" as const };
          salida = { turnoId: t.id, lugarId: t.lugar_id, responsableId: t.vigente };
        }
      }
      const [g] = await tx<{ id: string; clave: string }[]>`
        insert into gasto (sucursal_id, sucursal_paga_id, compra_de, solicitado_por, clave_envio, numero, clave)
        values (${s.id}, ${paga}, null, ${usuarioId}, ${d.envio}, 0, '') returning id, clave`;
      await tx`insert into gasto_version (gasto_id, version, concepto, categoria, importe, proveedor, nota, registrada_por)
               values (${g.id}, 1, ${v.v.concepto}, ${v.v.categoria}, ${v.v.importe}, ${v.v.proveedor}, ${v.v.nota}, ${usuarioId})`;
      await guardarPartidas(tx, g.id, 1, v.v);
      await tx`insert into gasto_ya_pagado (gasto_id, motivo, registrado_por) values (${g.id}, ${motivo}, ${usuarioId})`;
      const [pago] = await tx<{ id: string }[]>`
        insert into pago_gasto (gasto_id, version, origen, importe, pagado_el, pagado_por, registrado_por, a_quien, cuenta, referencia, posterior, turno_cerrado_id, hora_declarada, desglose)
        values (${g.id}, 1, ${origen}, ${v.v.importe}, ${d.pagadoEl}, ${d.pagadoPor}, ${usuarioId}, ${aQuien || v.v.proveedor},
                ${origen === "transferencia" || origen === "tarjeta" ? cuenta : null}, ${referencia || null}, true, ${turnoCerrado}, ${hora}, ${v.v.partidas ? "igual_al_registrado" : "unica_partida"})
        returning id`;
      // Ya pagado: lo registrado es lo real; con varias partidas, el desglose del pago es igual a ellas.
      if (v.v.partidas) {
        await guardarDesglose(tx, pago.id, { lineas: v.v.partidas.map((_, n) => ({ partida: n + 1, categoria: null, importe: v.v.partidas![n].importe, periodo: null, excedente: "0" })) });
      }
      if (salida) {
        await tx`insert into movimiento_efectivo (lugar_id, turno_id, tipo, importe, pago_gasto_id, responsable_id, registrado_por)
                 values (${salida.lugarId}, ${salida.turnoId}, 'salida_pago_gasto', ${(-Number(v.v.importe)).toFixed(2)}, ${pago.id}, ${salida.responsableId}, ${usuarioId})`;
      }
      await guardarComprobante(tx, usuarioId, g.id, c.v!);
      return { ok: true as const, clave: g.clave };
    });
  } catch (e) {
    const x = errorDeDesglose(e);
    if (x) return { ok: false, error: x === "desglose_mezcla" || x === "desglose_aparte" || x === "varias_bloqueadas" || x === "periodo_requerido" ? x : "categoria" };
    if (e instanceof Error && "code" in e && e.code === "23505") return { ok: false, error: "repetida" };
    throw e;
  }
}

/** Pagos de gastos registrados después del cierre de este turno: no cambian sus importes (solo se muestran aparte). */
export async function pagosPosterioresDelTurno(sql: Sql, turnoId: string): Promise<{ clave: string; origen: OrigenPago; importe: string; pagadoEl: string; pagadoPor: string; registradoEn: Date }[]> {
  return [...await sql<{ clave: string; origen: OrigenPago; importe: string; pagadoEl: string; pagadoPor: string; registradoEn: Date }[]>`
    select g.clave, p.origen, p.importe::text as importe, to_char(p.pagado_el, 'YYYY-MM-DD') as "pagadoEl", u.nombre as "pagadoPor", p.en as "registradoEn"
    from pago_gasto p join gasto g on g.id = p.gasto_id join usuario u on u.id = p.pagado_por
    where p.turno_cerrado_id = ${turnoId} order by p.en`];
}

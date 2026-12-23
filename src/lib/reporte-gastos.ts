import type postgres from "postgres";
import {
  NOMBRE_AUTORIZACION_PREVIA, NOMBRE_ORIGEN, NOMBRE_REEMBOLSO, REVISION_CIERRA, textoComprobacion, textoRevisionAutorizacion,
  type AutorizacionPrevia, type Comprobacion, type EstadoReembolso, type LugarAnticipo, type OrigenPago, type ResultadoRevision,
} from "@/lib/datos-gasto";
import { hastaElCorte } from "@/lib/reporte-caja";
import { periodo } from "@/lib/reporte-visitas";

/**
 * Reporte de gastos (bloque 6, PR 9; acordado el 27 y 28 nov 2026; solo datos ficticios).
 *
 * - Periodo por la fecha del pago al proveedor (en anticipos, la del pago al proveedor; la entrega y la comprobación se
 *   conservan aparte). También se muestra la fecha y hora del registro. Nada registrado después del corte aparece:
 *   pagos, autorizaciones, comprobantes, anticipos y reembolsos se toman como estaban al corte.
 * - Cada gasto se suma una sola vez, por lo pagado, aunque tenga varios pendientes. Anticipo y reembolso son pasos del
 *   mismo dinero, no gastos nuevos.
 * - Gastos sigue a la sucursal beneficiada (a la que se carga); Caja, a la que paga (en el reporte de caja).
 * - Por autorizar, autorizados sin pagar, anticipos por comprobar, cambio por devolver y rechazados van aparte: no se
 *   suman al total gastado. Cada partida de «Aparte» se lista con su clave, concepto, importe y estado al corte (1 dic
 *   2026), y en la descarga con detalle lleva también su historial hasta el corte.
 * - Visibilidad: quien consulta gastos en la sucursal beneficiada (Dirección, todas; Gestión administrativa, su
 *   alcance; Encargado y Administración, sus sucursales). Recepción no consulta gastos: ve los de su turno en el turno.
 * - Las fotos no van en los archivos: se indica cuántas hay y la clave para consultarlas en la plataforma.
 */
type Sql = postgres.Sql;
type Tx = postgres.TransactionSql;

const cent = (v: string | null | undefined) => (v === null || v === undefined ? 0 : Math.round(Number(v) * 100));
const pesos = (c: number) => (c / 100).toFixed(2);
const fechaCorta = (d: Date) => new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", dateStyle: "medium", timeStyle: "short" }).format(d);

/** Grupo del resumen por estado: un gasto en uno solo (el primero que le aplica), aunque tenga varios pendientes. */
/**
 * Leyenda fija de los reportes de gastos (8 dic 2026): aparece siempre, haya o no egresos restringidos, para no revelar
 * que existen. Lo restringido que la persona no puede consultar no se cuenta ni se detalla.
 */
export const LEYENDA_RESTRINGIDOS = "No incluye egresos de acceso restringido";

export type GrupoEstado = "sin_autorizacion" | "reembolso" | "comprobante" | "comprobado";
export const NOMBRE_GRUPO: Record<GrupoEstado, string> = {
  sin_autorizacion: "Pagado sin autorización previa o no comprobada",
  reembolso: "Pagado · reembolso pendiente",
  comprobante: "Pagado · por comprobar o sin comprobante",
  comprobado: "Pagado · comprobante declarado · sin archivo",
};
export type Vista = "estado" | "sucursal" | "lugar" | "autorizo" | "origen" | "categoria";
export const NOMBRE_VISTA: Record<Vista, string> = {
  estado: "Por estado", sucursal: "Por sucursal", lugar: "Por lugar de efectivo", autorizo: "Por quién autorizó", origen: "Por origen del dinero", categoria: "Por categoría",
};
export const VISTAS = Object.keys(NOMBRE_VISTA) as Vista[];

/** Una línea del desglose: real (lo pagado) o solicitado (en «Aparte»). `nueva`: no estaba en lo solicitado. */
export type LineaReporte = {
  codigo: string; nombre: string; ruta: string; importe: string; periodo: { desde: string; hasta: string } | null; nueva: boolean;
  /** Lo solicitado en su partida (21 dic 2026, 10:31): se muestra la variación; no es por sí sola un cambio en lo comprado. */
  solicitado?: string | null;
  /** Reclasificada por Dirección hasta el corte (22 dic 2026): la subcuenta es la vigente entonces; el importe no cambia. */
  reclasificada?: boolean;
  orden?: number;
};

const textoLinea = (l: Pick<LineaReporte, "codigo" | "ruta" | "periodo" | "reclasificada">) =>
  `${l.codigo} · ${l.ruta}` + (l.periodo ? ` · periodo ${l.periodo.desde} a ${l.periodo.hasta}` : "") + (l.reclasificada ? " (reclasificada)" : "");

/**
 * Clasificación histórica de una fila, igual que en el detalle del gasto: código · ruta (y el periodo, si tiene). Con
 * varias líneas (21 dic 2026), cada una con su importe; la que no estaba en lo solicitado lo dice.
 */
export const POR_CLASIFICAR = "Desglose por clasificar";
const variacion = (l: LineaReporte) => {
  if (!l.solicitado || l.solicitado === l.importe) return "";
  const v = Math.round(Number(l.importe) * 100) - Math.round(Number(l.solicitado) * 100);
  return ` (solicitado $${l.solicitado}; ${v > 0 ? "+" : "−"}$${(Math.abs(v) / 100).toFixed(2)})`;
};
export function clasificacion(f: { categoria: string; subcuentaCodigo: string | null; ruta: string | null; periodo: { desde: string; hasta: string } | null; desglose?: LineaReporte[];
                                   porClasificar?: boolean }) {
  if (f.porClasificar) return `${POR_CLASIFICAR} (lo declaró quien recibió el anticipo)`;
  const d = f.desglose ?? [];
  if (d.length > 1 || d.some((l) => l.nueva)) {
    return d.map((l) => `${textoLinea(l)}: $${l.importe}${variacion(l)}${l.nueva ? " (no estaba en lo solicitado)" : ""}`).join("; ");
  }
  if (d.length === 1) return textoLinea(d[0]);
  return (f.subcuentaCodigo && f.ruta ? `${f.subcuentaCodigo} · ${f.ruta}` : f.categoria) + (f.periodo ? ` · periodo ${f.periodo.desde} a ${f.periodo.hasta}` : "");
}

/** Desglose solicitado de una partida de «Aparte» (con su estado; no se suma al total gastado). */
export function clasificacionSolicitada(x: { desglose: LineaReporte[] }) {
  return x.desglose.length > 1 ? x.desglose.map((l) => `${textoLinea(l)}: $${l.importe}`).join("; ") : x.desglose.length ? textoLinea(x.desglose[0]) : "";
}

/** Nota de la vista por categoría (21 dic 2026, 17:55): pantalla, Excel y PDF. */
export const NOTA_POR_CATEGORIA = "Un gasto con varias partidas aparece en cada subcuenta; el total lo cuenta una vez.";

export const CAMBIO_POR_REVISAR = "Cambio en lo comprado · por revisar";
export const CAMBIO_REVISADO = "Cambio en lo comprado · revisado después del pago (no es autorización previa)";

export type FilaGasto = {
  id: string; clave: string; codigo: string; concepto: string; categoria: string; beneficiada: string; paga: string; pagaOtra: boolean;
  compraDe: string | null;
  origen: OrigenPago;
  /** Lugar de efectivo del que salió (el del anticipo, si fue con anticipo). null: no fue efectivo. */
  lugar: LugarAnticipo | null;
  turnoCerrado: boolean;
  autorizo: string | null; autorizadoEn: Date | null;
  autorizacionPrevia: AutorizacionPrevia;
  /** Fecha del pago al proveedor (con hora solo si quien registró la declaró). */
  pagadoEl: string; horaDeclarada: string | null;
  /** Fecha y hora automática del registro del pago. */
  registradoEn: Date;
  anticipo: { entregadoEn: Date; comprobadoEn: Date } | null;
  importe: string;
  comprobacion: Comprobacion;
  reembolso: EstadoReembolso | null;
  /** Revisión de Dirección al corte de cada asunto (1 dic 2026). */
  revisionAutorizacion: ResultadoRevision | null; revisionComprobante: ResultadoRevision | null;
  grupo: GrupoEstado;
  /** Todo lo que le falta, aunque se sume una sola vez. Una revisión cerrada deja de ser pendiente. */
  pendientes: string[];
  /** Revisiones de Dirección ya cerradas (la marca «sin autorización previa» se conserva en el grupo). */
  revisado: string[];
  fotos: number;
  /**
   * Excedente de un anticipo que quien lo recibió declaró haber pagado con dinero personal al comprobarlo (8 dic 2026,
   * 17:38): ya está gastado y se cuenta desde la comprobación, por lo declarado y con la fecha del pago al proveedor,
   * aunque falten su autorización y el registro de su pago. Al registrarse el pago, esa fila lo sustituye (una sola vez).
   */
  declarado: boolean;
  /** Periodo que cubre la partida (17 dic 2026; AAAA-MM-DD). Es un dato aparte: no reparte el gasto por meses. */
  periodo: { desde: string; hasta: string } | null;
  /** Clasificación histórica de la partida (código y ruta con que se registró), como en el detalle del gasto. */
  subcuentaCodigo: string | null;
  ruta: string | null;
  /**
   * Desglose real de lo pagado (21 dic 2026): distribuye el importe de la fila, que se suma una sola vez. En un excedente
   * declarado sin pago registrado, su partida solicitada.
   */
  desglose: LineaReporte[];
  /** «Cambio en lo comprado» al corte. Revisarlo no suma de nuevo ni mueve dinero. */
  cambioComprado: "por_revisar" | "revisado" | null;
  /**
   * Lo declaró sin acceso quien recibió el anticipo y al corte faltaba clasificarlo (21 dic 2026, 10:31): lo pagado sí
   * entra en el total; al clasificarse no se suma de nuevo.
   */
  porClasificar: boolean;
  /**
   * La misma fila (mismo pago e importe, que determina el corte) con su clasificación más reciente, aunque sea posterior
   * al corte (22 dic 2026, 11:02). Solo para «Movimientos al corte, presentados con la clasificación actual».
   */
  desgloseActual: LineaReporte[];
  porClasificarActual: boolean;
};
export type Renglon = { etiqueta: string; n: number; importe: string };
export type Aparte = { n: number; importe: string };
export type TipoAparte = "porAutorizar" | "autorizadosSinPagar" | "anticiposPorComprobar" | "cambioPorDevolver" | "rechazados";
export const NOMBRE_APARTE: Record<TipoAparte, string> = {
  porAutorizar: "Por autorizar (compromiso)",
  autorizadosSinPagar: "Autorizados sin pagar (compromiso)",
  anticiposPorComprobar: "Fuera de caja: anticipos por comprobar",
  cambioPorDevolver: "Fuera de caja: cambio de anticipos por devolver",
  rechazados: "Rechazados en el periodo",
};
export const TIPOS_APARTE = Object.keys(NOMBRE_APARTE) as TipoAparte[];
/** Una partida de «Aparte» al corte: no se suma al total gastado. `paso` dice quién hizo el último paso y cuándo. */
export type FilaAparte = {
  tipo: TipoAparte; clave: string; codigo: string; concepto: string; beneficiada: string; importe: string; estado: string;
  /** Desglose solicitado de la versión al corte (21 dic 2026): solo aquí, con su estado; no entra en el total gastado. */
  desglose: LineaReporte[];
  /** Anticipo con su plazo vencido al corte (5 dic 2026). Desglose: ya está sumado en su tipo; no se suma otra vez. */
  vencido?: boolean;
  paso: { que: string; por: string; en: Date };
};
export type FilaAnticipo = {
  clave: string; codigo: string; concepto: string; beneficiada: string; lugar: LugarAnticipo; entregado: string; entregadoEn: Date; entrego: string; recibe: string;
  confirmadoEn: Date | null;
  comprobado: { en: Date; gastado: string; pagadoEl: string; pagadoConAnticipo: string } | null;
  cambio: string; devuelto: string; porDevolver: string;
  excedente: { clave: string; importe: string; estado: string; cubiertoPersonal: string | null; reembolso: EstadoReembolso | null } | null;
  estado: string;
};
export type FilaReembolso = {
  clave: string; codigo: string; concepto: string; beneficiada: string; puso: string; importe: string; pagadoEl: string; registradoEn: Date;
  decision: { decision: "autorizado" | "rechazado"; por: string; en: Date; ronda: number } | null;
  pago: { origen: string; por: string; en: Date } | null;
  recibidoEn: Date | null;
  estado: EstadoReembolso;
};
export type EventoGasto = { clave: string; en: Date; evento: string; persona: string | null; importe: string | null };

export type ReporteGastos = {
  sucursales: { codigo: string; nombre: string }[];
  codigo: string | null;
  desde: string; hasta: string; periodoInvalido: boolean;
  /**
   * El periodo elige los pagos por la fecha del pago al proveedor; el corte elige qué estaba registrado. Son
   * independientes: el corte puede ser posterior al fin del periodo (por omisión, ahora), y un pago de ayer registrado
   * hoy aparece en el periodo de ayer si el corte es posterior a su registro.
   */
  corte: Date; corteInvalido: boolean; inicio: Date; generadoEn: Date;
  /** Sucursales que además puede descargar (permiso «Descargar el reporte de gastos» y consulta vigente). */
  descargables: string[];
  filas: FilaGasto[];
  total: Aparte;
  vistas: Record<Vista, Renglon[]>;
  aparte: Record<TipoAparte, Aparte>;
  /** De los anticipos pendientes, los vencidos al corte: desglose incluido en `aparte`, no se vuelve a sumar. */
  aparteVencidos: { anticiposPorComprobar: Aparte; cambioPorDevolver: Aparte };
  /** Cada partida de «Aparte», por tipo y en orden de registro (misma suma que `aparte`). */
  aparteDetalle: FilaAparte[];
  anticipos: FilaAnticipo[];
  reembolsos: FilaReembolso[];
};

const NOMBRE_LUGAR: Record<LugarAnticipo, string> = { bolsa_visitas: "Bolsa de visitas", cajon_mensualidades: "Cajón de mensualidades" };

function grupoDe(f: Pick<FilaGasto, "autorizacionPrevia" | "reembolso" | "comprobacion">): GrupoEstado {
  if (f.autorizacionPrevia !== "comprobada") return "sin_autorizacion";
  if (f.reembolso !== null && f.reembolso !== "recibido") return "reembolso";
  if (f.comprobacion !== "comprobado") return "comprobante";
  return "comprobado";
}
type BaseEstado = Pick<FilaGasto, "autorizacionPrevia" | "reembolso" | "comprobacion" | "revisionAutorizacion" | "revisionComprobante">;
const cerrada = (r: ResultadoRevision | null) => r !== null && REVISION_CIERRA.includes(r);
function pendientesDe(f: BaseEstado): string[] {
  const p: string[] = [];
  if (f.autorizacionPrevia !== "comprobada" && !cerrada(f.revisionAutorizacion)) {
    p.push(`${NOMBRE_AUTORIZACION_PREVIA[f.autorizacionPrevia]} · ${textoRevisionAutorizacion(f.revisionAutorizacion)}`);
  }
  if (f.reembolso !== null && f.reembolso !== "recibido") p.push(NOMBRE_REEMBOLSO[f.reembolso]);
  if (f.comprobacion !== "comprobado" && !cerrada(f.revisionComprobante)) p.push(textoComprobacion(f.comprobacion, f.revisionComprobante));
  return p;
}
function revisadoDe(f: BaseEstado): string[] {
  const r: string[] = [];
  if (f.autorizacionPrevia !== "comprobada" && cerrada(f.revisionAutorizacion)) r.push(`${NOMBRE_AUTORIZACION_PREVIA[f.autorizacionPrevia]} · ${textoRevisionAutorizacion(f.revisionAutorizacion)}`);
  if (f.comprobacion !== "comprobado" && cerrada(f.revisionComprobante)) r.push(textoComprobacion(f.comprobacion, f.revisionComprobante));
  return r;
}

/** Agrupa las filas (cada una una vez) por una etiqueta; el total de la vista es el total gastado. */
function agrupar(filas: FilaGasto[], etiqueta: (f: FilaGasto) => string, orden?: string[]): Renglon[] {
  const m = new Map<string, { n: number; c: number }>();
  for (const f of filas) {
    const k = etiqueta(f);
    const x = m.get(k) ?? { n: 0, c: 0 };
    x.n += 1;
    x.c += cent(f.importe);
    m.set(k, x);
  }
  const lista = [...m.entries()].map(([k, x]) => ({ etiqueta: k, n: x.n, importe: pesos(x.c) }));
  return orden ? lista.sort((a, b) => orden.indexOf(a.etiqueta) - orden.indexOf(b.etiqueta)) : lista.sort((a, b) => cent(b.importe) - cent(a.importe) || a.etiqueta.localeCompare(b.etiqueta));
}

/**
 * Por subcuenta: lo pagado se distribuye según el desglose real (21 dic 2026); el total es el mismo. Con una sola línea,
 * la fila va completa a su subcuenta, como antes.
 */
function porSubcuenta(filas: FilaGasto[]): Renglon[] {
  const m = new Map<string, { n: number; c: number }>();
  for (const f of filas) {
    const lineas = f.porClasificar ? [{ k: POR_CLASIFICAR, c: cent(f.importe) }]
      : f.desglose.length > 1 || (f.desglose.length === 1 && f.declarado) ? f.desglose.map((l) => ({ k: l.nombre, c: cent(l.importe) })) : [{ k: f.categoria, c: cent(f.importe) }];
    for (const l of lineas) {
      const x = m.get(l.k) ?? { n: 0, c: 0 };
      x.n += 1;
      x.c += l.c;
      m.set(l.k, x);
    }
  }
  return [...m.entries()].map(([k, x]) => ({ etiqueta: k, n: x.n, importe: pesos(x.c) }))
    .sort((a, b) => cent(b.importe) - cent(a.importe) || a.etiqueta.localeCompare(b.etiqueta));
}

/** Sucursales donde consulta gastos. */
export async function sucursalesGastos(tx: Tx | Sql, usuarioId: string) {
  return tx<{ id: string; codigo: string; nombre: string; descargar: boolean }[]>`
    select id, codigo, nombre, tiene_permiso(${usuarioId}, 'reporte.gastos_descargar', id) as descargar
    from sucursal where tiene_permiso(${usuarioId}, 'gasto.consultar', id) order by nombre`;
}

const ZONA = "America/Mexico_City";
/**
 * Periodo (por la fecha del pago al proveedor) y corte (qué estaba registrado). El corte va de la apertura del periodo
 * hasta ahora, aunque pase el fin del periodo; por omisión, ahora. Acepta fecha y hora ISO o «AAAA-MM-DDTHH:MM» en la
 * hora de la sucursal (como lo manda el formulario).
 */
export async function ventanaGastos(tx: Tx, filtros: { desde?: string; hasta?: string; corte?: string }) {
  const [{ ahora, hoy }] = await tx<{ ahora: Date; hoy: string }[]>`select now() as ahora, (now() at time zone ${ZONA})::date::text as hoy`;
  let p = periodo(filtros.desde, filtros.hasta, hoy);
  if (p.desde > hoy) p = { ...periodo(undefined, undefined, hoy), invalido: true };
  const [{ inicio, fin }] = await tx<{ inicio: Date; fin: Date }[]>`
    select (${p.desde}::date::timestamp at time zone ${ZONA}) as inicio, ((${p.hasta}::date + 1)::timestamp at time zone ${ZONA}) as fin`;
  let pedido: Date | null = null;
  const c = (filtros.corte ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(c)) {
    [{ pedido }] = await tx<{ pedido: Date | null }[]>`select (${c}::timestamp at time zone ${ZONA}) as pedido`;
  } else if (c && c.length <= 40 && !Number.isNaN(new Date(c).getTime())) pedido = new Date(c);
  const valido = !!pedido && pedido >= inicio && pedido <= ahora;
  return { p, inicio, fin, corte: valido ? pedido! : ahora, corteInvalido: !!c && !valido, ahora };
}

export async function calcular(tx: Tx, usuarioId: string, ids: string[], inicio: Date, fin: Date, corte: Date, desde: string, hasta: string): Promise<Omit<ReporteGastos, "sucursales" | "codigo" | "desde" | "hasta" | "periodoInvalido" | "corte" | "corteInvalido" | "inicio" | "generadoEn" | "descargables">> {
  const c = hastaElCorte(corte);
  const filasBd = await tx<(Omit<FilaGasto, "grupo" | "pendientes" | "revisado" | "anticipo"> & { anticipoEntregado: Date | null; anticipoComprobado: Date | null })[]>`
    select g.id, g.clave, b.codigo, v.concepto, nombre_subcuenta_al(v.categoria, v.en) as categoria, b.nombre as beneficiada, pa.nombre as paga, g.sucursal_paga_id <> g.sucursal_id as "pagaOtra",
           o.clave as "compraDe", p.origen,
           case when p.origen in ('bolsa_visitas', 'cajon_mensualidades') then p.origen when p.origen = 'anticipo' then a.lugar end as lugar,
           p.turno_cerrado_id is not null as "turnoCerrado",
           du.nombre as autorizo, d.en as "autorizadoEn",
           autorizacion_previa_al(g.id, ${c}::text::timestamptz) as "autorizacionPrevia",
           to_char(p.pagado_el, 'YYYY-MM-DD') as "pagadoEl", to_char(p.hora_declarada, 'HH24:MI') as "horaDeclarada", p.en as "registradoEn",
           a.en as "anticipoEntregado", k.en as "anticipoComprobado",
           p.importe::text as importe,
           comprobacion_al(g.id, ${c}::text::timestamptz) as comprobacion,
           reembolso_estado_al(p.id, ${c}::text::timestamptz) as reembolso,
           revision_al(g.id, 'autorizacion', ${c}::text::timestamptz) as "revisionAutorizacion",
           revision_al(g.id, 'comprobante', ${c}::text::timestamptz) as "revisionComprobante",
           0 as fotos, false as declarado,
           (select case when x.periodo_desde is not null then json_build_object('desde', to_char(x.periodo_desde, 'YYYY-MM-DD'), 'hasta', to_char(x.periodo_hasta, 'YYYY-MM-DD')) end
            from gasto_partida x where x.gasto_id = g.id and x.version = v.version and x.orden = 1) as periodo,
           (select x.codigo from gasto_partida x where x.gasto_id = g.id and x.version = v.version and x.orden = 1) as "subcuentaCodigo",
           (select x.ruta from gasto_partida x where x.gasto_id = g.id and x.version = v.version and x.orden = 1) as ruta,
           -- Cada línea con la clasificación vigente al corte (reclasificación de Dirección, 22 dic 2026): mismo importe.
           (select json_agg(json_build_object('orden', x.orden, 'codigo', e.codigo, 'nombre', e.nombre, 'ruta', e.ruta, 'importe', x.importe::text,
                                              'nueva', x.partida_orden is null and not exists (select 1 from anticipo_comprobado kk where kk.excedente_gasto_id = g.id),
                                              'solicitado', (select gp.importe::text from gasto_partida gp where gp.gasto_id = g.id and gp.version = p.version and gp.orden = x.partida_orden),
                                              'reclasificada', e.reclasificada,
                                              'periodo', case when e.periodo_desde is not null then json_build_object('desde', to_char(e.periodo_desde, 'YYYY-MM-DD'), 'hasta', to_char(e.periodo_hasta, 'YYYY-MM-DD')) end)
                            order by x.orden)
            from pago_partida x cross join lateral partida_al(x.pago_id, x.orden, ${c}::text::timestamptz) e
            where x.pago_id = p.id and x.en <= ${c}::text::timestamptz) as desglose,
           p.desglose = 'por_clasificar' and not exists (select 1 from pago_partida x where x.pago_id = p.id and x.en <= ${c}::text::timestamptz) as "porClasificar",
           -- Mismo pago e importe, con su clasificación más reciente (aunque sea posterior al corte; 22 dic 2026, 11:02).
           (select json_agg(json_build_object('orden', x.orden, 'codigo', e.codigo, 'nombre', e.nombre, 'ruta', e.ruta, 'importe', x.importe::text, 'nueva', false,
                                              'reclasificada', e.reclasificada,
                                              'periodo', case when e.periodo_desde is not null then json_build_object('desde', to_char(e.periodo_desde, 'YYYY-MM-DD'), 'hasta', to_char(e.periodo_hasta, 'YYYY-MM-DD')) end)
                            order by x.orden)
            from pago_partida x cross join lateral partida_al(x.pago_id, x.orden, 'infinity') e where x.pago_id = p.id) as "desgloseActual",
           p.desglose = 'por_clasificar' and not exists (select 1 from pago_partida x where x.pago_id = p.id) as "porClasificarActual",
           case when cambio_al(p.id, ${c}::text::timestamptz) then
             case when exists (select 1 from revision_cambio_compra rc where rc.pago_id = p.id and rc.en <= ${c}::text::timestamptz) then 'revisado' else 'por_revisar' end
           end as "cambioComprado"
    from pago_gasto p join gasto g on g.id = p.gasto_id
    join sucursal b on b.id = g.sucursal_id join sucursal pa on pa.id = g.sucursal_paga_id
    left join gasto o on o.id = g.compra_de
    join lateral (select * from gasto_version x where x.gasto_id = g.id and x.version = p.version) v on true
    join categoria_gasto cat on cat.clave = v.categoria
    left join decision_gasto d on d.gasto_id = g.id and d.version = p.version and d.decision = 'autorizado' and d.en <= ${c}::text::timestamptz
    left join usuario du on du.id = d.por
    left join anticipo_gasto a on a.gasto_id = g.id
    left join anticipo_comprobado k on k.pago_id = p.id
    where g.sucursal_id = any(${ids}::uuid[]) and p.en <= ${c}::text::timestamptz and p.pagado_el between ${desde}::date and ${hasta}::date
      and egreso_visible(${usuarioId}, g.id)
    union all
    -- Excedentes declarados al comprobar un anticipo cuyo pago aún no se registra al corte: ya gastados (dinero personal).
    select g.id, g.clave, b.codigo, v.concepto, nombre_subcuenta_al(v.categoria, v.en) as categoria, b.nombre as beneficiada, pa.nombre as paga,
           g.sucursal_paga_id <> g.sucursal_id as "pagaOtra", o.clave as "compraDe", 'dinero_personal' as origen, null as lugar, false as "turnoCerrado",
           du.nombre as autorizo, d.en as "autorizadoEn",
           autorizacion_previa_al(g.id, ${c}::text::timestamptz) as "autorizacionPrevia",
           to_char(pk.pagado_el, 'YYYY-MM-DD') as "pagadoEl", null as "horaDeclarada", k.en as "registradoEn",
           null as "anticipoEntregado", null as "anticipoComprobado",
           k.excedente::text as importe,
           comprobacion_al(g.id, ${c}::text::timestamptz) as comprobacion,
           null as reembolso,
           revision_al(g.id, 'autorizacion', ${c}::text::timestamptz) as "revisionAutorizacion",
           revision_al(g.id, 'comprobante', ${c}::text::timestamptz) as "revisionComprobante",
           0 as fotos, true as declarado,
           (select case when x.periodo_desde is not null then json_build_object('desde', to_char(x.periodo_desde, 'YYYY-MM-DD'), 'hasta', to_char(x.periodo_hasta, 'YYYY-MM-DD')) end
            from gasto_partida x where x.gasto_id = g.id and x.version = v.version and x.orden = 1) as periodo,
           (select x.codigo from gasto_partida x where x.gasto_id = g.id and x.version = v.version and x.orden = 1) as "subcuentaCodigo",
           (select x.ruta from gasto_partida x where x.gasto_id = g.id and x.version = v.version and x.orden = 1) as ruta,
           -- Con el desglose de la compra, su parte del excedente (clasificada al corte); si no, su partida.
           case when exists (select 1 from linea_comprobada l where l.anticipo_id = k.anticipo_id) then
             (select json_agg(json_build_object('orden', l.orden, 'codigo', e.codigo, 'nombre', e.nombre, 'ruta', e.ruta,
                                                'importe', l.excedente::text, 'nueva', false, 'reclasificada', e.reclasificada,
                                                'periodo', case when e.periodo_desde is not null then json_build_object('desde', to_char(e.periodo_desde, 'YYYY-MM-DD'), 'hasta', to_char(e.periodo_hasta, 'YYYY-MM-DD')) end)
                              order by l.orden)
              from linea_comprobada l cross join lateral excedente_al(l.anticipo_id, l.orden, ${c}::text::timestamptz) e
              where l.anticipo_id = k.anticipo_id and l.excedente > 0)
           else
             (select json_agg(json_build_object('codigo', x.codigo, 'nombre', x.nombre, 'ruta', x.ruta, 'importe', x.importe::text, 'nueva', false,
                                                'periodo', case when x.periodo_desde is not null then json_build_object('desde', to_char(x.periodo_desde, 'YYYY-MM-DD'), 'hasta', to_char(x.periodo_hasta, 'YYYY-MM-DD')) end)
                              order by x.orden)
              from gasto_partida x where x.gasto_id = g.id and x.version = v.version)
           end as desglose,
           exists (select 1 from linea_comprobada l left join clasificacion_linea cl on cl.anticipo_id = l.anticipo_id and cl.orden = l.orden and cl.en <= ${c}::text::timestamptz
                   where l.anticipo_id = k.anticipo_id and l.categoria is null and cl.categoria is null) as "porClasificar",
           case when exists (select 1 from linea_comprobada l where l.anticipo_id = k.anticipo_id) then
             (select json_agg(json_build_object('orden', l.orden, 'codigo', e.codigo, 'nombre', e.nombre, 'ruta', e.ruta,
                                                'importe', l.excedente::text, 'nueva', false, 'reclasificada', e.reclasificada,
                                                'periodo', case when e.periodo_desde is not null then json_build_object('desde', to_char(e.periodo_desde, 'YYYY-MM-DD'), 'hasta', to_char(e.periodo_hasta, 'YYYY-MM-DD')) end)
                              order by l.orden)
              from linea_comprobada l cross join lateral excedente_al(l.anticipo_id, l.orden, 'infinity') e
              where l.anticipo_id = k.anticipo_id and l.excedente > 0)
           else
             (select json_agg(json_build_object('orden', x.orden, 'codigo', x.codigo, 'nombre', x.nombre, 'ruta', x.ruta, 'importe', x.importe::text, 'nueva', false,
                                                'periodo', case when x.periodo_desde is not null then json_build_object('desde', to_char(x.periodo_desde, 'YYYY-MM-DD'), 'hasta', to_char(x.periodo_hasta, 'YYYY-MM-DD')) end)
                              order by x.orden)
              from gasto_partida x where x.gasto_id = g.id and x.version = v.version)
           end as "desgloseActual",
           exists (select 1 from linea_comprobada l left join clasificacion_linea cl on cl.anticipo_id = l.anticipo_id and cl.orden = l.orden
                   where l.anticipo_id = k.anticipo_id and l.categoria is null and cl.categoria is null) as "porClasificarActual",
           null as "cambioComprado"
    from anticipo_comprobado k join pago_gasto pk on pk.id = k.pago_id join gasto g on g.id = k.excedente_gasto_id
    join sucursal b on b.id = g.sucursal_id join sucursal pa on pa.id = g.sucursal_paga_id
    left join gasto o on o.id = g.compra_de
    join lateral (select * from gasto_version x where x.gasto_id = g.id and x.en <= ${c}::text::timestamptz order by x.version desc limit 1) v on true
    left join decision_gasto d on d.gasto_id = g.id and d.version = v.version and d.decision = 'autorizado' and d.en <= ${c}::text::timestamptz
    left join usuario du on du.id = d.por
    where g.sucursal_id = any(${ids}::uuid[]) and k.en <= ${c}::text::timestamptz and pk.pagado_el between ${desde}::date and ${hasta}::date
      and not exists (select 1 from pago_gasto x where x.gasto_id = g.id and x.en <= ${c}::text::timestamptz)
      and egreso_visible(${usuarioId}, g.id)
    order by "pagadoEl", clave`;
  const filas: FilaGasto[] = filasBd.map(({ anticipoEntregado, anticipoComprobado, ...f }) => {
    const base = { ...f, anticipo: anticipoEntregado && anticipoComprobado ? { entregadoEn: anticipoEntregado, comprobadoEn: anticipoComprobado } : null };
    const pendientes = pendientesDe(base);
    if (f.declarado) pendientes.unshift("Declarado al comprobar el anticipo: lo cubrió con dinero personal quien lo recibió · falta registrar su pago");
    if (f.porClasificar) pendientes.push(POR_CLASIFICAR);
    if (f.cambioComprado === "por_revisar") pendientes.push(CAMBIO_POR_REVISAR);
    const revisado = revisadoDe(base);
    if (f.cambioComprado === "revisado") revisado.push(CAMBIO_REVISADO);
    return { ...base, desglose: f.desglose ?? [], desgloseActual: f.desgloseActual ?? [], grupo: grupoDe(base), pendientes, revisado };
  });
  const total = { n: filas.length, importe: pesos(filas.reduce((n, f) => n + cent(f.importe), 0)) };
  const vistas: Record<Vista, Renglon[]> = {
    estado: agrupar(filas, (f) => NOMBRE_GRUPO[f.grupo], Object.values(NOMBRE_GRUPO)),
    sucursal: agrupar(filas, (f) => f.beneficiada),
    lugar: agrupar(filas, (f) => (f.lugar ? NOMBRE_LUGAR[f.lugar] : "No fue efectivo"), [...Object.values(NOMBRE_LUGAR), "No fue efectivo"]),
    autorizo: agrupar(filas, (f) => f.autorizo ?? "Sin autorización"),
    origen: agrupar(filas, (f) => NOMBRE_ORIGEN[f.origen], Object.values(NOMBRE_ORIGEN)),
    categoria: porSubcuenta(filas),
  };

  // Aparte (al corte; no se suman al total gastado): cada partida con su clave, y la suma por tipo.
  const gastosAparte = await tx<{
    clave: string; codigo: string; concepto: string; beneficiada: string; importe: string; version: number;
    decision: "autorizado" | "rechazado" | null; decidido_en: Date | null; decidio: string | null; motivo: string | null;
    pagado: boolean; con_anticipo: boolean; ya_pagado: boolean; solicito: string; version_en: Date; desglose: LineaReporte[] | null;
  }[]>`
    with g as (
      select g.id, g.clave, b.codigo, b.nombre as beneficiada, v.version, v.concepto, v.importe, v.en as version_en, uv.nombre as solicito,
             d.decision, d.en as decidido_en, ud.nombre as decidio, d.motivo,
             exists (select 1 from pago_gasto p where p.gasto_id = g.id and p.en <= ${c}::text::timestamptz) as pagado,
             exists (select 1 from anticipo_gasto a where a.gasto_id = g.id and a.en <= ${c}::text::timestamptz) as con_anticipo,
             exists (select 1 from gasto_ya_pagado y where y.gasto_id = g.id and y.en <= ${c}::text::timestamptz) as ya_pagado
      from gasto g join sucursal b on b.id = g.sucursal_id
      join lateral (select * from gasto_version x where x.gasto_id = g.id and x.en <= ${c}::text::timestamptz order by x.version desc limit 1) v on true
      join usuario uv on uv.id = v.registrada_por
      left join decision_gasto d on d.gasto_id = g.id and d.version = v.version and d.en <= ${c}::text::timestamptz
      left join usuario ud on ud.id = d.por
      where g.sucursal_id = any(${ids}::uuid[]) and g.solicitado_en <= ${c}::text::timestamptz and egreso_visible(${usuarioId}, g.id)
        -- El excedente declarado al comprobar un anticipo ya está gastado: va en «Gastos», no aparte.
        and not exists (select 1 from anticipo_comprobado k where k.excedente_gasto_id = g.id and k.en <= ${c}::text::timestamptz))
    select clave, codigo, concepto, beneficiada, importe::text as importe, version, decision, decidido_en, decidio, motivo, pagado, con_anticipo, ya_pagado, solicito, version_en,
           (select json_agg(json_build_object('codigo', x.codigo, 'nombre', x.nombre, 'ruta', x.ruta, 'importe', x.importe::text, 'nueva', false,
                                              'periodo', case when x.periodo_desde is not null then json_build_object('desde', to_char(x.periodo_desde, 'YYYY-MM-DD'), 'hasta', to_char(x.periodo_hasta, 'YYYY-MM-DD')) end)
                            order by x.orden)
            from gasto_partida x where x.gasto_id = g.id and x.version = g.version) as desglose
    from g
    where (decision is null and not pagado and not ya_pagado)
       or (decision = 'autorizado' and not pagado and not con_anticipo)
       or (decision = 'rechazado' and decidido_en >= ${inicio} and decidido_en < ${fin})
    order by version_en, clave`;
  const anticiposAparte = await tx<{
    clave: string; codigo: string; concepto: string; beneficiada: string; importe: string; entregado_en: Date; recibe: string;
    confirmado: boolean; comprobado_en: Date | null; cambio: string; devuelto: string;
    comprobar_antes: Date | null; devolver_antes: Date | null; vencido_comprobar: boolean; vencido_cambio: boolean; desglose: LineaReporte[] | null;
  }[]>`
    select g.clave, b.codigo, v.concepto, b.nombre as beneficiada, a.importe::text as importe, a.en as entregado_en, ur.nombre as recibe,
           exists (select 1 from anticipo_recibido r where r.anticipo_id = a.id and r.en <= ${c}::text::timestamptz) as confirmado,
           k.en as comprobado_en, coalesce(k.cambio, 0)::text as cambio,
           (select coalesce(sum(x.importe), 0) from anticipo_cambio x where x.anticipo_id = a.id and x.en <= ${c}::text::timestamptz)::numeric(12, 2)::text as devuelto,
           p.comprobar_antes, p.devolver_antes, coalesce(p.vencido_comprobar, false) as vencido_comprobar, coalesce(p.vencido_cambio, false) as vencido_cambio,
           (select json_agg(json_build_object('codigo', x.codigo, 'nombre', x.nombre, 'ruta', x.ruta, 'importe', x.importe::text, 'nueva', false,
                                              'periodo', case when x.periodo_desde is not null then json_build_object('desde', to_char(x.periodo_desde, 'YYYY-MM-DD'), 'hasta', to_char(x.periodo_hasta, 'YYYY-MM-DD')) end)
                            order by x.orden)
            from gasto_partida x where x.gasto_id = g.id and x.version = a.version) as desglose
    from anticipo_gasto a join gasto g on g.id = a.gasto_id join sucursal b on b.id = g.sucursal_id
    cross join lateral plazo_anticipo_al(a.id, ${c}::text::timestamptz) p
    join gasto_version v on v.gasto_id = g.id and v.version = a.version
    join usuario ur on ur.id = a.recibe
    left join anticipo_comprobado k on k.anticipo_id = a.id and k.en <= ${c}::text::timestamptz
    where g.sucursal_id = any(${ids}::uuid[]) and a.en <= ${c}::text::timestamptz and egreso_visible(${usuarioId}, g.id)
    order by a.en, g.clave`;
  const aparteDetalle: FilaAparte[] = [];
  for (const x of gastosAparte) {
    const base = { clave: x.clave, codigo: x.codigo, concepto: x.concepto, beneficiada: x.beneficiada, importe: x.importe, desglose: x.desglose ?? [] };
    const version = x.version > 1 ? ` · versión ${x.version}` : "";
    if (x.decision === null) {
      aparteDetalle.push({ ...base, tipo: "porAutorizar", estado: `Por autorizar${version}`, paso: { que: x.version > 1 ? "Corrigió" : "Solicitó", por: x.solicito, en: x.version_en } });
    } else if (x.decision === "autorizado") {
      aparteDetalle.push({ ...base, tipo: "autorizadosSinPagar", estado: `Autorizado sin pagar${version}`, paso: { que: "Autorizó", por: x.decidio!, en: x.decidido_en! } });
    } else {
      aparteDetalle.push({ ...base, tipo: "rechazados", estado: `Rechazado${version}${x.motivo ? ` · «${x.motivo}»` : ""}`, paso: { que: "Rechazó", por: x.decidio!, en: x.decidido_en! } });
    }
  }
  for (const x of anticiposAparte) {
    const base = { clave: x.clave, codigo: x.codigo, concepto: x.concepto, beneficiada: x.beneficiada, desglose: x.desglose ?? [] };
    if (!x.comprobado_en) {
      const plazo = x.comprobar_antes ? ` · ${x.vencido_comprobar ? "Vencido el" : "comprobar a más tardar el"} ${fechaCorta(x.comprobar_antes)}` : " · sin plazo";
      aparteDetalle.push({ ...base, tipo: "anticiposPorComprobar", importe: x.importe, vencido: x.vencido_comprobar,
        estado: (x.confirmado ? "Anticipo por comprobar" : "Anticipo entregado, falta que lo confirme quien lo recibe") + plazo,
        paso: { que: "Recibe", por: x.recibe, en: x.entregado_en } });
    } else if (cent(x.cambio) > cent(x.devuelto)) {
      const plazo = x.devolver_antes ? ` · ${x.vencido_cambio ? "Vencido el" : "devolver a más tardar el"} ${fechaCorta(x.devolver_antes)}` : x.comprobar_antes ? "" : " · sin plazo";
      aparteDetalle.push({ ...base, tipo: "cambioPorDevolver", importe: pesos(cent(x.cambio) - cent(x.devuelto)), vencido: x.vencido_cambio,
        estado: `Cambio por devolver (de ${pesos(cent(x.cambio))}; devuelto ${pesos(cent(x.devuelto))})${plazo}`,
        paso: { que: "Comprobó", por: x.recibe, en: x.comprobado_en } });
    }
  }
  const orden = (t: TipoAparte) => TIPOS_APARTE.indexOf(t);
  aparteDetalle.sort((a, b) => orden(a.tipo) - orden(b.tipo) || a.paso.en.getTime() - b.paso.en.getTime() || a.clave.localeCompare(b.clave));
  const aparte = Object.fromEntries(TIPOS_APARTE.map((t) => {
    const de = aparteDetalle.filter((x) => x.tipo === t);
    return [t, { n: de.length, importe: pesos(de.reduce((n, x) => n + cent(x.importe), 0)) }];
  })) as Record<TipoAparte, Aparte>;
  const vencidosDe = (t: TipoAparte) => {
    const de = aparteDetalle.filter((x) => x.tipo === t && x.vencido);
    return { n: de.length, importe: pesos(de.reduce((n, x) => n + cent(x.importe), 0)) };
  };
  const aparteVencidos = { anticiposPorComprobar: vencidosDe("anticiposPorComprobar"), cambioPorDevolver: vencidosDe("cambioPorDevolver") };

  // Anticipos: entregados en el periodo, comprobados en el periodo o abiertos al corte. Entrega y comprobación aparte.
  const anticiposBd = await tx<(Omit<FilaAnticipo, "comprobado" | "excedente" | "estado" | "porDevolver"> & {
    k_en: Date | null; gastado: string | null; pagado_el: string | null; con_anticipo: string | null;
    exc_clave: string | null; exc_importe: string | null; exc_decision: string | null; exc_pago: string | null; exc_pago_id: string | null;
  })[]>`
    select g.clave, b.codigo, v.concepto, b.nombre as beneficiada, a.lugar, a.importe::text as entregado, a.en as "entregadoEn", ue.nombre as entrego, ur.nombre as recibe,
           (select r.en from anticipo_recibido r where r.anticipo_id = a.id and r.en <= ${c}::text::timestamptz) as "confirmadoEn",
           k.en as k_en, k.gastado::text as gastado, to_char(p.pagado_el, 'YYYY-MM-DD') as pagado_el, p.importe::text as con_anticipo,
           coalesce(k.cambio, 0)::text as cambio,
           (select coalesce(sum(x.importe), 0) from anticipo_cambio x where x.anticipo_id = a.id and x.en <= ${c}::text::timestamptz)::numeric(12, 2)::text as devuelto,
           -- El excedente es otro gasto: sus datos solo si también puede consultarlo.
           case when egreso_visible(${usuarioId}, x.id) then x.clave end as exc_clave, k.excedente::text as exc_importe,
           (select d.decision from decision_gasto d where d.gasto_id = x.id and d.en <= ${c}::text::timestamptz order by d.version desc limit 1) as exc_decision,
           (select px.importe::text from pago_gasto px where px.gasto_id = x.id and px.en <= ${c}::text::timestamptz) as exc_pago,
           (select px.id from pago_gasto px where px.gasto_id = x.id and px.en <= ${c}::text::timestamptz) as exc_pago_id
    from anticipo_gasto a join gasto g on g.id = a.gasto_id join sucursal b on b.id = g.sucursal_id
    join gasto_version v on v.gasto_id = g.id and v.version = a.version
    join usuario ue on ue.id = a.entregado_por join usuario ur on ur.id = a.recibe
    left join anticipo_comprobado k on k.anticipo_id = a.id and k.en <= ${c}::text::timestamptz
    left join pago_gasto p on p.id = k.pago_id
    left join gasto x on x.id = k.excedente_gasto_id
    where g.sucursal_id = any(${ids}::uuid[]) and a.en <= ${c}::text::timestamptz and egreso_visible(${usuarioId}, g.id)
      and ((a.en >= ${inicio} and a.en < ${fin}) or (k.en >= ${inicio} and k.en < ${fin}) or k.anticipo_id is null
           or k.cambio > (select coalesce(sum(x.importe), 0) from anticipo_cambio x where x.anticipo_id = a.id and x.en <= ${c}::text::timestamptz))
    order by a.en`;
  const anticipos: FilaAnticipo[] = [];
  for (const r of anticiposBd) {
    const porDevolver = pesos(Math.max(cent(r.cambio) - cent(r.devuelto), 0));
    let excReembolso: EstadoReembolso | null = null;
    if (r.exc_pago_id) [{ e: excReembolso }] = await tx<{ e: EstadoReembolso | null }[]>`select reembolso_estado_al(${r.exc_pago_id}, ${c}::text::timestamptz) as e`;
    const estado = !r.confirmadoEn ? "Fuera de caja: entregado, falta que lo confirme quien lo recibe"
      : !r.k_en ? "Fuera de caja: anticipo por comprobar"
      : cent(porDevolver) > 0 ? `Fuera de caja: cambio por devolver ${porDevolver}`
      : "Comprobado";
    anticipos.push({
      clave: r.clave, codigo: r.codigo, concepto: r.concepto, beneficiada: r.beneficiada, lugar: r.lugar, entregado: r.entregado, entregadoEn: r.entregadoEn, entrego: r.entrego, recibe: r.recibe,
      confirmadoEn: r.confirmadoEn,
      comprobado: r.k_en ? { en: r.k_en, gastado: r.gastado!, pagadoEl: r.pagado_el!, pagadoConAnticipo: r.con_anticipo! } : null,
      cambio: r.cambio, devuelto: r.devuelto, porDevolver,
      excedente: r.exc_clave ? {
        clave: r.exc_clave, importe: r.exc_importe!,
        // 8 dic 2026, 16:48: desde la comprobación se ve que lo cubrió con dinero personal; la autorización es posterior al
        // pago y nunca se presenta como previa.
        estado: r.exc_decision === "autorizado"
          ? `Autorizado después del pago (no es autorización previa)${r.exc_pago ? "" : " · falta que registre el pago con dinero personal"}`
          : r.exc_decision === "rechazado" ? "Rechazado"
          : "Por autorizar · declarado: lo cubrió con dinero personal quien recibió el anticipo",
        cubiertoPersonal: r.exc_pago, reembolso: excReembolso,
      } : null,
      estado,
    });
  }

  // Reembolsos: del dinero personal pagado en el periodo, o con algún paso en el periodo, o pendientes al corte.
  const reembolsosBd = await tx<(Omit<FilaReembolso, "decision" | "pago" | "estado"> & {
    d_decision: "autorizado" | "rechazado" | null; d_por: string | null; d_en: Date | null; d_ronda: number | null;
    r_origen: string | null; r_por: string | null; r_en: Date | null; estado: EstadoReembolso;
  })[]>`
    select g.clave, b.codigo, v.concepto, b.nombre as beneficiada, u.nombre as puso, p.importe::text as importe, to_char(p.pagado_el, 'YYYY-MM-DD') as "pagadoEl", p.en as "registradoEn",
           dr.decision as d_decision, du.nombre as d_por, dr.en as d_en, dr.ronda as d_ronda,
           rg.origen as r_origen, ru.nombre as r_por, rg.en as r_en,
           (select rr.en from reembolso_recibido rr where rr.reembolso_id = rg.id and rr.en <= ${c}::text::timestamptz) as "recibidoEn",
           reembolso_estado_al(p.id, ${c}::text::timestamptz) as estado
    from pago_gasto p join gasto g on g.id = p.gasto_id join sucursal b on b.id = g.sucursal_id
    join gasto_version v on v.gasto_id = g.id and v.version = p.version
    join usuario u on u.id = p.pagado_por
    left join lateral (select * from decision_reembolso x where x.pago_id = p.id and x.en <= ${c}::text::timestamptz order by x.ronda desc limit 1) dr on true
    left join usuario du on du.id = dr.por
    left join reembolso_gasto rg on rg.pago_id = p.id and rg.en <= ${c}::text::timestamptz
    left join usuario ru on ru.id = rg.pagado_por
    where g.sucursal_id = any(${ids}::uuid[]) and p.origen = 'dinero_personal' and p.en <= ${c}::text::timestamptz
      and egreso_visible(${usuarioId}, g.id)
      and (p.pagado_el between ${desde}::date and ${hasta}::date
           or reembolso_estado_al(p.id, ${c}::text::timestamptz) <> 'recibido'
           or (dr.en >= ${inicio} and dr.en < ${fin}) or (rg.en >= ${inicio} and rg.en < ${fin}))
    order by p.pagado_el, g.clave`;
  const reembolsos: FilaReembolso[] = reembolsosBd.map((r) => ({
    clave: r.clave, codigo: r.codigo, concepto: r.concepto, beneficiada: r.beneficiada, puso: r.puso, importe: r.importe, pagadoEl: r.pagadoEl, registradoEn: r.registradoEn,
    decision: r.d_decision ? { decision: r.d_decision, por: r.d_por!, en: r.d_en!, ronda: r.d_ronda! } : null,
    pago: r.r_origen ? { origen: r.r_origen, por: r.r_por!, en: r.r_en! } : null,
    recibidoEn: r.recibidoEn, estado: r.estado,
  }));
  return { filas, total, vistas, aparte, aparteVencidos, aparteDetalle, anticipos, reembolsos };
}

/**
 * Reporte de gastos de una sucursal beneficiada (`codigo`) o de todas las que consulta (null). null si no consulta
 * gastos en ninguna o pide una que no puede (misma respuesta que si no existiera).
 */
export async function reporteGastos(
  sql: Sql, usuarioId: string, filtros: { codigo: string | null; desde?: string; hasta?: string; corte?: string },
): Promise<ReporteGastos | null> {
  const { codigo } = filtros;
  if (codigo !== null && !/^[A-Z0-9]{2,5}$/.test(codigo)) return null;
  return sql.begin("isolation level repeatable read read only", async (tx) => {
    const sucursales = await sucursalesGastos(tx, usuarioId);
    if (!sucursales.length) return null;
    if (codigo !== null && !sucursales.some((s) => s.codigo === codigo)) return null;
    const v = await ventanaGastos(tx, filtros);
    const ids = sucursales.filter((s) => codigo === null || s.codigo === codigo).map((s) => s.id);
    const datos = await calcular(tx, usuarioId, ids, v.inicio, v.fin, v.corte, v.p.desde, v.p.hasta);
    return {
      sucursales: sucursales.map(({ codigo, nombre }) => ({ codigo, nombre })), codigo, desde: v.p.desde, hasta: v.p.hasta, periodoInvalido: v.p.invalido,
      corte: v.corte, corteInvalido: v.corteInvalido, inicio: v.inicio, generadoEn: v.ahora,
      descargables: sucursales.filter((s) => s.descargar && (codigo === null || s.codigo === codigo)).map((s) => s.codigo), ...datos,
    };
  });
}

/** Historial de cada gasto del reporte (incluidas las partidas de «Aparte») hasta el corte (una fila por evento). Solo en la descarga con detalle. */
async function historial(tx: Tx, usuarioId: string, claves: string[], corte: Date): Promise<EventoGasto[]> {
  if (!claves.length) return [];
  const c = hastaElCorte(corte);
  return [...(await tx<(EventoGasto & { o: number })[]>`
    with g as (select id, clave from gasto where clave = any(${claves}::text[]))
    select * from (
      select g.clave, v.en, case when v.version = 1 then case when exists (select 1 from gasto_ya_pagado y where y.gasto_id = g.id) then 'Registro de gasto ya pagado' else 'Solicitud' end
                                 else 'Corrección · versión ' || v.version || coalesce(' · «' || v.motivo || '»', '') end || ' · ' || v.concepto as evento,
             u.nombre as persona, v.importe::text as importe, 0 as o
      from g join gasto_version v on v.gasto_id = g.id join usuario u on u.id = v.registrada_por
      union all
      select g.clave, d.en, case when d.decision = 'autorizado' then 'Autorizado' else 'Rechazado' end || ' · versión ' || d.version || coalesce(' · «' || d.motivo || '»', ''),
             u.nombre, d.importe::text, 1 as o
      from g join decision_gasto d on d.gasto_id = g.id join usuario u on u.id = d.por
      union all
      select g.clave, y.en, 'Motivo de no pedir autorización antes · «' || y.motivo || '»', u.nombre, null, 2 as o
      from g join gasto_ya_pagado y on y.gasto_id = g.id join usuario u on u.id = y.registrado_por
      union all
      select g.clave, a.en, 'Anticipo entregado · ' || case a.lugar when 'bolsa_visitas' then 'Bolsa de visitas' else 'Cajón de mensualidades' end || ' · a ' || ur.nombre, ue.nombre, a.importe::text, 3 as o
      from g join anticipo_gasto a on a.gasto_id = g.id join usuario ue on ue.id = a.entregado_por join usuario ur on ur.id = a.recibe
      union all
      select g.clave, r.en, 'Confirmó que recibió el anticipo', ur.nombre, null, 4 as o
      from g join anticipo_gasto a on a.gasto_id = g.id join anticipo_recibido r on r.anticipo_id = a.id join usuario ur on ur.id = a.recibe
      union all
      select g.clave, k.en, 'Anticipo comprobado · se pagó ' || k.gastado::text || ' al proveedor · cambio ' || k.cambio::text || ' · excedente ' || k.excedente::text, ur.nombre, k.gastado::text, 5 as o
      from g join anticipo_gasto a on a.gasto_id = g.id join anticipo_comprobado k on k.anticipo_id = a.id join usuario ur on ur.id = a.recibe
      union all
      select g.clave, x.en, 'Cambio del anticipo recibido en caja', u.nombre, x.importe::text, 6 as o
      from g join anticipo_gasto a on a.gasto_id = g.id join anticipo_cambio x on x.anticipo_id = a.id join usuario u on u.id = x.recibido_por
      union all
      select g.clave, p.en, 'Pago registrado · ' || case p.origen when 'bolsa_visitas' then 'Bolsa de visitas' when 'cajon_mensualidades' then 'Cajón de mensualidades'
                                                         when 'transferencia' then 'Transferencia' when 'tarjeta' then 'Tarjeta' when 'dinero_personal' then 'Dinero personal'
                                                         else 'Anticipo comprobado' end || ' · fecha del pago ' || to_char(p.pagado_el, 'YYYY-MM-DD')
                           || coalesce(' ' || to_char(p.hora_declarada, 'HH24:MI') || ' (hora declarada)', '')
                           || case when p.turno_cerrado_id is not null then ' · de un turno cerrado' else '' end
                           || ' · pagó ' || up.nombre
                           -- Con varias partidas (o una que no estaba en lo solicitado), el desglose real con el código, el nombre
                           -- histórico y el importe de cada línea, tal como estaba al corte (21 dic 2026, 17:55).
                           || coalesce((select ' · desglose real: ' || string_agg(x.codigo || ' ' || x.nombre || ' $' || x.importe::text, '; ' order by x.orden)
                                        from pago_partida x where x.pago_id = p.id and x.en <= ${c}::text::timestamptz
                                        having count(*) > 1 or bool_or(x.partida_orden is null)), ''), ur.nombre, p.importe::text, 7 as o
      from g join pago_gasto p on p.gasto_id = g.id join usuario up on up.id = p.pagado_por join usuario ur on ur.id = p.registrado_por
      union all
      select g.clave, cg.en, 'Comprobante · ' || cg.tipo || coalesce(' · folio ' || cg.folio, ''), u.nombre, null, 8 as o
      from g join comprobante_gasto cg on cg.gasto_id = g.id join usuario u on u.id = cg.registrado_por
      union all
      select g.clave, s.en, 'Sin comprobante · «' || s.motivo || '»', u.nombre, null, 9 as o
      from g join sin_comprobante_gasto s on s.gasto_id = g.id join usuario u on u.id = s.registrado_por
      union all
      select g.clave, d.en, 'Reembolso ' || case when d.decision = 'autorizado' then 'autorizado' else 'rechazado' end || ' · ronda ' || d.ronda || coalesce(' · «' || d.motivo || '»', ''), u.nombre, null, 10 as o
      from g join pago_gasto p on p.gasto_id = g.id join decision_reembolso d on d.pago_id = p.id join usuario u on u.id = d.por
      union all
      select g.clave, r.en, 'Reembolso presentado de nuevo · «' || r.nota || '»', u.nombre, null, 11 as o
      from g join pago_gasto p on p.gasto_id = g.id join reenvio_reembolso r on r.pago_id = p.id join usuario u on u.id = r.por
      union all
      select g.clave, r.en, 'Reembolso pagado · ' || case r.origen when 'bolsa_visitas' then 'Bolsa de visitas' when 'cajon_mensualidades' then 'Cajón de mensualidades'
                                                          else 'Transferencia' end, u.nombre, r.importe::text, 12 as o
      from g join pago_gasto p on p.gasto_id = g.id join reembolso_gasto r on r.pago_id = p.id join usuario u on u.id = r.pagado_por
      union all
      select g.clave, rr.en, 'Reembolso recibido', u.nombre, null, 13 as o
      from g join pago_gasto p on p.gasto_id = g.id join reembolso_gasto r on r.pago_id = p.id join reembolso_recibido rr on rr.reembolso_id = r.id
      join usuario u on u.id = rr.por
      union all
      select g.clave, rv.en, 'Revisión de Dirección · ' || case rv.resultado when 'procede' then 'Revisado: procede'
                                                                    when 'observacion_pendiente' then 'Revisado con observación · pendiente'
                                                                    when 'observacion_atendida' then 'Revisado con observación · atendida'
                                                                    when 'aceptado_sin_comprobante' then 'Se acepta sin comprobante'
                                                                    else 'Comprobante pedido · sigue pendiente' end
                           || coalesce(' · «' || rv.motivo || '»', ''), u.nombre, null, 14 as o
      from g join revision_gasto rv on rv.gasto_id = g.id join usuario u on u.id = rv.por
      union all
      select g.clave, x.en, case when x.decision = 'relacionado' then 'Relacionado con ' else 'Sin relación con ' end || k.clave || ' · «' || x.motivo || '»',
             u.nombre, null, 15 as o
      from g join pago_gasto p on p.gasto_id = g.id join relacion_gasto_diferencia x on x.pago_id = p.id
      join clave_diferencia k on k.clase = x.clase and k.caso_id = x.caso_id join usuario u on u.id = x.por
      union all
      select g.clave, rc.en, 'Cambio en lo comprado · revisado después del pago (no es autorización previa) · «' || rc.motivo || '»', u.nombre, null, 16 as o
      from g join revision_cambio_compra rc on rc.gasto_id = g.id join usuario u on u.id = rc.por
      union all
      -- Lo declarado sin acceso: clasificar es una acción propia (la reclasificación, de Dirección, será otra).
      select g.clave, c.en, 'Clasificó lo declarado: «' || l.descripcion || '» → ' || c.codigo || ' · ' || c.ruta, u.nombre, l.importe::text, 17 as o
      from g join anticipo_gasto a on a.gasto_id = g.id join clasificacion_linea c on c.anticipo_id = a.id
      join linea_comprobada l on l.anticipo_id = c.anticipo_id and l.orden = c.orden join usuario u on u.id = c.por
      union all
      -- Reclasificación de Dirección (22 dic 2026): acción distinta de clasificar; no cambia importes ni dinero.
      select g.clave, r.en, 'Reclasificó lo comprado: ' || r.antes_codigo || ' · ' || r.antes_ruta || ' → ' || r.codigo || ' · ' || r.ruta
                            || coalesce(' · periodo ' || to_char(r.periodo_desde, 'YYYY-MM-DD') || ' a ' || to_char(r.periodo_hasta, 'YYYY-MM-DD'), '')
                            || ' · mismo importe · «' || r.motivo || '»', u.nombre, x.importe::text, 17 as o
      from g join pago_gasto p on p.gasto_id = g.id join reclasificacion_partida r on r.pago_id = p.id
      join pago_partida x on x.pago_id = r.pago_id and x.orden = r.orden join usuario u on u.id = r.por
      union all
      select g.clave, r.en, 'Reclasificó la parte del excedente de «' || coalesce(l.descripcion, l.codigo) || '»: ' || r.antes_codigo || ' · ' || r.antes_ruta || ' → ' || r.codigo || ' · ' || r.ruta
                            || coalesce(' · periodo ' || to_char(r.periodo_desde, 'YYYY-MM-DD') || ' a ' || to_char(r.periodo_hasta, 'YYYY-MM-DD'), '')
                            || ' · mismo importe · «' || r.motivo || '»', u.nombre, l.excedente::text, 17 as o
      from g join anticipo_comprobado k on k.excedente_gasto_id = g.id or k.anticipo_id in (select a.id from anticipo_gasto a where a.gasto_id = g.id)
      join reclasificacion_excedente r on r.anticipo_id = k.anticipo_id
      join linea_comprobada l on l.anticipo_id = r.anticipo_id and l.orden = r.orden join usuario u on u.id = r.por
      union all
      select g.clave, q.en, 'Pregunta a quien lo declaró · «' || q.pregunta || '»', u.nombre, null, 18 as o
      from g join anticipo_gasto a on a.gasto_id = g.id join pregunta_desglose q on q.anticipo_id = a.id join usuario u on u.id = q.por
      union all
      select g.clave, r.en, 'Respuesta de quien lo declaró · «' || r.respuesta || '»', u.nombre, null, 19 as o
      from g join anticipo_gasto a on a.gasto_id = g.id join pregunta_desglose q on q.anticipo_id = a.id join respuesta_desglose r on r.pregunta_id = q.id
      join usuario u on u.id = r.por
      union all
      select g.clave, x.en, 'Nota interna del desglose · «' || x.nota || '»', u.nombre, null, 20 as o
      from g join anticipo_gasto a on a.gasto_id = g.id join nota_interna_desglose x on x.anticipo_id = a.id join usuario u on u.id = x.por
      union all
      -- Plazos de anticipos (5 dic 2026): ampliaciones y vencimientos, que se conservan aunque se amplíe.
      select g.clave, x.en, 'Amplió el plazo ' || case when x.plazo = 'comprobar' then 'para comprobar' else 'para devolver el cambio' end
                            || ' · «' || x.motivo || '»', u.nombre, null, 18 as o
      from g join anticipo_gasto a on a.gasto_id = g.id join ampliacion_plazo_anticipo x on x.anticipo_id = a.id join usuario u on u.id = x.por
      union all
      select g.clave, z.en, 'Venció el plazo ' || case when z.plazo = 'comprobar' then 'para comprobar la compra' else 'para devolver el cambio' end
                            || ' · no se cobra ni se descuenta nada', 'La plataforma', null, 19 as o
      from g join anticipo_gasto a on a.gasto_id = g.id cross join lateral vencimientos_anticipo(a.id) z
      union all
      -- Posible compra dividida (5 dic 2026): la detección y la decisión posterior, por separado.
      select g.clave, e.en, e.texto, coalesce(u.nombre, 'La plataforma'), null, 16 + e.orden as o
      from g cross join lateral eventos_compra_dividida(g.id) e left join usuario u on u.id = e.por
      -- Mencionan otras solicitudes y el total: solo si puede consultar toda la compra (8 dic 2026).
      where compra_visible(${usuarioId}, g.id)
    ) e where e.en <= ${c}::text::timestamptz order by e.clave, e.en, e.o`)].map((x) => ({ clave: x.clave, en: x.en, evento: x.evento, persona: x.persona, importe: x.importe }));
}

export type ArchivoGastos = {
  /** Sucursales pedidas («Todas mis sucursales») que no van por no tener permiso de descarga. */
  excluidas: string[];
  reporte: ReporteGastos; historial: EventoGasto[] | null; formato: "xlsx" | "pdf"; contenido: "resumen" | "detalle"; por: string; en: Date;
};
export type ErrorDescargaGastos = "no_encontrada" | "sin_descarga" | "formato" | "bloqueado_produccion";

/** Prepara la descarga con el mismo periodo y corte que la pantalla; queda registrada. */
export async function prepararDescargaGastos(
  sql: Sql, usuarioId: string,
  pedido: { codigo: string | null; desde?: string; hasta?: string; corte?: string; formato: string; contenido: string },
  { entorno }: { entorno: string },
): Promise<{ ok: true; archivo: ArchivoGastos } | { ok: false; error: ErrorDescargaGastos }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if ((pedido.formato !== "xlsx" && pedido.formato !== "pdf") || (pedido.contenido !== "resumen" && pedido.contenido !== "detalle")) return { ok: false, error: "formato" };
  const { codigo } = pedido;
  if (codigo !== null && !/^[A-Z0-9]{2,5}$/.test(codigo)) return { ok: false, error: "no_encontrada" };
  return sql.begin(async (tx) => {
    // Descargar exige el permiso de descarga y la consulta vigente en cada sucursal incluida (28 nov 2026).
    const sucursales = await sucursalesGastos(tx, usuarioId);
    const pedidas = sucursales.filter((s) => codigo === null || s.codigo === codigo);
    if (!pedidas.length) return { ok: false as const, error: "no_encontrada" as const };
    const elegidas = pedidas.filter((s) => s.descargar);
    if (!elegidas.length) return { ok: false as const, error: "sin_descarga" as const };
    const excluidas = pedidas.filter((s) => !s.descargar);
    const v = await ventanaGastos(tx, pedido);
    const datos = await calcular(tx, usuarioId, elegidas.map((s) => s.id), v.inicio, v.fin, v.corte, v.p.desde, v.p.hasta);
    const reporte: ReporteGastos = {
      sucursales: elegidas.map(({ codigo, nombre }) => ({ codigo, nombre })), codigo, desde: v.p.desde, hasta: v.p.hasta, periodoInvalido: v.p.invalido,
      corte: v.corte, corteInvalido: v.corteInvalido, inicio: v.inicio, generadoEn: v.ahora, descargables: elegidas.map((s) => s.codigo), ...datos,
    };
    const claves = [...new Set([...datos.filas.map((f) => f.clave), ...datos.aparteDetalle.map((x) => x.clave), ...datos.anticipos.map((a) => a.clave), ...datos.reembolsos.map((r) => r.clave)])];
    const eventos = pedido.contenido === "detalle" ? await historial(tx, usuarioId, claves, v.corte) : null;
    const [{ en, por }] = await tx<{ en: Date; por: string }[]>`
      insert into descarga_reporte_gastos (usuario_id, sucursales, excluidas, desde, hasta, corte, formato, contenido)
      values (${usuarioId}, ${elegidas.map((s) => s.id)}::uuid[], ${excluidas.map((s) => s.id)}::uuid[], ${v.p.desde}, ${v.p.hasta}, ${v.corte}, ${pedido.formato}, ${pedido.contenido})
      returning en, (select nombre from usuario where id = ${usuarioId}) as por`;
    return { ok: true as const, archivo: { excluidas: excluidas.map((s) => s.nombre), reporte, historial: eventos, formato: pedido.formato as "xlsx" | "pdf", contenido: pedido.contenido as "resumen" | "detalle", por, en } };
  });
}

/** Cuántas sucursales consulta (para el enlace del inicio). */
export async function puedeReporteGastos(sql: Sql, usuarioId: string): Promise<boolean> {
  return (await sucursalesGastos(sql, usuarioId)).length > 0;
}

import type postgres from "postgres";
import type { LugarAnticipo } from "@/lib/datos-gasto";

/**
 * Gastos en el reporte de caja de una sucursal (bloque 6, PR 9; acordado el 28 nov 2026; solo datos ficticios). Caja
 * sigue a la sucursal que paga.
 * - Movimientos del periodo (hasta el corte): gastos pagados, anticipos entregados, cambio de anticipos recibido y
 *   reembolsos pagados de la bolsa o el cajón. Ya están dentro del efectivo de cada lugar: aquí solo se desglosan.
 * - Pagos de turnos cerrados: aparte. No cambian el esperado de ningún turno ni se vuelven a descontar.
 * - Fuera de caja al corte: anticipos por comprobar y cambio por devolver, a cargo de quien recibió el anticipo. No se
 *   suman al efectivo en la sucursal.
 * - Pendientes al corte, con enlace a cada gasto. Un gasto con varios pendientes se suma una sola vez en el total.
 */
type Tx = postgres.TransactionSql;
type Grupo = { n: number; importe: string };

export type GastoEnlace = { clave: string; codigo: string; concepto: string; importe: string; nota: string };
export type ClavePendienteGasto = "anticipos" | "comprobante" | "sin_autorizacion" | "reembolsos";
export const TEXTO_PENDIENTE_GASTO: Record<ClavePendienteGasto, string> = {
  anticipos: "Anticipos por comprobar",
  comprobante: "Gastos por comprobar o sin comprobante",
  sin_autorizacion: "Pagados sin autorización previa (o no comprobada, o con autorización pendiente)",
  reembolsos: "Reembolsos pendientes",
};
export type GastosCaja = {
  movimientos: { gastos: Grupo; anticipos: Grupo; cambios: Grupo; reembolsos: Grupo };
  /**
   * Egresos restringidos que esta persona no puede consultar (8 dic 2026): sus importes siguen dentro del efectivo y
   * se muestran solo agregados, sin conteo, clave, concepto ni persona. Siempre presentes (pueden ser 0.00).
   */
  restringidas: { salidas: string; entradas: string; turnosCerrados: string; fueraDeCaja: string };
  turnosCerrados: Grupo & { lista: (GastoEnlace & { lugar: LugarAnticipo; registradoEn: Date })[] };
  fueraDeCaja: { anticipos: Grupo; cambio: Grupo; lista: GastoEnlace[] };
  pendientes: { clave: ClavePendienteGasto; n: number; importe: string; lista: GastoEnlace[] }[];
  /** Gastos distintos con algún pendiente, cada uno una sola vez. */
  totalPendientes: Grupo;
};

const pesos = (c: number) => (c / 100).toFixed(2);
const cent = (v: string) => Math.round(Number(v) * 100);

export async function gastosCaja(tx: Tx, usuarioId: string, sucursalId: string, inicio: Date, corteBd: string): Promise<GastosCaja> {
  const [m] = await tx<{ g: string; ng: number; a: string; na: number; c: string; nc: number; r: string; nr: number; rs: string; re: string }[]>`
    select coalesce(sum(importe) filter (where tipo = 'salida_pago_gasto' and not oculto), 0)::numeric(12, 2)::text as g,
           (count(*) filter (where tipo = 'salida_pago_gasto' and not oculto))::int as ng,
           coalesce(sum(importe) filter (where tipo = 'salida_anticipo_gasto' and not oculto), 0)::numeric(12, 2)::text as a,
           (count(*) filter (where tipo = 'salida_anticipo_gasto' and not oculto))::int as na,
           coalesce(sum(importe) filter (where tipo = 'entrada_cambio_anticipo' and not oculto), 0)::numeric(12, 2)::text as c,
           (count(*) filter (where tipo = 'entrada_cambio_anticipo' and not oculto))::int as nc,
           coalesce(sum(importe) filter (where tipo = 'salida_reembolso_gasto' and not oculto), 0)::numeric(12, 2)::text as r,
           (count(*) filter (where tipo = 'salida_reembolso_gasto' and not oculto))::int as nr,
           coalesce(sum(importe) filter (where oculto and tipo like 'salida%'), 0)::numeric(12, 2)::text as rs,
           coalesce(sum(importe) filter (where oculto and tipo like 'entrada%'), 0)::numeric(12, 2)::text as re
    from (select me.tipo, me.importe, movimiento_oculto(${usuarioId}, me.pago_gasto_id, me.anticipo_id, me.cambio_anticipo_id, me.reembolso_id) as oculto
          from movimiento_efectivo me join lugar_efectivo l on l.id = me.lugar_id
          where l.sucursal_id = ${sucursalId} and me.en >= ${inicio} and me.en <= ${corteBd}::text::timestamptz) x`;
  const cerrados = await tx<(GastoEnlace & { lugar: LugarAnticipo; registradoEn: Date; visible: boolean })[]>`
    select egreso_visible(${usuarioId}, g.id) as visible, g.clave, b.codigo, v.concepto, p.importe::text as importe, p.origen as lugar, p.en as "registradoEn",
           'Del turno del ' || to_char(t.abierto_en at time zone s.zona_horaria, 'DD/MM/YYYY HH24:MI') || ' (cerrado): no cambia su esperado ni el del turno actual' as nota
    from pago_gasto p join gasto g on g.id = p.gasto_id join sucursal b on b.id = g.sucursal_id join sucursal s on s.id = g.sucursal_paga_id
    join turno t on t.id = p.turno_cerrado_id join gasto_version v on v.gasto_id = g.id and v.version = p.version
    where g.sucursal_paga_id = ${sucursalId} and p.turno_cerrado_id is not null and p.en >= ${inicio} and p.en <= ${corteBd}::text::timestamptz
    order by p.en`;
  const fuera = await tx<(GastoEnlace & { tipo: "anticipo" | "cambio"; visible: boolean })[]>`
    select * from (
      select 'anticipo' as tipo, egreso_visible(${usuarioId}, g.id) as visible, g.clave, b.codigo, v.concepto, a.importe::text as importe,
             'A cargo de ' || u.nombre || ' desde el ' || to_char(a.en at time zone s.zona_horaria, 'DD/MM/YYYY') as nota
      from anticipo_gasto a join gasto g on g.id = a.gasto_id join sucursal b on b.id = g.sucursal_id join sucursal s on s.id = g.sucursal_paga_id
      join gasto_version v on v.gasto_id = g.id and v.version = a.version join usuario u on u.id = a.recibe
      where g.sucursal_paga_id = ${sucursalId} and a.en <= ${corteBd}::text::timestamptz
        and not exists (select 1 from anticipo_comprobado k where k.anticipo_id = a.id and k.en <= ${corteBd}::text::timestamptz)
      union all
      select 'cambio', egreso_visible(${usuarioId}, g.id), g.clave, b.codigo, v.concepto,
             (k.cambio - (select coalesce(sum(x.importe), 0) from anticipo_cambio x where x.anticipo_id = a.id and x.en <= ${corteBd}::text::timestamptz))::numeric(12, 2)::text,
             'Cambio por devolver, a cargo de ' || u.nombre
      from anticipo_gasto a join anticipo_comprobado k on k.anticipo_id = a.id and k.en <= ${corteBd}::text::timestamptz
      join gasto g on g.id = a.gasto_id join sucursal b on b.id = g.sucursal_id
      join gasto_version v on v.gasto_id = g.id and v.version = a.version join usuario u on u.id = a.recibe
      where g.sucursal_paga_id = ${sucursalId}
        and k.cambio > (select coalesce(sum(x.importe), 0) from anticipo_cambio x where x.anticipo_id = a.id and x.en <= ${corteBd}::text::timestamptz)
    ) f order by clave`;
  const suma = (l: { importe: string }[]) => ({ n: l.length, importe: pesos(l.reduce((n, x) => n + cent(x.importe), 0)) });
  const fueraVisible = fuera.filter((f) => f.visible);
  const ant = fueraVisible.filter((f) => f.tipo === "anticipo");
  const cam = fueraVisible.filter((f) => f.tipo === "cambio");
  const cerradosVisibles = cerrados.filter((c) => c.visible).map(({ visible, ...c }) => { void visible; return c; });

  // Estado al corte de cada gasto que paga esta sucursal (solo los que tienen algo al corte).
  const estados = await tx<{ clave: string; codigo: string; concepto: string; importe: string; previa: string | null; comprobacion: string | null; reembolso: string | null; anticipo: boolean;
                             revAut: string | null; revComp: string | null }[]>`
    select g.clave, b.codigo, v.concepto,
           coalesce((select p.importe from pago_gasto p where p.gasto_id = g.id and p.en <= ${corteBd}::text::timestamptz), v.importe)::text as importe,
           autorizacion_previa_al(g.id, ${corteBd}::text::timestamptz) as previa,
           comprobacion_al(g.id, ${corteBd}::text::timestamptz) as comprobacion,
           (select reembolso_estado_al(p.id, ${corteBd}::text::timestamptz) from pago_gasto p where p.gasto_id = g.id) as reembolso,
           revision_al(g.id, 'autorizacion', ${corteBd}::text::timestamptz) as "revAut",
           revision_al(g.id, 'comprobante', ${corteBd}::text::timestamptz) as "revComp",
           exists (select 1 from anticipo_gasto a where a.gasto_id = g.id and a.en <= ${corteBd}::text::timestamptz
                   and not exists (select 1 from anticipo_comprobado k where k.anticipo_id = a.id and k.en <= ${corteBd}::text::timestamptz)) as anticipo
    from gasto g join sucursal b on b.id = g.sucursal_id
    join lateral (select * from gasto_version x where x.gasto_id = g.id and x.en <= ${corteBd}::text::timestamptz order by x.version desc limit 1) v on true
    where g.sucursal_paga_id = ${sucursalId} and g.solicitado_en <= ${corteBd}::text::timestamptz and egreso_visible(${usuarioId}, g.id)
    order by g.clave`;
  const NOTA_PREVIA: Record<string, string> = {
    sin_autorizacion_previa: "Pagado sin autorización previa", no_comprobada: "Autorización previa no comprobada", pendiente: "Pagado · autorización pendiente",
  };
  const NOTA_REEMBOLSO: Record<string, string> = {
    por_decidir: "Por decidir", presentado_de_nuevo: "Presentado de nuevo · por decidir", rechazado: "Rechazado · puede presentarse de nuevo",
    por_pagar: "Autorizado · por pagar", pagado: "Pagado · falta que lo confirme quien lo recibe",
  };
  const lista = (f: (e: (typeof estados)[number]) => string | null) =>
    estados.flatMap((e) => { const nota = f(e); return nota === null ? [] : [{ clave: e.clave, codigo: e.codigo, concepto: e.concepto, importe: e.importe, nota }]; });
  const porClave: Record<ClavePendienteGasto, GastoEnlace[]> = {
    anticipos: lista((e) => (e.anticipo ? "Fuera de caja" : null)),
    // Una revisión de Dirección cerrada (1 dic 2026) deja de ser pendiente; pedir el comprobante o una observación pendiente, no.
    comprobante: lista((e) => (e.comprobacion === "por_comprobar" ? "Por comprobar"
      : e.comprobacion === "sin_comprobante" && e.revComp !== "aceptado_sin_comprobante"
        ? (e.revComp === "comprobante_pedido" ? "Sin comprobante · comprobante pedido por Dirección" : "Sin comprobante · por revisar · Dirección") : null)),
    sin_autorizacion: lista((e) => (e.previa && e.previa !== "comprobada" && e.revAut !== "procede" && e.revAut !== "observacion_atendida"
      ? NOTA_PREVIA[e.previa] + (e.revAut === "observacion_pendiente" ? " · observación pendiente" : "") : null)),
    reembolsos: lista((e) => (e.reembolso && e.reembolso !== "recibido" ? NOTA_REEMBOLSO[e.reembolso] : null)),
  };
  const pendientes = (Object.keys(porClave) as ClavePendienteGasto[]).map((clave) => ({ clave, ...suma(porClave[clave]), lista: porClave[clave] }));
  const distintos = new Map<string, string>();
  for (const p of pendientes) for (const x of p.lista) distintos.set(x.clave, x.importe);
  return {
    movimientos: {
      gastos: { n: m.ng, importe: m.g }, anticipos: { n: m.na, importe: m.a }, cambios: { n: m.nc, importe: m.c }, reembolsos: { n: m.nr, importe: m.r },
    },
    restringidas: {
      salidas: m.rs, entradas: m.re,
      turnosCerrados: suma(cerrados.filter((c) => !c.visible)).importe,
      fueraDeCaja: suma(fuera.filter((f) => !f.visible)).importe,
    },
    turnosCerrados: { ...suma(cerradosVisibles), lista: cerradosVisibles },
    fueraDeCaja: { anticipos: suma(ant), cambio: suma(cam), lista: fueraVisible.map((x) => ({ clave: x.clave, codigo: x.codigo, concepto: x.concepto, importe: x.importe, nota: x.nota })) },
    pendientes,
    totalPendientes: { n: distintos.size, importe: pesos([...distintos.values()].reduce((n, v) => n + cent(v), 0)) },
  };
}

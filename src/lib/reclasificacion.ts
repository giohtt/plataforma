import { createHash, randomUUID } from "node:crypto";
import type postgres from "postgres";
import type { Entorno } from "./entorno";
import { errorDeDesglose, reclasificacionesDe, sucursalDe, type Categoria, type ErrorGasto, type Periodo } from "./gastos";

/**
 * Reclasificación por Dirección y «Pendientes de clasificación y revisión» (catálogo de egresos, PR 8; acordado el
 * 21 dic 2026, 11:24 y el 22 dic, 10:20; solo datos ficticios).
 *
 * - Reclasificar corrige la subcuenta de lo realmente comprado (el desglose real de un pago ya registrado). No cambia
 *   importes, fechas de pago, proveedor, autorizaciones ni movimientos de dinero: el mismo importe pasa de una subcuenta
 *   a otra, sin sumarse otra vez.
 * - Lo hace Dirección con acceso completo al egreso y alcance vigente en las dos sucursales, sin otro permiso.
 * - Motivo obligatorio y vista previa. Se conserva el registro anterior; el historial dice «Reclasificó» (distinto de
 *   «Clasificó lo declarado»). Cada consulta usa la clasificación vigente a su corte; la descarga no cierra el periodo.
 * - La nueva subcuenta: activa; con su periodo si lo requiere; sin mezclar cuentas restringidas con otras ni cuentas de
 *   «solicitud aparte» (remuneraciones); con acceso de quien reclasifica en ambas sucursales.
 * - El acceso lo determinan las restricciones vigentes de la clasificación vigente (22 dic 2026, 11:02): si reclasificar
 *   cambia quién puede consultar el egreso, la vista previa lo muestra (quién gana y quién pierde) y pide confirmación
 *   expresa. El historial se conserva completo.
 * - No resuelve la revisión de un «Cambio en lo comprado» ni autoriza un excedente o reembolso.
 */
type Sql = postgres.Sql;
type Tx = postgres.TransactionSql;

const CLAVE = /^[A-Z0-9]{2,5}-G\d{1,7}$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const texto = (v: string) => v.trim().replace(/\s+/g, " ");

export type ErrorReclasificacion = ErrorGasto | "sin_lineas" | "ya_tiene" | "confirmar_acceso" | "previa_cambio" | "sin_pago";

export type LineaReclasificable = {
  orden: number; importe: string; codigo: string; ruta: string; categoria: string; periodo: Periodo | null; reclasificada: boolean;
};
export type OpcionesReclasificacion = { lineas: LineaReclasificable[]; subcuentas: Categoria[] };

export type CambioLinea = {
  orden: number; importe: string;
  antes: { codigo: string; ruta: string; periodo: Periodo | null };
  despues: { codigo: string; ruta: string; periodo: Periodo | null };
};
export type PreviaReclasificacion = {
  lineas: CambioLinea[];
  /** Lo pagado no cambia: el mismo total antes y después. */
  total: string;
  /** Personas que hoy consultan el egreso y dejarían de hacerlo, o al revés (por la restricción). */
  pierden: string[]; ganan: string[];
  /** Para confirmar exactamente lo que se vio. */
  huella: string;
};

const periodo = (desde: string | null, hasta: string | null): Periodo | null => (desde && hasta ? { desde, hasta } : null);

/** Líneas del desglose real con su clasificación de hoy y las subcuentas posibles; null si no puede reclasificar. */
export async function opcionesReclasificacion(db: Sql | Tx, usuarioId: string, gastoId: string): Promise<OpcionesReclasificacion | null> {
  const [g] = await db<{ puede: boolean; pago: string | null; sucursal: string; paga: string }[]>`
    select puede_reclasificar(${usuarioId}, g.id) as puede, (select p.id from pago_gasto p where p.gasto_id = g.id) as pago,
           g.sucursal_id as sucursal, g.sucursal_paga_id as paga
    from gasto g where g.id = ${gastoId}`;
  if (!g?.puede || !g.pago) return null;
  const lineas = await db<(Omit<LineaReclasificable, "periodo"> & { desde: string | null; hasta: string | null })[]>`
    select x.orden, x.importe::text as importe, e.codigo, e.ruta, e.categoria, e.reclasificada,
           to_char(e.periodo_desde, 'YYYY-MM-DD') as desde, to_char(e.periodo_hasta, 'YYYY-MM-DD') as hasta
    from pago_partida x cross join lateral partida_al(x.pago_id, x.orden, now()) e where x.pago_id = ${g.pago} order by x.orden`;
  if (!lineas.length) return null; // Por clasificar: primero se clasifica lo declarado.
  return {
    lineas: lineas.map(({ desde, hasta, ...l }) => ({ ...l, periodo: periodo(desde, hasta) })),
    // Cualquier subcuenta disponible: restringida solo con acceso en ambas sucursales. La separación (todas las líneas
    // restringidas o ninguna) y quién gana o pierde acceso se revisan en la vista previa.
    subcuentas: await db<Categoria[]>`
      select c.clave, c.codigo || ' · ' || cu.nombre || ' › ' || c.nombre as nombre, c.de_prueba as "dePrueba", c.requiere_periodo as "requierePeriodo"
      from categoria_gasto c join catalogo_cuenta cu on cu.id = c.cuenta_id
      where subcuenta_seleccionable(c.clave)
        and (not cu.restringida or (acceso_restringido_en(${usuarioId}, cu.id, ${g.sucursal}) and acceso_restringido_en(${usuarioId}, cu.id, ${g.paga})))
      order by c.codigo`,
  };
}

/** Quién puede consultar hoy el egreso, entre quienes lo consultan en sus sucursales o participaron en él. */
async function consultan(tx: Tx, gastoId: string): Promise<{ id: string; nombre: string }[]> {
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

class Previa extends Error {
  constructor(readonly previa: PreviaReclasificacion) { super("previa"); }
}
/** Sale sin guardar: deshace lo insertado para la vista previa. */
class SinGuardar extends Error {
  constructor(readonly r: { ok: false; error: ErrorReclasificacion; previa?: PreviaReclasificacion }) { super("sin guardar"); }
}

/**
 * Reclasifica una o varias líneas del desglose real de un gasto pagado. Sin `confirmar`, solo calcula la vista previa
 * (con las mismas comprobaciones de la base, sin guardar). Con `confirmar`, guarda si la vista previa sigue igual y, si
 * cambia quién puede consultar el egreso, con `confirmoAcceso`.
 */
export async function reclasificarPartidas(
  sql: Sql, usuarioId: string, codigo: string,
  d: { clave: string; lineas: { orden: number; categoria: string; periodoDesde?: string; periodoHasta?: string }[]; motivo: string;
       confirmar: boolean; huella?: string; confirmoAcceso?: boolean },
  { entorno }: { entorno: Entorno },
): Promise<{ ok: true; previa: PreviaReclasificacion; guardado: boolean } | { ok: false; error: ErrorReclasificacion; previa?: PreviaReclasificacion }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!CLAVE.test(d.clave)) return { ok: false, error: "no_encontrada" };
  const motivo = texto(d.motivo ?? "");
  if (motivo.length < 5 || motivo.length > 300) return { ok: false, error: "motivo" };
  const pedidas = d.lineas.filter((l) => texto(l.categoria ?? ""));
  if (!pedidas.length || new Set(pedidas.map((l) => l.orden)).size !== pedidas.length) return { ok: false, error: "sin_lineas" };
  for (const l of pedidas) {
    const desde = texto(l.periodoDesde ?? ""), hasta = texto(l.periodoHasta ?? "");
    if (!!desde !== !!hasta || (desde && (!FECHA.test(desde) || !FECHA.test(hasta) || desde > hasta))) return { ok: false, error: "periodo" };
  }
  try {
    const guardada = await sql.begin(async (tx) => {
      const s = await sucursalDe(tx, usuarioId, codigo);
      if (!s) return { ok: false as const, error: "no_encontrada" as const };
      const [g] = await tx<{ id: string; puede: boolean; pago: string | null }[]>`
        select g.id, puede_reclasificar(${usuarioId}, g.id) as puede, (select p.id from pago_gasto p where p.gasto_id = g.id) as pago
        from gasto g where g.clave = ${d.clave} and (g.sucursal_id = ${s.id} or g.sucursal_paga_id = ${s.id}) and egreso_visible(${usuarioId}, g.id)
        for update of g`;
      if (!g) return { ok: false as const, error: "no_encontrada" as const };
      if (!g.puede) return { ok: false as const, error: "sin_permiso" as const };
      if (!g.pago) return { ok: false as const, error: "sin_pago" as const };
      await tx`select 1 from pago_gasto where id = ${g.pago} for update`;
      const antes = await consultan(tx, g.id);
      const actuales = await tx<{ orden: number; importe: string; codigo: string; ruta: string; desde: string | null; hasta: string | null }[]>`
        select x.orden, x.importe::text as importe, e.codigo, e.ruta, to_char(e.periodo_desde, 'YYYY-MM-DD') as desde, to_char(e.periodo_hasta, 'YYYY-MM-DD') as hasta
        from pago_partida x cross join lateral partida_al(x.pago_id, x.orden, now()) e where x.pago_id = ${g.pago} order by x.orden`;
      if (!actuales.length) return { ok: false as const, error: "desglose_por_clasificar" as const };
      const operacion = randomUUID();
      for (const l of pedidas) {
        if (!actuales.some((a) => a.orden === l.orden)) throw new SinGuardar({ ok: false, error: "sin_lineas" });
        await tx`insert into reclasificacion_partida (operacion, pago_id, orden, categoria, periodo_desde, periodo_hasta, codigo, nombre, ruta,
                                                     antes_codigo, antes_nombre, antes_ruta, motivo, por)
                 values (${operacion}, ${g.pago}, ${l.orden}, ${texto(l.categoria)}, ${texto(l.periodoDesde ?? "") || null}, ${texto(l.periodoHasta ?? "") || null},
                         '', '', '', '', '', '', ${motivo}, ${usuarioId})`;
      }
      await tx`set constraints reclasificacion_separada immediate`;
      const nuevas = await tx<{ orden: number; codigo: string; ruta: string; desde: string | null; hasta: string | null }[]>`
        select r.orden, r.codigo, r.ruta, to_char(r.periodo_desde, 'YYYY-MM-DD') as desde, to_char(r.periodo_hasta, 'YYYY-MM-DD') as hasta
        from reclasificacion_partida r where r.operacion = ${operacion} order by r.orden`;
      const despues = await consultan(tx, g.id);
      const lineas: CambioLinea[] = nuevas.map((n) => {
        const a = actuales.find((x) => x.orden === n.orden)!;
        return { orden: n.orden, importe: a.importe, antes: { codigo: a.codigo, ruta: a.ruta, periodo: periodo(a.desde, a.hasta) },
                 despues: { codigo: n.codigo, ruta: n.ruta, periodo: periodo(n.desde, n.hasta) } };
      });
      const total = (actuales.reduce((t, a) => t + Math.round(Number(a.importe) * 100), 0) / 100).toFixed(2);
      const pierden = antes.filter((u) => !despues.some((x) => x.id === u.id)).map((u) => u.nombre);
      const ganan = despues.filter((u) => !antes.some((x) => x.id === u.id)).map((u) => u.nombre);
      const huella = createHash("sha256").update(JSON.stringify({ lineas, pierden, ganan, motivo })).digest("hex").slice(0, 16);
      const previa: PreviaReclasificacion = { lineas, total, pierden, ganan, huella };
      if (!d.confirmar) throw new Previa(previa);
      if (d.huella !== huella) throw new SinGuardar({ ok: false, error: "previa_cambio", previa });
      if ((pierden.length || ganan.length) && !d.confirmoAcceso) throw new SinGuardar({ ok: false, error: "confirmar_acceso", previa });
      return { ok: true as const, previa, guardado: true };
    });
    // Un error dentro de la operación la deshace (incluida la vista previa que no se guarda).
    return guardada;
  } catch (e) {
    if (e instanceof Previa) return { ok: true, previa: e.previa, guardado: false };
    if (e instanceof SinGuardar) return e.r;
    if (e instanceof Error && e.message.includes("ya tiene esa subcuenta")) return { ok: false, error: "ya_tiene" };
    if (e instanceof Error && e.message.includes("Reclasificar requiere")) return { ok: false, error: "sin_permiso" };
    const x = errorDeDesglose(e);
    if (x) return { ok: false, error: x };
    throw e;
  }
}

/**
 * Pendientes de clasificación y revisión (para Dirección; no son «Mis obligaciones», que quedan para anticipos, cambio
 * y reembolsos a cargo de cada quien).
 *   - Por clasificar: lo declarado sin clasificación y lo registrado en una subcuenta de «Otros · por clasificar» (grupo
 *     99), con su clasificación de hoy.
 *   - Por revisar: «Cambio en lo comprado» sin revisión. Reclasificar no lo resuelve.
 */
export type PendienteClasificacion = { clave: string; sucursal: string; sucursalNombre: string; concepto: string; importe: string; que: string; desde: Date };
/**
 * - porClasificar y porRevisar: tareas que esta persona puede atender.
 * - revisaOtra: cambios en lo comprado de gastos a los que tiene acceso pero que no puede revisar (pagó, registró o
 *   recibió el anticipo, o le falta facultad): se muestran aparte, con «Lo revisa otra persona», sin poder resolverlos.
 */
export type Pendientes = { porClasificar: PendienteClasificacion[]; porRevisar: PendienteClasificacion[]; revisaOtra: PendienteClasificacion[] };

export async function pendientesClasificacion(db: Sql | Tx, usuarioId: string): Promise<Pendientes> {
  const porClasificar = await db<PendienteClasificacion[]>`
    select * from (
      select g.clave, s.codigo as sucursal, s.nombre as "sucursalNombre", v.concepto, sum(l.importe)::text as importe,
             'Declarado sin clasificación por ' || u.nombre || ' · ' || count(*) || case when count(*) = 1 then ' línea' else ' líneas' end as que,
             min(l.en) as desde
      from anticipo_gasto a join gasto g on g.id = a.gasto_id join sucursal s on s.id = g.sucursal_id join usuario u on u.id = a.recibe
      join lateral (select concepto from gasto_version x where x.gasto_id = g.id order by x.version desc limit 1) v on true
      join linea_comprobada l on l.anticipo_id = a.id
      where l.categoria is null and not exists (select 1 from clasificacion_linea c where c.anticipo_id = l.anticipo_id and c.orden = l.orden)
        and puede_clasificar_desglose(${usuarioId}, a.id)
      group by g.clave, s.codigo, s.nombre, v.concepto, u.nombre
      union all
      select g.clave, s.codigo, s.nombre, v.concepto, x.importe::text,
             'Registrado en ' || e.codigo || ' · ' || e.ruta, p.en
      from pago_gasto p join gasto g on g.id = p.gasto_id join sucursal s on s.id = g.sucursal_id
      join lateral (select concepto from gasto_version y where y.gasto_id = g.id and y.version = p.version) v on true
      join pago_partida x on x.pago_id = p.id cross join lateral partida_al(x.pago_id, x.orden, now()) e
      join categoria_gasto c on c.clave = e.categoria join catalogo_cuenta cu on cu.id = c.cuenta_id join catalogo_grupo gr on gr.id = cu.grupo_id
      where gr.tipo = 'por_clasificar' and puede_reclasificar(${usuarioId}, g.id)
    ) t order by desde, clave`;
  const revisar = await db<(PendienteClasificacion & { puede: boolean })[]>`
    select g.clave, s.codigo as sucursal, s.nombre as "sucursalNombre", v.concepto, p.importe::text as importe,
           'Cambio en lo comprado · por revisar' as que, p.en as desde, impedimento_revision_cambio(${usuarioId}, p.id) is null as puede
    from pago_gasto p join gasto g on g.id = p.gasto_id join sucursal s on s.id = g.sucursal_id
    join lateral (select concepto from gasto_version y where y.gasto_id = g.id and y.version = p.version) v on true
    where cambio_en_lo_comprado(p.id) and not exists (select 1 from revision_cambio_compra r where r.pago_id = p.id)
      and egreso_visible(${usuarioId}, g.id)
      and (exists (select 1 from perfiles_en_sucursal(${usuarioId}, g.sucursal_id) r where r = 'direccion')
           or exists (select 1 from perfiles_en_sucursal(${usuarioId}, g.sucursal_paga_id) r where r = 'direccion'))
    order by p.en, g.clave`;
  const sin = ({ puede: _, ...x }: PendienteClasificacion & { puede: boolean }) => x;
  return {
    porClasificar,
    porRevisar: revisar.filter((x) => x.puede).map(sin),
    revisaOtra: revisar.filter((x) => !x.puede).map((x) => ({ ...sin(x), que: "Cambio en lo comprado · Lo revisa otra persona" })),
  };
}

/** Tareas que esta persona puede atender (sin las que revisa otra persona). */
export async function cuantosPendientesClasificacion(db: Sql | Tx, usuarioId: string): Promise<{ tareas: number; otra: number }> {
  const p = await pendientesClasificacion(db, usuarioId);
  return { tareas: p.porClasificar.length + p.porRevisar.length, otra: p.revisaOtra.length };
}

export { reclasificacionesDe };

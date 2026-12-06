import type postgres from "postgres";
import type { Entorno } from "@/lib/entorno";

type Sql = postgres.Sql;

/**
 * Plazos de anticipos de una sucursal (decidido el 5 dic 2026): en horas, solo Dirección vigente en esa sucursal, sin
 * cantidades por omisión. Cada cambio con vista previa, motivo e historial; aplica solo a las entregas posteriores.
 * Sin plazos configurados no se entregan anticipos en esa sucursal (la base lo respalda, 0065).
 */
export type PlazoSucursal = { horasComprobar: number; horasCambio: number; motivo: string; por: string; en: Date };
export type PantallaPlazos = {
  codigo: string; nombre: string;
  vigente: PlazoSucursal | null;
  historial: PlazoSucursal[];
  puedeConfigurar: boolean;
};
export type ErrorPlazos = "no_encontrada" | "sin_permiso" | "horas_comprobar" | "horas_cambio" | "motivo" | "sin_cambio" | "bloqueado_produccion";
export type Previa = { antes: { horasComprobar: number; horasCambio: number } | null; despues: { horasComprobar: number; horasCambio: number } };

export async function pantallaPlazos(sql: Sql, usuarioId: string, codigo: string): Promise<PantallaPlazos | null> {
  if (!/^[A-Z0-9]{2,8}$/.test(codigo)) return null;
  const [s] = await sql<{ id: string; codigo: string; nombre: string; ver: boolean; configura: boolean }[]>`
    select s.id, s.codigo, s.nombre,
           tiene_permiso(${usuarioId}, 'gasto.consultar', s.id) or direccion_vigente_en(${usuarioId}, false, s.id) as ver,
           direccion_vigente_en(${usuarioId}, false, s.id) as configura
    from sucursal s where s.codigo = ${codigo} and tiene_permiso(${usuarioId}, 'sucursal.consultar', s.id)`;
  if (!s?.ver) return null;
  const historial = await sql<PlazoSucursal[]>`
    select p.horas_comprobar as "horasComprobar", p.horas_cambio as "horasCambio", p.motivo, u.nombre as por, p.en
    from plazo_anticipo_sucursal p join usuario u on u.id = p.por where p.sucursal_id = ${s.id} order by p.en desc, p.id desc`;
  return { codigo: s.codigo, nombre: s.nombre, vigente: historial[0] ?? null, historial: [...historial], puedeConfigurar: s.configura };
}

const horas = (v: string) => (/^\d{1,3}$/.test(v.trim()) && Number(v) >= 1 && Number(v) <= 720 ? Number(v) : null);

/** Sin `confirmar`, devuelve la vista previa; con `confirmar`, la guarda. */
export async function configurarPlazos(
  sql: Sql, usuarioId: string, codigo: string,
  d: { horasComprobar: string; horasCambio: string; motivo: string; confirmar: boolean }, { entorno }: { entorno: Entorno },
): Promise<{ ok: true; guardado: boolean; previa: Previa } | { ok: false; error: ErrorPlazos }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  const p = await pantallaPlazos(sql, usuarioId, codigo);
  if (!p) return { ok: false, error: "no_encontrada" };
  if (!p.puedeConfigurar) return { ok: false, error: "sin_permiso" };
  const hc = horas(d.horasComprobar);
  if (!hc) return { ok: false, error: "horas_comprobar" };
  const hd = horas(d.horasCambio);
  if (!hd) return { ok: false, error: "horas_cambio" };
  const motivo = d.motivo.trim();
  if (motivo.length < 5 || motivo.length > 300) return { ok: false, error: "motivo" };
  if (p.vigente && p.vigente.horasComprobar === hc && p.vigente.horasCambio === hd) return { ok: false, error: "sin_cambio" };
  const previa: Previa = { antes: p.vigente ? { horasComprobar: p.vigente.horasComprobar, horasCambio: p.vigente.horasCambio } : null,
                           despues: { horasComprobar: hc, horasCambio: hd } };
  if (!d.confirmar) return { ok: true, guardado: false, previa };
  await sql`insert into plazo_anticipo_sucursal (sucursal_id, horas_comprobar, horas_cambio, motivo, por)
            select id, ${hc}, ${hd}, ${motivo}, ${usuarioId} from sucursal where codigo = ${codigo}`;
  return { ok: true, guardado: true, previa };
}

import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import type { Entorno } from "@/lib/entorno";

type Sql = postgres.Sql;

/**
 * Catálogo operativo de egresos (decisión 9, acordada el 7 dic 2026): grupo → cuenta principal → subcuenta. No es
 * contabilidad. Solo Dirección con alcance general lo administra: crea, renombra y desactiva, siempre con vista previa,
 * motivo e historial. Los códigos los asigna la plataforma y no se reutilizan. Las categorías de prueba (grupo 00) no se
 * tocan desde aquí. La base respalda todas estas reglas (0066 y 0067).
 */
export type TipoEgreso = "operativo" | "equipo_obras" | "mercancia" | "impuestos" | "deposito" | "por_clasificar" | "prueba";
export const NOMBRE_TIPO: Record<TipoEgreso, string> = {
  operativo: "Gastos operativos",
  equipo_obras: "Compras de equipo y obras",
  mercancia: "Mercancía para venta",
  impuestos: "Impuestos y contribuciones",
  deposito: "Depósitos recuperables y otros movimientos patrimoniales",
  por_clasificar: "Por clasificar",
  prueba: "Categorías de prueba",
};
/** Bloque de códigos de grupo de cada tipo de egreso (el tipo de prueba no se crea desde aquí). */
const BLOQUE: Record<Exclude<TipoEgreso, "prueba">, [number, number]> = {
  operativo: [10, 49], equipo_obras: [50, 59], mercancia: [60, 69], impuestos: [70, 79], deposito: [80, 89], por_clasificar: [99, 99],
};
export const TIPOS_CREABLES = Object.keys(BLOQUE) as Exclude<TipoEgreso, "prueba">[];

export type Subcuenta = { codigo: string; clave: string; nombre: string; activa: boolean; requierePeriodo: boolean };
export type Cuenta = { codigo: string; nombre: string; activa: boolean; restringida: boolean; solicitudAparte: boolean; subcuentas: Subcuenta[] };
export type Grupo = { codigo: string; nombre: string; tipo: TipoEgreso; activo: boolean; dePrueba: boolean; cuentas: Cuenta[] };
export type CambioCatalogo = {
  nivel: "grupo" | "cuenta" | "subcuenta"; accion: "crear" | "renombrar" | "desactivar" | "reactivar" | "restringir" | "quitar_restriccion" | "requerir_periodo" | "quitar_periodo" | "marcar_aparte" | "quitar_aparte"; codigo: string;
  nombreAnterior: string | null; nombreNuevo: string | null; motivo: string; por: string; en: Date;
};
export type PantallaCatalogo = { grupos: Grupo[]; historial: CambioCatalogo[] };

export type AccionCatalogo = "crear_grupo" | "crear_cuenta" | "crear_subcuenta" | "renombrar" | "desactivar" | "reactivar" | "restringir" | "quitar_restriccion"
  | "requerir_periodo" | "quitar_periodo" | "marcar_aparte" | "quitar_aparte";
export type ErrorCatalogo =
  | "sin_permiso" | "bloqueado_produccion" | "accion" | "tipo" | "destino" | "prueba" | "nombre" | "nombre_repetido"
  | "motivo" | "sin_cambio" | "inactivo" | "ya_inactivo" | "ya_activo" | "sin_codigos" | "codigo_cambio"
  | "ya_restringida" | "no_restringida" | "confirmar_quitar" | "ya_requiere" | "no_requiere" | "ya_aparte" | "no_aparte";
export type PreviaCatalogo = {
  accion: AccionCatalogo; codigo: string; nivel: CambioCatalogo["nivel"]; ruta: string[];
  nombreAnterior: string | null; nombreNuevo: string | null; tipo: TipoEgreso | null;
  /** Al desactivar: subcuentas activas que dejan de poder elegirse y gastos ya registrados con ellas (los conservan). */
  subcuentasAfectadas: number; gastosRegistrados: number;
  /** Al reactivar: subcuentas que vuelven a poder elegirse, y si un nivel superior sigue desactivado. */
  quedanDisponibles: number; superiorInactivo: boolean;
  /**
   * Al marcar o desmarcar una cuenta restringida (8 dic 2026): gastos registrados con sus subcuentas (se ocultan a quien
   * no tiene acceso, o vuelven a verse), personas con acceso vigente a ella y obligaciones en curso de esos gastos.
   */
  /** «Requiere periodo» (17 dic 2026): al crear una subcuenta, o al cambiarlo, y cuántas solicitudes sin pagar la usan (no cambian). */
  requierePeriodo: boolean | null;
  periodo: { sinPagar: number } | null;
  /** «Va en solicitud aparte» (20 dic 2026): subcuentas que la heredan y solicitudes sin pagar de la cuenta (no cambian). */
  aparte: { subcuentas: number; sinPagar: number } | null;
  restriccion: {
    gastos: number; obligaciones: number; conAcceso: string[];
    /** Sucursales de esos gastos (beneficiada o que paga), con cuántos. */
    sucursales: string[];
    /** Quienes hoy los consultan y no tienen acceso: dejarán de verlos al marcar (o volverán a verlos al desmarcar). */
    cambianDeVista: string[];
    /** Quien marca todavía no tiene acceso vigente a esta cuenta en todas esas sucursales: también dejará de verlos. */
    sinAccesoQuienMarca: boolean;
  } | null;
};

export async function esDireccionGeneral(sql: Sql, usuarioId: string): Promise<boolean> {
  const [r] = await sql<{ ok: boolean }[]>`select direccion_general_vigente(${usuarioId}) as ok`;
  return r.ok;
}

export async function pantallaCatalogo(sql: Sql, usuarioId: string): Promise<PantallaCatalogo | null> {
  if (!(await esDireccionGeneral(sql, usuarioId))) return null;
  const grupos = await sql<{ id: string; codigo: string; nombre: string; tipo: TipoEgreso; activo: boolean; dePrueba: boolean }[]>`
    select id, codigo, nombre, tipo::text as tipo, activo, de_prueba as "dePrueba" from catalogo_grupo order by codigo`;
  const cuentas = await sql<{ id: string; grupoId: string; codigo: string; nombre: string; activa: boolean; restringida: boolean; solicitudAparte: boolean }[]>`
    select id, grupo_id as "grupoId", codigo, nombre, activa, restringida, solicitud_aparte as "solicitudAparte" from catalogo_cuenta order by codigo`;
  const subs = await sql<{ cuentaId: string; codigo: string; clave: string; nombre: string; activa: boolean; requierePeriodo: boolean }[]>`
    select cuenta_id as "cuentaId", codigo, clave, nombre, activa, requiere_periodo as "requierePeriodo" from categoria_gasto order by codigo`;
  const historial = await sql<CambioCatalogo[]>`
    select c.nivel, c.accion, c.codigo, c.nombre_anterior as "nombreAnterior", c.nombre_nuevo as "nombreNuevo", c.motivo, u.nombre as por, c.en
    from catalogo_cambio c join usuario u on u.id = c.por order by c.en desc, c.id desc`;
  return {
    grupos: grupos.map((g) => ({
      codigo: g.codigo, nombre: g.nombre, tipo: g.tipo, activo: g.activo, dePrueba: g.dePrueba,
      cuentas: cuentas.filter((c) => c.grupoId === g.id).map((c) => ({
        codigo: c.codigo, nombre: c.nombre, activa: c.activa, restringida: c.restringida, solicitudAparte: c.solicitudAparte,
        subcuentas: subs.filter((s) => s.cuentaId === c.id).map(({ codigo, clave, nombre, activa, requierePeriodo }) => ({ codigo, clave, nombre, activa, requierePeriodo })),
      })),
    })),
    historial: [...historial],
  };
}

const limpiarNombre = (v: string) => v.normalize("NFC").replace(/\s+/g, " ").trim();
const nivelDe = (codigo: string): CambioCatalogo["nivel"] | null =>
  /^\d{2}$/.test(codigo) ? "grupo" : /^\d{2}\.\d{2}$/.test(codigo) ? "cuenta" : /^\d{2}\.\d{2}\.\d{2}$/.test(codigo) ? "subcuenta" : null;
/** Clave interna de una subcuenta nueva: solo letras y guiones bajos (regla de 0047), derivada de su código, que es único. */
const claveDe = (codigo: string) => "egreso_" + codigo.replace(/\./g, "_").replace(/\d/g, (d) => "abcdefghij"[Number(d)]);
const siguiente = (usados: string[], min: number, max: number) => {
  const n = usados.length ? Math.max(...usados.map(Number)) + 1 : min;
  return n > max ? null : String(n).padStart(2, "0");
};

type Elemento = { nivel: CambioCatalogo["nivel"]; id: string; codigo: string; nombre: string; activo: boolean; dePrueba: boolean; ruta: string[]; grupoActivo: boolean; cuentaActiva: boolean;
                  restringida?: boolean; requierePeriodo?: boolean; solicitudAparte?: boolean };

async function buscar(db: Sql | postgres.TransactionSql, codigo: string, bloquear = false): Promise<Elemento | null> {
  const nivel = nivelDe(codigo);
  if (!nivel) return null;
  const para = bloquear ? db`for update` : db``;
  if (nivel === "grupo") {
    const [g] = await db<{ id: string; nombre: string; activo: boolean; de_prueba: boolean }[]>`
      select id, nombre, activo, de_prueba from catalogo_grupo where codigo = ${codigo} ${para}`;
    return g ? { nivel, id: g.id, codigo, nombre: g.nombre, activo: g.activo, dePrueba: g.de_prueba, ruta: [`${codigo} · ${g.nombre}`], grupoActivo: g.activo, cuentaActiva: true } : null;
  }
  if (nivel === "cuenta") {
    const [c] = await db<{ id: string; nombre: string; activa: boolean; grupo: string; grupo_codigo: string; grupo_activo: boolean; de_prueba: boolean; restringida: boolean; solicitud_aparte: boolean }[]>`
      select c.id, c.nombre, c.activa, c.restringida, c.solicitud_aparte, g.nombre as grupo, g.codigo as grupo_codigo, g.activo as grupo_activo, g.de_prueba
      from catalogo_cuenta c join catalogo_grupo g on g.id = c.grupo_id where c.codigo = ${codigo} ${bloquear ? db`for update of c` : db``}`;
    return c ? { nivel, id: c.id, codigo, nombre: c.nombre, activo: c.activa, dePrueba: c.de_prueba,
                 ruta: [`${c.grupo_codigo} · ${c.grupo}`, `${codigo} · ${c.nombre}`], grupoActivo: c.grupo_activo, cuentaActiva: c.activa,
                 restringida: c.restringida, solicitudAparte: c.solicitud_aparte } : null;
  }
  const [s] = await db<{ clave: string; nombre: string; activa: boolean; cuenta: string; cuenta_codigo: string; cuenta_activa: boolean; grupo: string; grupo_codigo: string; grupo_activo: boolean; de_prueba: boolean; requiere_periodo: boolean }[]>`
    select s.clave, s.nombre, s.activa, s.requiere_periodo, c.nombre as cuenta, c.codigo as cuenta_codigo, c.activa as cuenta_activa,
           g.nombre as grupo, g.codigo as grupo_codigo, g.activo as grupo_activo, s.de_prueba
    from categoria_gasto s join catalogo_cuenta c on c.id = s.cuenta_id join catalogo_grupo g on g.id = c.grupo_id
    where s.codigo = ${codigo} ${bloquear ? db`for update of s` : db``}`;
  return s ? { nivel, id: s.clave, codigo, nombre: s.nombre, activo: s.activa, dePrueba: s.de_prueba,
               ruta: [`${s.grupo_codigo} · ${s.grupo}`, `${s.cuenta_codigo} · ${s.cuenta}`, `${codigo} · ${s.nombre}`],
               grupoActivo: s.grupo_activo, cuentaActiva: s.cuenta_activa, requierePeriodo: s.requiere_periodo } : null;
}

type Datos = {
  accion: string; destino: string; nombre: string; tipo: string; motivo: string; codigoEsperado: string; nombreEsperado?: string; confirmar: boolean;
  /** Quitar la restricción exige marcar expresamente que se entiende el efecto. */
  confirmarQuitar?: boolean;
  /** Al crear una subcuenta: si requiere el periodo que cubre (ninguna opción viene marcada). */
  requierePeriodo?: boolean;
  /** Lo que mostró la vista previa: si cambió, se muestra de nuevo antes de guardar. */
  requierePeriodoEsperado?: boolean;
};
type Plan = { previa: PreviaCatalogo; padre: Elemento | null; objetivo: Elemento | null };

/** Calcula lo que haría el cambio (código, ruta y efectos), con los datos tal como están en `db`. */
async function planear(db: Sql | postgres.TransactionSql, d: Datos, bloquear: boolean, usuarioId: string): Promise<{ ok: true; plan: Plan } | { ok: false; error: ErrorCatalogo }> {
  const accion = d.accion as AccionCatalogo;
  if (!["crear_grupo", "crear_cuenta", "crear_subcuenta", "renombrar", "desactivar", "reactivar", "restringir", "quitar_restriccion", "requerir_periodo", "quitar_periodo",
    "marcar_aparte", "quitar_aparte"].includes(accion)) return { ok: false, error: "accion" };
  const nombre = limpiarNombre(d.nombre);
  const necesitaNombre = !["desactivar", "reactivar", "restringir", "quitar_restriccion", "requerir_periodo", "quitar_periodo", "marcar_aparte", "quitar_aparte"].includes(accion);
  if (necesitaNombre && (nombre.length < 2 || nombre.length > 80)) return { ok: false, error: "nombre" };
  const base = { accion, subcuentasAfectadas: 0, gastosRegistrados: 0, quedanDisponibles: 0, superiorInactivo: false, tipo: null, nombreAnterior: null, restriccion: null,
                 requierePeriodo: null, periodo: null, aparte: null } as const;

  if (accion === "crear_grupo") {
    const tipo = d.tipo as Exclude<TipoEgreso, "prueba">;
    if (!TIPOS_CREABLES.includes(tipo)) return { ok: false, error: "tipo" };
    if (bloquear) await db`lock table catalogo_grupo in share row exclusive mode`;
    const [min, max] = BLOQUE[tipo];
    const usados = (await db<{ codigo: string }[]>`select codigo from catalogo_grupo where codigo between ${String(min).padStart(2, "0")} and ${String(max).padStart(2, "0")}`).map((r) => r.codigo);
    const codigo = siguiente(usados, min, max);
    if (!codigo) return { ok: false, error: "sin_codigos" };
    if ((await db`select 1 from catalogo_grupo where lower(nombre) = lower(${nombre})`).length) return { ok: false, error: "nombre_repetido" };
    return { ok: true, plan: { padre: null, objetivo: null, previa: { ...base, tipo, codigo, nivel: "grupo", ruta: [`${codigo} · ${nombre}`], nombreNuevo: nombre } } };
  }

  const elemento = await buscar(db, d.destino, bloquear);
  if (!elemento) return { ok: false, error: "destino" };
  if (elemento.dePrueba) return { ok: false, error: "prueba" };

  if (accion === "crear_cuenta" || accion === "crear_subcuenta") {
    const esperado = accion === "crear_cuenta" ? "grupo" : "cuenta";
    if (elemento.nivel !== esperado) return { ok: false, error: "destino" };
    if (!elemento.activo || !elemento.grupoActivo) return { ok: false, error: "inactivo" };
    const hijos = accion === "crear_cuenta"
      ? await db<{ codigo: string; nombre: string }[]>`select codigo, nombre from catalogo_cuenta where grupo_id = ${elemento.id}`
      : await db<{ codigo: string; nombre: string }[]>`select codigo, nombre from categoria_gasto where cuenta_id = ${elemento.id}`;
    const parte = siguiente(hijos.map((h) => h.codigo.slice(-2)), 1, 99);
    if (!parte) return { ok: false, error: "sin_codigos" };
    if (hijos.some((h) => h.nombre.toLowerCase() === nombre.toLowerCase())) return { ok: false, error: "nombre_repetido" };
    const codigo = `${elemento.codigo}.${parte}`;
    return { ok: true, plan: { padre: elemento, objetivo: null, previa: {
      ...base, codigo, nivel: accion === "crear_cuenta" ? "cuenta" : "subcuenta", ruta: [...elemento.ruta, `${codigo} · ${nombre}`], nombreNuevo: nombre,
      requierePeriodo: accion === "crear_subcuenta" ? Boolean(d.requierePeriodo) : null,
    } } };
  }

  if (accion === "renombrar") {
    if (nombre === elemento.nombre) return { ok: false, error: "sin_cambio" };
    const repetido = elemento.nivel === "grupo"
      ? await db`select 1 from catalogo_grupo where lower(nombre) = lower(${nombre}) and id <> ${elemento.id}`
      : elemento.nivel === "cuenta"
        ? await db`select 1 from catalogo_cuenta c where lower(c.nombre) = lower(${nombre}) and c.id <> ${elemento.id}
                   and c.grupo_id = (select grupo_id from catalogo_cuenta where id = ${elemento.id})`
        : await db`select 1 from categoria_gasto s where lower(s.nombre) = lower(${nombre}) and s.clave <> ${elemento.id}
                   and s.cuenta_id = (select cuenta_id from categoria_gasto where clave = ${elemento.id})`;
    if (repetido.length) return { ok: false, error: "nombre_repetido" };
    return { ok: true, plan: { padre: null, objetivo: elemento, previa: {
      ...base, codigo: elemento.codigo, nivel: elemento.nivel, ruta: elemento.ruta, nombreAnterior: elemento.nombre, nombreNuevo: nombre,
    } } };
  }

  if (accion === "requerir_periodo" || accion === "quitar_periodo") {
    if (elemento.nivel !== "subcuenta") return { ok: false, error: "destino" };
    if (accion === "requerir_periodo" && elemento.requierePeriodo) return { ok: false, error: "ya_requiere" };
    if (accion === "quitar_periodo" && !elemento.requierePeriodo) return { ok: false, error: "no_requiere" };
    // Solicitudes sin pagar cuya versión vigente usa la subcuenta: no cambian; al corregirlas se aplican las reglas vigentes.
    const [x] = await db<{ n: number }[]>`
      select count(*)::int as n from gasto g
      join lateral (select categoria from gasto_version v where v.gasto_id = g.id order by v.version desc limit 1) v on true
      where v.categoria = ${elemento.id} and not exists (select 1 from pago_gasto p where p.gasto_id = g.id)`;
    return { ok: true, plan: { padre: null, objetivo: elemento, previa: {
      ...base, codigo: elemento.codigo, nivel: "subcuenta", ruta: elemento.ruta, nombreNuevo: null,
      requierePeriodo: accion === "requerir_periodo", periodo: { sinPagar: x.n },
    } } };
  }

  if (accion === "marcar_aparte" || accion === "quitar_aparte") {
    if (elemento.nivel !== "cuenta") return { ok: false, error: "destino" };
    if (accion === "marcar_aparte" && elemento.solicitudAparte) return { ok: false, error: "ya_aparte" };
    if (accion === "quitar_aparte" && !elemento.solicitudAparte) return { ok: false, error: "no_aparte" };
    const [x] = await db<{ subcuentas: number; sin_pagar: number }[]>`
      select (select count(*)::int from categoria_gasto where cuenta_id = ${elemento.id}) as subcuentas,
             (select count(*)::int from gasto g
              join lateral (select categoria from gasto_version v where v.gasto_id = g.id order by v.version desc limit 1) v on true
              join categoria_gasto s on s.clave = v.categoria
              where s.cuenta_id = ${elemento.id} and not exists (select 1 from pago_gasto p where p.gasto_id = g.id)) as sin_pagar`;
    return { ok: true, plan: { padre: null, objetivo: elemento, previa: {
      ...base, codigo: elemento.codigo, nivel: "cuenta", ruta: elemento.ruta, nombreNuevo: null, aparte: { subcuentas: x.subcuentas, sinPagar: x.sin_pagar },
    } } };
  }

  if (accion === "restringir" || accion === "quitar_restriccion") {
    if (elemento.nivel !== "cuenta") return { ok: false, error: "destino" };
    if (accion === "restringir" && elemento.restringida) return { ok: false, error: "ya_restringida" };
    if (accion === "quitar_restriccion" && !elemento.restringida) return { ok: false, error: "no_restringida" };
    const [efecto] = await db<{ gastos: number; obligaciones: number }[]>`
      with gs as (select distinct v.gasto_id from gasto_version v join categoria_gasto s on s.clave = v.categoria where s.cuenta_id = ${elemento.id})
      select (select count(*)::int from gs) as gastos,
             (select count(*)::int from anticipo_gasto a
              where a.gasto_id in (select gasto_id from gs)
                and (not exists (select 1 from anticipo_comprobado k where k.anticipo_id = a.id)
                     or exists (select 1 from anticipo_comprobado k where k.anticipo_id = a.id
                                and k.cambio > (select coalesce(sum(x.importe), 0) from anticipo_cambio x where x.anticipo_id = a.id))))
             + (select count(*)::int from reembolso_gasto r join pago_gasto p on p.id = r.pago_id
                where p.gasto_id in (select gasto_id from gs) and not exists (select 1 from reembolso_recibido x where x.reembolso_id = r.id)) as obligaciones`;
    const conAcceso = (await db<{ texto: string }[]>`
      select u.nombre || case when a.todas_las_sucursales then ' · todas las sucursales'
                              else ' · ' || (select string_agg(s.nombre, ', ' order by s.nombre) from sucursal s where s.id = any (a.sucursales)) end as texto
      from acceso_restringido a join usuario u on u.id = a.usuario_id
      where a.revocado_en is null and a.vigente_desde <= now() and (a.vigente_hasta is null or a.vigente_hasta > now()) and u.activo
        and (a.todas_las_cuentas or ${elemento.id}::uuid = any (a.cuentas))
      order by u.nombre`).map((x) => x.texto);
    // Sucursales de esos gastos, y quiénes hoy pueden consultarlos en alguna de ellas sin tener acceso a esta cuenta ahí.
    const sucursales = await db<{ id: string; texto: string }[]>`
      with gs as (select distinct g.id, g.sucursal_id, g.sucursal_paga_id from gasto g join gasto_version v on v.gasto_id = g.id
                  join categoria_gasto s on s.clave = v.categoria where s.cuenta_id = ${elemento.id}),
           ss as (select sucursal_id as id from gs union select sucursal_paga_id from gs)
      select s.id, s.nombre || ' (' || (select count(*) from gs where gs.sucursal_id = s.id or gs.sucursal_paga_id = s.id) || ')' as texto
      from sucursal s join ss on ss.id = s.id order by s.nombre`;
    const ids = sucursales.map((x) => x.id);
    const cambianDeVista = ids.length ? (await db<{ nombre: string }[]>`
      select u.nombre from usuario u
      where u.activo and exists (
        select 1 from permisos_por_sucursal(u.id) p
        where p.permiso = 'gasto.consultar' and p.sucursal_id = any (${ids}::uuid[]) and not acceso_restringido_en(u.id, ${elemento.id}, p.sucursal_id))
      order by u.nombre limit 51`).map((x) => x.nombre) : [];
    const [{ sin }] = await db<{ sin: boolean }[]>`
      select ${ids.length ? db`exists (select 1 from unnest(${ids}::uuid[]) x(id) where not acceso_restringido_en(${usuarioId}, ${elemento.id}, x.id))`
                          : db`not exists (select 1 from acceso_restringido a where a.usuario_id = ${usuarioId} and a.revocado_en is null
                                           and (a.vigente_hasta is null or a.vigente_hasta > now()) and (a.todas_las_cuentas or ${elemento.id}::uuid = any (a.cuentas)))`} as sin`;
    return { ok: true, plan: { padre: null, objetivo: elemento, previa: {
      ...base, codigo: elemento.codigo, nivel: elemento.nivel, ruta: elemento.ruta, nombreNuevo: null,
      restriccion: { ...efecto, conAcceso, sucursales: sucursales.map((x) => x.texto), cambianDeVista, sinAccesoQuienMarca: sin },
    } } };
  }

  if (accion === "reactivar") {
    if (elemento.activo) return { ok: false, error: "ya_activo" };
    // Después de reactivar, una subcuenta queda disponible solo si ella y todos sus niveles superiores están activos.
    const superiorInactivo = elemento.nivel === "cuenta" ? !elemento.grupoActivo
      : elemento.nivel === "subcuenta" ? !(elemento.cuentaActiva && elemento.grupoActivo) : false;
    const [{ n }] = await db<{ n: number }[]>`
      select count(*)::int as n from categoria_gasto s join catalogo_cuenta c on c.id = s.cuenta_id join catalogo_grupo g on g.id = c.grupo_id
      where ${elemento.nivel === "grupo" ? db`g.id = ${elemento.id} and s.activa and c.activa`
            : elemento.nivel === "cuenta" ? db`c.id = ${elemento.id} and s.activa and g.activo`
            : db`s.clave = ${elemento.id} and c.activa and g.activo`}`;
    return { ok: true, plan: { padre: null, objetivo: elemento, previa: {
      ...base, codigo: elemento.codigo, nivel: elemento.nivel, ruta: elemento.ruta, nombreNuevo: null, quedanDisponibles: n, superiorInactivo,
    } } };
  }

  // Desactivar.
  if (!elemento.activo) return { ok: false, error: "ya_inactivo" };
  const filtro = elemento.nivel === "grupo"
    ? db`c.grupo_id = ${elemento.id}` : elemento.nivel === "cuenta" ? db`c.id = ${elemento.id}` : db`s.clave = ${elemento.id}`;
  const [efecto] = await db<{ subcuentas: number; gastos: number }[]>`
    select count(*) filter (where s.activa)::int as subcuentas,
           (select count(distinct v.gasto_id)::int from gasto_version v where v.categoria in (
              select s2.clave from categoria_gasto s2 join catalogo_cuenta c2 on c2.id = s2.cuenta_id
              where ${elemento.nivel === "grupo" ? db`c2.grupo_id = ${elemento.id}` : elemento.nivel === "cuenta" ? db`c2.id = ${elemento.id}` : db`s2.clave = ${elemento.id}`})) as gastos
    from categoria_gasto s join catalogo_cuenta c on c.id = s.cuenta_id where ${filtro}`;
  return { ok: true, plan: { padre: null, objetivo: elemento, previa: {
    ...base, codigo: elemento.codigo, nivel: elemento.nivel, ruta: elemento.ruta, nombreNuevo: null,
    subcuentasAfectadas: efecto.subcuentas, gastosRegistrados: efecto.gastos,
  } } };
}

/** Sin `confirmar`, devuelve la vista previa; con `confirmar`, guarda el cambio y su renglón de historial juntos. */
export async function cambiarCatalogo(
  sql: Sql, usuarioId: string, d: Datos, { entorno }: { entorno: Entorno },
): Promise<{ ok: true; guardado: boolean; previa: PreviaCatalogo } | { ok: false; error: ErrorCatalogo; previa?: PreviaCatalogo }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!(await esDireccionGeneral(sql, usuarioId))) return { ok: false, error: "sin_permiso" };
  const motivo = d.motivo.trim();
  if (motivo.length < 5 || motivo.length > 300) return { ok: false, error: "motivo" };
  if (!d.confirmar) {
    const r = await planear(sql, d, false, usuarioId);
    return r.ok ? { ok: true, guardado: false, previa: r.plan.previa } : r;
  }
  return sql.begin(async (tx) => {
    const r = await planear(tx, d, true, usuarioId);
    if (!r.ok) return r;
    const { previa, padre, objetivo } = r.plan;
    // Si el catálogo o lo escrito cambió entre la vista previa y la confirmación, se muestra la vista previa nueva.
    if (previa.codigo !== d.codigoEsperado || (previa.nombreNuevo ?? "") !== (d.nombreEsperado ?? "")
        || (previa.accion === "crear_subcuenta" && Boolean(previa.requierePeriodo) !== Boolean(d.requierePeriodoEsperado))) {
      return { ok: false as const, error: "codigo_cambio" as const, previa };
    }
    if (previa.accion === "quitar_restriccion" && !d.confirmarQuitar) return { ok: false as const, error: "confirmar_quitar" as const, previa };
    const accionHistorial = previa.accion.startsWith("crear") ? "crear" : previa.accion;
    const objeto = previa.accion === "crear_grupo" || previa.accion === "crear_cuenta" ? randomUUID()
      : previa.accion === "crear_subcuenta" ? claveDe(previa.codigo) : objetivo!.id;
    await tx`insert into catalogo_cambio (nivel, objeto, accion, codigo, nombre_anterior, nombre_nuevo, motivo, por)
             values (${previa.nivel}, ${objeto}, ${accionHistorial}, ${previa.codigo}, ${previa.nombreAnterior}, ${previa.nombreNuevo}, ${motivo}, ${usuarioId})`;
    if (previa.accion === "crear_subcuenta" && previa.requierePeriodo) {
      await tx`insert into catalogo_cambio (nivel, objeto, accion, codigo, motivo, por)
               values ('subcuenta', ${objeto}, 'requerir_periodo', ${previa.codigo}, ${motivo}, ${usuarioId})`;
    }
    if (previa.accion === "crear_grupo") {
      await tx`insert into catalogo_grupo (id, codigo, nombre, tipo, de_prueba) values (${objeto}, ${previa.codigo}, ${previa.nombreNuevo}, ${previa.tipo}::tipo_egreso, false)`;
    } else if (previa.accion === "crear_cuenta") {
      await tx`insert into catalogo_cuenta (id, grupo_id, codigo, nombre) values (${objeto}, ${padre!.id}, ${previa.codigo}, ${previa.nombreNuevo})`;
    } else if (previa.accion === "crear_subcuenta") {
      const [{ orden }] = await tx<{ orden: number }[]>`select coalesce(max(orden), 0) + 1 as orden from categoria_gasto`;
      await tx`insert into categoria_gasto (clave, nombre, de_prueba, orden, cuenta_id, codigo, requiere_periodo)
               values (${objeto}, ${previa.nombreNuevo}, false, ${orden}, ${padre!.id}, ${previa.codigo}, ${Boolean(previa.requierePeriodo)})`;
    } else {
      const tabla = tx(previa.nivel === "grupo" ? "catalogo_grupo" : previa.nivel === "cuenta" ? "catalogo_cuenta" : "categoria_gasto");
      const llave = tx(previa.nivel === "subcuenta" ? "clave" : "id");
      const activo = tx(previa.nivel === "grupo" ? "activo" : "activa");
      if (previa.accion === "renombrar") await tx`update ${tabla} set nombre = ${previa.nombreNuevo} where ${llave} = ${objeto}`;
      else if (previa.accion === "marcar_aparte" || previa.accion === "quitar_aparte") {
        await tx`update catalogo_cuenta set solicitud_aparte = ${previa.accion === "marcar_aparte"} where id = ${objeto}`;
      } else if (previa.accion === "requerir_periodo" || previa.accion === "quitar_periodo") {
        await tx`update categoria_gasto set requiere_periodo = ${previa.accion === "requerir_periodo"} where clave = ${objeto}`;
      } else if (previa.accion === "restringir" || previa.accion === "quitar_restriccion") {
        await tx`update catalogo_cuenta set restringida = ${previa.accion === "restringir"} where id = ${objeto}`;
      } else await tx`update ${tabla} set ${activo} = ${previa.accion === "reactivar"} where ${llave} = ${objeto}`;
    }
    return { ok: true as const, guardado: true, previa };
  });
}

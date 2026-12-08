import type postgres from "postgres";
import { generarToken, huellaToken } from "@/lib/tokens";
import { normalizarCorreo } from "@/lib/autenticacion";
import type { Entorno } from "@/lib/entorno";
import { esIdentificadorValido, NOMBRE_PERFIL, type Rol } from "@/lib/permisos";

/**
 * Sección «Usuarios, roles y permisos» (aprobada el 19 nov 2026, 16:22; solo datos ficticios).
 *
 * - Cada persona tiene una sola cuenta y puede reunir varios perfiles. Los perfiles son la base; a cada persona se le
 *   pueden sumar permisos (facultades) y quitar permisos (restricciones), aunque vengan en su perfil. Una restricción
 *   prevalece siempre (la base la aplica en tiene_permiso).
 * - Sucursales elegidas expresamente: una, varias o «todas» (incluye las que se abran después).
 * - Antes de guardar se muestra cómo quedarán sus permisos y sucursales: el cambio se aplica en una transacción que se
 *   deshace, se calcula el resultado con las mismas funciones de la base y se compara con lo de antes.
 * - Todo cambio queda en el historial (quién, cuándo, qué y motivo). Cada operación vuelve a comprobar el permiso en el
 *   servidor; ocultar botones es solo comodidad.
 * - Invitaciones de un solo uso por 48 horas; generar otra invalida la anterior.
 * - Autorización personal (máximo 90 días, renovable) para que Dirección revise lo que le tocó participar.
 * - Siempre queda una cuenta activa que administra accesos sin vencimiento (lo exige la base).
 */
type Sql = postgres.Sql;
type Tx = postgres.TransactionSql;

export const HORAS_INVITACION = 48;
export const DIAS_AUTORREVISION = 90;
const ZONA = "America/Mexico_City";

// ---------------------------------------------------------------------------
// Áreas y tipo de cada permiso (para agrupar en pantalla)
// ---------------------------------------------------------------------------
export const AREAS = [
  "Cuentas y accesos", "Sucursales y configuración", "Cobros y visitas", "Expedientes", "Control de acceso", "Efectivo y turnos",
  "Diferencias", "Fondos", "Retiros", "Sobres, buzón y depósitos", "Gastos", "Reportes",
] as const;
export type Area = (typeof AREAS)[number];
export type TipoPermiso = "Consultar" | "Registrar" | "Revisar" | "Autorizar";

export function areaDe(clave: string): Area {
  if (clave === "caja.retirar" || clave.startsWith("retiro.")) return "Retiros";
  if (clave.startsWith("usuario.") || clave === "historial.consultar") return "Cuentas y accesos";
  if (clave.startsWith("sucursal.") || clave.startsWith("promocion.") || clave === "historial.cobertura") return "Sucursales y configuración";
  if (clave.startsWith("visita.") || clave.startsWith("cobro.") || clave.startsWith("pase.") || clave.startsWith("beneficio.") || clave === "autorizacion.devolucion") return "Cobros y visitas";
  if (clave.startsWith("visitante.")) return "Expedientes";
  if (clave.startsWith("acceso.")) return "Control de acceso";
  if (clave.startsWith("turno.") || clave.startsWith("caja.")) return "Efectivo y turnos";
  if (clave.startsWith("diferencia.")) return "Diferencias";
  if (clave.startsWith("fondo.")) return "Fondos";
  if (clave.startsWith("sobre.") || clave.startsWith("custodia.")) return "Sobres, buzón y depósitos";
  if (clave.startsWith("gasto.") || clave === "autorizacion.gasto") return "Gastos";
  return "Reportes";
}
export function tipoDe(clave: string, esAutorizacion: boolean): TipoPermiso {
  if (esAutorizacion || /autorizar|asignar/.test(clave)) return "Autorizar";
  if (/consultar|buscar|^reporte\.|resumen|historial_general/.test(clave)) return "Consultar";
  if (/revisar|verificar|comprobar|resolver/.test(clave)) return "Revisar";
  return "Registrar";
}

// ---------------------------------------------------------------------------
// Permisos de quien administra
// ---------------------------------------------------------------------------
export type Facultades = { crear: boolean; editar: boolean; asignar: boolean; restablecer: boolean };
export async function facultadesAdministrar(db: Sql | Tx, usuarioId: string): Promise<Facultades> {
  const [f] = await db<Facultades[]>`
    select tiene_permiso(${usuarioId}, 'usuario.crear', null) as crear, tiene_permiso(${usuarioId}, 'usuario.editar', null) as editar,
           tiene_permiso(${usuarioId}, 'usuario.asignar', null) as asignar, tiene_permiso(${usuarioId}, 'usuario.restablecer', null) as restablecer`;
  return f;
}
const algunaFacultad = (f: Facultades) => f.crear || f.editar || f.asignar || f.restablecer;

// ---------------------------------------------------------------------------
// Resumen de lo que puede hacer una persona (calculado con tiene_permiso)
// ---------------------------------------------------------------------------
export type LimiteAplicado = { limite: string; sucursales: string[]; futuras: boolean };
export type PermisoEfectivo = {
  clave: string; descripcion: string; area: Area; tipo: TipoPermiso;
  /** Vale en todas las sucursales, incluidas las futuras (por perfil o permiso en «todas»). */
  todas: boolean;
  /** Sucursales donde lo tiene hoy. */
  sucursales: string[];
  /** Con «todas»: sucursales de hoy donde NO lo tiene (restricción por sucursal). */
  excepto: string[];
  /** Permisos de autorizar: el límite que realmente aplica en cada sucursal (el mayor vigente que la cubre). */
  limites: LimiteAplicado[];
  /** Consultar egresos restringidos (8 dic 2026): dónde vale, por cuentas y sucursales, en texto. */
  nota?: string;
};
export type ResumenPermisos = { permisos: PermisoEfectivo[]; sucursales: string[]; todasLasSucursales: boolean; exceptoSucursales: string[] };

export async function resumenPermisos(db: Sql | Tx, usuarioId: string): Promise<ResumenPermisos> {
  const permisos = await db<{ clave: string; descripcion: string; ambito: string; es_autorizacion: boolean; general: boolean; futuras: boolean;
                              limite_futuras: string | null }[]>`
    select p.clave, p.descripcion, p.ambito, p.es_autorizacion,
           p.ambito = 'general' and tiene_permiso(${usuarioId}, p.clave, null) as general,
           -- Alcance en todas (incluidas las futuras): por perfil general o permiso en «todas», sin restricción en todas.
           p.ambito = 'sucursal' and exists (select 1 from usuario u where u.id = ${usuarioId} and u.activo)
             and (exists (select 1 from alcance_general g join rol_permiso rp on rp.rol = g.rol and rp.permiso = p.clave
                          where g.usuario_id = ${usuarioId} and vigente(g.vigente_desde, g.vigente_hasta, g.revocado_en))
                  or exists (select 1 from facultad_otorgada f where f.usuario_id = ${usuarioId} and f.permiso = p.clave and f.todas_las_sucursales
                             and vigente(f.vigente_desde, f.vigente_hasta, f.revocada_en)))
             and not exists (select 1 from restriccion_permiso r where r.usuario_id = ${usuarioId} and r.permiso = p.clave and r.todas_las_sucursales
                             and vigente(r.vigente_desde, r.vigente_hasta, r.revocada_en)) as futuras,
           case when p.clave = 'autorizacion.gasto' then
             -- Gastos: «sin límite» o «por gasto|al día»; sin acumulado diario queda incompleta (no autoriza).
             (select case when f.sin_limite then 'sin' else f.limite_monto::text || '|' || f.limite_diario::text end
              from facultad_otorgada f where f.usuario_id = ${usuarioId} and f.permiso = p.clave and f.todas_las_sucursales
                and vigente(f.vigente_desde, f.vigente_hasta, f.revocada_en) and (f.sin_limite or f.limite_diario is not null)
              order by f.sin_limite desc, f.limite_monto desc limit 1)
           else (select max(f.limite_monto)::text from facultad_otorgada f where f.usuario_id = ${usuarioId} and f.permiso = p.clave and f.todas_las_sucursales
              and vigente(f.vigente_desde, f.vigente_hasta, f.revocada_en)) end as limite_futuras
    from permiso p order by p.clave`;
  // Cada permiso en cada sucursal, con el límite que aplica ahí (el mismo cálculo que usa la autorización).
  // permisos_por_sucursal da los mismos pares que tiene_permiso, calculados de una sola vez (0068, 7 dic 2026).
  const celdas = await db<{ clave: string; sucursal: string; ok: boolean; limite: string | null }[]>`
    -- Descargar el reporte de caja (o el de gastos) solo tiene efecto donde también puede consultarlo (21 y 28 nov 2026).
    -- Pares con permiso de una sola vez y límites solo de los permisos de autorización (los demás no llevan límite). Así la
    -- base estima bien el costo y no compila la consulta (JIT), que costaba más que calcularla (7 dic 2026).
    with t as materialized (select permiso, sucursal_id from permisos_por_sucursal(${usuarioId})),
         lim as materialized (
           select p.clave, s.id as sucursal_id,
                  case when p.clave = 'autorizacion.gasto' then (select case when g.sin_limite then 'sin' else g.limite_monto::text || '|' || g.limite_diario::text end
                                                                 from facultad_gasto(${usuarioId}, s.id) g)
                       else (select max(f.limite_monto)::text from facultad_otorgada f
                             where f.usuario_id = ${usuarioId} and f.permiso = p.clave and (f.sucursal_id = s.id or f.todas_las_sucursales)
                               and vigente(f.vigente_desde, f.vigente_hasta, f.revocada_en)) end as limite
           from permiso p cross join sucursal s
           where p.ambito = 'sucursal' and (p.es_autorizacion or p.clave = 'autorizacion.gasto'))
    select p.clave, s.nombre as sucursal,
           (t1.permiso is not null)
             and (p.clave <> 'reporte.caja_descargar' or t2.permiso is not null)
             and (p.clave <> 'reporte.gastos_descargar' or t3.permiso is not null) as ok,
           lim.limite
    from permiso p cross join sucursal s
    left join t t1 on t1.permiso = p.clave and t1.sucursal_id = s.id
    left join t t2 on t2.permiso = 'reporte.caja' and t2.sucursal_id = s.id
    left join t t3 on t3.permiso = 'gasto.consultar' and t3.sucursal_id = s.id
    left join lim on lim.clave = p.clave and lim.sucursal_id = s.id
    where p.ambito = 'sucursal' order by s.nombre`;
  const de = new Map<string, (typeof celdas)[number][]>();
  for (const c of celdas) de.set(c.clave, [...(de.get(c.clave) ?? []), c]);
  const [s] = await db<{ sucursales: string[]; excepto: string[]; todas: boolean }[]>`
    with c as (select sucursal_id from permisos_por_sucursal(${usuarioId}) where permiso = 'sucursal.consultar')
    select coalesce(array(select s.nombre from sucursal s where s.id in (select sucursal_id from c) order by s.nombre), '{}') as sucursales,
           coalesce(array(select s.nombre from sucursal s where s.id not in (select sucursal_id from c) order by s.nombre), '{}') as excepto,
           exists (select 1 from usuario u where u.id = ${usuarioId} and u.activo)
             and exists (select 1 from alcance_general g where g.usuario_id = ${usuarioId} and vigente(g.vigente_desde, g.vigente_hasta, g.revocado_en))
             and not permiso_restringido(${usuarioId}, 'sucursal.consultar', null) as todas`;
  const salida: PermisoEfectivo[] = [];
  const consultaFuturas = permisos.find((p) => p.clave === "reporte.caja")?.futuras ?? false;
  for (const p of permisos) {
    if (p.clave === "reporte.caja_descargar" && !consultaFuturas) p.futuras = false;
    const cs = de.get(p.clave) ?? [];
    const si = cs.filter((c) => c.ok);
    if (!p.general && !p.futuras && !si.length) continue;
    const limites: LimiteAplicado[] = [];
    if (p.es_autorizacion) {
      const gasto = p.clave === "autorizacion.gasto";
      if (gasto) {
        for (const c of si) c.limite ??= "inc";
        if (p.futuras) p.limite_futuras ??= "inc";
      }
      for (const c of si) {
        if (!c.limite) continue;
        const l = limites.find((x) => x.limite === c.limite);
        if (l) l.sucursales.push(c.sucursal);
        else limites.push({ limite: c.limite, sucursales: [c.sucursal], futuras: false });
      }
      if (p.futuras && p.limite_futuras) {
        const l = limites.find((x) => x.limite === p.limite_futuras);
        if (l) l.futuras = true;
        else limites.push({ limite: p.limite_futuras, sucursales: [], futuras: true });
      }
      limites.sort((a, b) => ordenLimite(a.limite) - ordenLimite(b.limite));
    }
    salida.push({
      clave: p.clave, descripcion: p.descripcion, area: areaDe(p.clave), tipo: tipoDe(p.clave, p.es_autorizacion),
      todas: p.general || p.futuras, sucursales: si.map((c) => c.sucursal),
      excepto: p.futuras ? cs.filter((c) => !c.ok).map((c) => c.sucursal) : [], limites,
    });
  }
  // Consultar egresos restringidos: no viene con ningún perfil; solo por otorgamiento expreso de Dirección general.
  const restringidos = await accesosRestringidosDe(db, usuarioId, true);
  if (restringidos.length) {
    salida.push({
      clave: CLAVE_RESTRINGIDOS, descripcion: "Consultar egresos restringidos", area: "Gastos", tipo: "Consultar",
      todas: false, sucursales: [], excepto: [], limites: [], nota: restringidos.map(textoAccesoRestringido).join(" · "),
    });
  }
  return { permisos: salida, sucursales: s.sucursales, todasLasSucursales: s.todas, exceptoSucursales: s.todas ? s.excepto : [] };
}

/** Clave con la que aparece en el resumen el permiso «Consultar egresos restringidos» (no es un permiso de perfil). */
export const CLAVE_RESTRINGIDOS = "egresos.restringidos";
export type AccesoRestringido = Otorgamiento & {
  todasCuentas: boolean; cuentas: string[]; todasSucursales: boolean; sucursales: string[];
};
/** Otorgamientos sin revocar ni vencidos (solo vigentes, con cuenta activa, si «soloVigentes»). */
export async function accesosRestringidosDe(db: Sql | Tx, usuarioId: string, soloVigentes = false): Promise<AccesoRestringido[]> {
  const filas = await db<(Omit<AccesoRestringido, "otorgadoPor"> & { por: string | null })[]>`
    select a.id, a.todas_las_cuentas as "todasCuentas",
           coalesce(array(select c.codigo || ' · ' || c.nombre from catalogo_cuenta c where c.id = any (a.cuentas) order by c.codigo), '{}') as cuentas,
           a.todas_las_sucursales as "todasSucursales",
           coalesce(array(select x.nombre from sucursal x where x.id = any (a.sucursales) order by x.nombre), '{}') as sucursales,
           a.vigente_desde as desde, a.vigente_hasta as hasta, o.nombre as por, a.motivo,
           vigente(a.vigente_desde, a.vigente_hasta, a.revocado_en) as vigente
    from acceso_restringido a left join usuario o on o.id = a.otorgado_por
    where a.usuario_id = ${usuarioId} and a.revocado_en is null and (a.vigente_hasta is null or a.vigente_hasta > now())
      and (not ${soloVigentes} or (vigente(a.vigente_desde, a.vigente_hasta, a.revocado_en)
                                   and exists (select 1 from usuario u where u.id = ${usuarioId} and u.activo)))
    order by a.vigente_desde`;
  return filas.map(({ por, ...resto }) => ({ ...resto, otorgadoPor: por }));
}
const fechaCorta = new Intl.DateTimeFormat("es-MX", { timeZone: ZONA, dateStyle: "medium" });
export function textoAccesoRestringido(a: Pick<AccesoRestringido, "todasCuentas" | "cuentas" | "todasSucursales" | "sucursales" | "hasta">): string {
  const cuentas = a.todasCuentas ? "Todas las cuentas restringidas (incluidas las que se marquen después)" : `Cuentas ${lista(a.cuentas)}`;
  const donde = a.todasSucursales ? "en todas las sucursales (incluidas las futuras)" : `en ${lista(a.sucursales)}`;
  return `${cuentas} ${donde}${a.hasta ? ` · hasta ${fechaCorta.format(a.hasta)}` : ""}`;
}

export type CambioPermiso = { clave: string; descripcion: string; area: Area; antes: string; despues: string };
export type VistaPrevia = {
  gana: CambioPermiso[]; pierde: CambioPermiso[]; cambia: CambioPermiso[];
  sucursalesAntes: string; sucursalesDespues: string;
};
const pesosTexto = (v: string) => `$${Number(v).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const lista = (xs: string[]) => xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} y ${xs[xs.length - 1]}`;
/**
 * Cómo se lee un límite: «sin límite» (solo Dirección, explícito), «límite $X por gasto y $Y al día» (gastos),
 * «incompleta» (facultad de gastos anterior sin acumulado diario: no autoriza) o «límite $X» (otras autorizaciones).
 */
export function etiquetaLimite(l: string): string {
  if (l === "sin") return "sin límite";
  if (l === "inc") return "incompleta, sin acumulado diario: no autoriza gastos";
  const [gasto, diario] = l.split("|");
  return diario ? `límite ${pesosTexto(gasto)} por gasto y ${pesosTexto(diario)} al día` : `límite ${pesosTexto(gasto)}`;
}
const ordenLimite = (l: string) => l === "inc" ? -1 : l === "sin" ? Number.MAX_SAFE_INTEGER : Number(l.split("|")[0]);
/** Dónde vale un permiso, con sus excepciones por sucursal y el límite que aplica en cada una. */
export function textoDonde(p: PermisoEfectivo | undefined): string {
  if (!p) return "—";
  if (p.nota) return p.nota;
  const base = p.todas ? `Todas (incluidas las futuras)${p.excepto.length ? `, excepto ${lista(p.excepto)}` : ""}` : p.sucursales.join(", ");
  if (!p.limites.length) return base;
  const lims = p.limites.map((l) => {
    const donde = l.futuras && l.sucursales.length === p.sucursales.length ? "todas" : lista(l.futuras ? [...l.sucursales, "las futuras"] : l.sucursales);
    return `${etiquetaLimite(l.limite)} en ${donde}`;
  });
  return `${base} · ${lims.join(" · ")}`;
}
const dondeSucursales = (r: ResumenPermisos) => r.todasLasSucursales
  ? `Todas (incluidas las que se abran después)${r.exceptoSucursales.length ? `, excepto ${lista(r.exceptoSucursales)}` : ""}`
  : r.sucursales.length ? r.sucursales.join(", ") : "Ninguna";
export function compararResumen(antes: ResumenPermisos, despues: ResumenPermisos): VistaPrevia {
  const a = new Map(antes.permisos.map((p) => [p.clave, p]));
  const d = new Map(despues.permisos.map((p) => [p.clave, p]));
  const fila = (clave: string): CambioPermiso => {
    const p = (d.get(clave) ?? a.get(clave))!;
    return { clave, descripcion: p.descripcion, area: p.area, antes: textoDonde(a.get(clave)), despues: textoDonde(d.get(clave)) };
  };
  return {
    gana: [...d.keys()].filter((k) => !a.has(k)).map(fila),
    pierde: [...a.keys()].filter((k) => !d.has(k)).map(fila),
    cambia: [...d.keys()].filter((k) => a.has(k) && textoDonde(a.get(k)) !== textoDonde(d.get(k))).map(fila),
    sucursalesAntes: dondeSucursales(antes), sucursalesDespues: dondeSucursales(despues),
  };
}

// ---------------------------------------------------------------------------
// Pantallas
// ---------------------------------------------------------------------------
export type PerfilPersona = { rol: Rol; nombre: string; todas: boolean; sucursales: string[] };
export type PersonaLista = {
  id: string; nombre: string; correo: string; puesto: string | null; activo: boolean; sinContrasena: boolean;
  invitacion: "pendiente" | "vencida" | null; perfiles: PerfilPersona[]; restricciones: number; autorrevisionHasta: Date | null;
};

async function perfilesDe(db: Sql | Tx, usuarioId: string): Promise<PerfilPersona[]> {
  const filas = await db<{ rol: Rol; todas: boolean; sucursales: string[] }[]>`
    select r.clave as rol,
           exists (select 1 from alcance_general g where g.usuario_id = ${usuarioId} and g.rol = r.clave and vigente(g.vigente_desde, g.vigente_hasta, g.revocado_en)) as todas,
           coalesce(array(select s.nombre from asignacion a join sucursal s on s.id = a.sucursal_id
                          where a.usuario_id = ${usuarioId} and a.rol = r.clave and vigente(a.vigente_desde, a.vigente_hasta, a.revocada_en) order by s.nombre), '{}') as sucursales
    from rol r order by r.clave`;
  return filas.filter((f) => f.todas || f.sucursales.length).map((f) => ({ ...f, nombre: NOMBRE_PERFIL[f.rol] ?? f.rol }));
}

export async function pantallaPersonas(sql: Sql, usuarioId: string) {
  const f = await facultadesAdministrar(sql, usuarioId);
  if (!algunaFacultad(f)) return null;
  const filas = await sql<{ id: string; nombre: string; correo: string; puesto: string | null; activo: boolean; sin_contrasena: boolean;
                            invitacion: "pendiente" | "vencida" | null; restricciones: number; autorrevision_hasta: Date | null }[]>`
    select u.id, u.nombre, u.correo, u.puesto, u.activo, u.hash_contrasena is null as sin_contrasena,
           (select case when e.expira_en > now() then 'pendiente' else 'vencida' end from enlace_recuperacion e
            where e.usuario_id = u.id and e.tipo = 'invitacion' and e.usado_en is null and e.invalidado_en is null) as invitacion,
           (select count(*)::int from restriccion_permiso r where r.usuario_id = u.id and vigente(r.vigente_desde, r.vigente_hasta, r.revocada_en)) as restricciones,
           (select max(a.vigente_hasta) from autorrevision a where a.usuario_id = u.id and vigente(a.vigente_desde, a.vigente_hasta, a.revocada_en)) as autorrevision_hasta
    from usuario u order by u.activo desc, u.nombre`;
  const personas: PersonaLista[] = [];
  for (const p of filas) {
    personas.push({
      id: p.id, nombre: p.nombre, correo: p.correo, puesto: p.puesto, activo: p.activo, sinContrasena: p.sin_contrasena,
      invitacion: p.invitacion, perfiles: await perfilesDe(sql, p.id), restricciones: p.restricciones, autorrevisionHasta: p.autorrevision_hasta,
    });
  }
  return { facultades: f, personas };
}

export type Otorgamiento = {
  id: string; desde: Date; hasta: Date | null; otorgadoPor: string | null; motivo: string; vigente: boolean;
};
export type PersonaDetalle = {
  facultades: Facultades; propia: boolean;
  persona: { id: string; nombre: string; correo: string; puesto: string | null; activo: boolean; sinContrasena: boolean; esPrueba: boolean };
  invitacion: { estado: "pendiente" | "vencida"; expira: Date; generadoPor: string | null } | null;
  alcances: (Otorgamiento & { rol: Rol; nombre: string })[];
  asignaciones: (Otorgamiento & { rol: Rol; nombre: string; sucursal: string })[];
  permisos: (Otorgamiento & { permiso: string; descripcion: string; todas: boolean; sucursal: string | null; limite: string | null;
                              diario: string | null; sinLimite: boolean; esDelegacion: boolean })[];
  restricciones: (Otorgamiento & { permiso: string; descripcion: string; todas: boolean; sucursal: string | null })[];
  autorrevision: (Otorgamiento & { todas: boolean; sucursal: string | null }) | null;
  /** Autorización aparte para resolver faltantes en los que participó (26 nov 2026). */
  autorresolucion: (Otorgamiento & { todas: boolean; sucursal: string | null }) | null;
  esDireccion: boolean;
  /** Acceso a egresos restringidos (8 dic 2026): sus otorgamientos y si quien mira puede otorgarlo (solo Dirección general). */
  accesosRestringidos: AccesoRestringido[];
  puedeOtorgarRestringidos: boolean;
  cuentasCatalogo: { id: string; nombre: string }[];
  resumen: ResumenPermisos;
  historial: EntradaHistorial[];
  catalogo: Catalogo;
};
export type Catalogo = {
  roles: { clave: Rol; nombre: string; descripcion: string; sinFunciones: boolean }[];
  permisos: { clave: string; descripcion: string; area: Area; tipo: TipoPermiso; general: boolean; esAutorizacion: boolean }[];
  sucursales: { id: string; nombre: string }[];
  /** Fecha máxima (AAAA-MM-DD) para una autorización de revisión propia que empieza hoy. */
  maxAutorrevision: string;
  hoy: string;
};

export async function catalogo(db: Sql | Tx): Promise<Catalogo> {
  const roles = await db<{ clave: Rol; nombre: string; descripcion: string; sin_funciones: boolean }[]>`
    select r.clave, r.nombre, r.descripcion, not exists (select 1 from rol_permiso rp where rp.rol = r.clave) as sin_funciones from rol r order by r.nombre`;
  const permisos = await db<{ clave: string; descripcion: string; ambito: string; es_autorizacion: boolean }[]>`
    select clave, descripcion, ambito, es_autorizacion from permiso order by clave`;
  const sucursales = await db<{ id: string; nombre: string }[]>`select id, nombre from sucursal order by nombre`;
  const [f] = await db<{ hoy: string; max: string }[]>`
    select to_char((now() at time zone ${ZONA})::date, 'YYYY-MM-DD') as hoy,
           to_char(((now() + make_interval(days => ${DIAS_AUTORREVISION})) at time zone ${ZONA})::date, 'YYYY-MM-DD') as max`;
  return {
    roles: roles.map((r) => ({ clave: r.clave, nombre: r.nombre, descripcion: r.descripcion, sinFunciones: r.sin_funciones })),
    permisos: permisos.map((p) => ({ clave: p.clave, descripcion: p.descripcion, area: areaDe(p.clave), tipo: tipoDe(p.clave, p.es_autorizacion), general: p.ambito === "general", esAutorizacion: p.es_autorizacion })),
    sucursales: [...sucursales], maxAutorrevision: f.max, hoy: f.hoy,
  };
}

export async function pantallaPersona(sql: Sql, usuarioId: string, id: string): Promise<PersonaDetalle | null> {
  const f = await facultadesAdministrar(sql, usuarioId);
  if (!algunaFacultad(f) || !esIdentificadorValido(id)) return null;
  const [p] = await sql<{ id: string; nombre: string; correo: string; puesto: string | null; activo: boolean; sin_contrasena: boolean; es_prueba: boolean }[]>`
    select id, nombre, correo, puesto, activo, hash_contrasena is null as sin_contrasena, es_prueba from usuario where id = ${id}`;
  if (!p) return null;
  const [inv] = await sql<{ expira_en: Date; vencida: boolean; por: string | null }[]>`
    select e.expira_en, e.expira_en <= now() as vencida, g.nombre as por from enlace_recuperacion e left join usuario g on g.id = e.generado_por
    where e.usuario_id = ${id} and e.tipo = 'invitacion' and e.usado_en is null and e.invalidado_en is null`;
  const alcances = await sql<{ id: string; rol: Rol; desde: Date; hasta: Date | null; por: string | null; motivo: string; vigente: boolean }[]>`
    select g.id, g.rol, g.vigente_desde as desde, g.vigente_hasta as hasta, o.nombre as por, g.motivo, vigente(g.vigente_desde, g.vigente_hasta, g.revocado_en) as vigente
    from alcance_general g left join usuario o on o.id = g.otorgado_por
    where g.usuario_id = ${id} and g.revocado_en is null and (g.vigente_hasta is null or g.vigente_hasta > now()) order by g.rol`;
  const asignaciones = await sql<{ id: string; rol: Rol; sucursal: string; desde: Date; hasta: Date | null; por: string | null; motivo: string; vigente: boolean }[]>`
    select a.id, a.rol, s.nombre as sucursal, a.vigente_desde as desde, a.vigente_hasta as hasta, o.nombre as por, a.motivo,
           vigente(a.vigente_desde, a.vigente_hasta, a.revocada_en) as vigente
    from asignacion a join sucursal s on s.id = a.sucursal_id left join usuario o on o.id = a.otorgada_por
    where a.usuario_id = ${id} and a.revocada_en is null and (a.vigente_hasta is null or a.vigente_hasta > now()) order by a.rol, s.nombre`;
  const permisos = await sql<{ id: string; permiso: string; descripcion: string; todas: boolean; sucursal: string | null; limite: string | null;
                               diario: string | null; sinLimite: boolean; esDelegacion: boolean; desde: Date; hasta: Date | null; por: string | null; motivo: string; vigente: boolean }[]>`
    select f.id, f.permiso, p.descripcion, f.todas_las_sucursales as todas, s.nombre as sucursal, f.limite_monto::text as limite,
           f.limite_diario::text as diario, f.sin_limite as "sinLimite", f.es_delegacion as "esDelegacion", f.vigente_desde as desde, f.vigente_hasta as hasta, o.nombre as por, f.motivo, vigente(f.vigente_desde, f.vigente_hasta, f.revocada_en) as vigente
    from facultad_otorgada f join permiso p on p.clave = f.permiso left join sucursal s on s.id = f.sucursal_id left join usuario o on o.id = f.otorgada_por
    where f.usuario_id = ${id} and f.revocada_en is null and (f.vigente_hasta is null or f.vigente_hasta > now()) order by f.permiso`;
  const restricciones = await sql<{ id: string; permiso: string; descripcion: string; todas: boolean; sucursal: string | null;
                                    desde: Date; hasta: Date | null; por: string | null; motivo: string; vigente: boolean }[]>`
    select r.id, r.permiso, p.descripcion, r.todas_las_sucursales as todas, s.nombre as sucursal,
           r.vigente_desde as desde, r.vigente_hasta as hasta, o.nombre as por, r.motivo, vigente(r.vigente_desde, r.vigente_hasta, r.revocada_en) as vigente
    from restriccion_permiso r join permiso p on p.clave = r.permiso left join sucursal s on s.id = r.sucursal_id left join usuario o on o.id = r.otorgada_por
    where r.usuario_id = ${id} and r.revocada_en is null and (r.vigente_hasta is null or r.vigente_hasta > now()) order by r.permiso`;
  const [auto] = await sql<{ id: string; todas: boolean; sucursal: string | null; desde: Date; hasta: Date; por: string; motivo: string; vigente: boolean }[]>`
    select a.id, a.todas_las_sucursales as todas, s.nombre as sucursal, a.vigente_desde as desde, a.vigente_hasta as hasta, o.nombre as por, a.motivo,
           vigente(a.vigente_desde, a.vigente_hasta, a.revocada_en) as vigente
    from autorrevision a left join sucursal s on s.id = a.sucursal_id join usuario o on o.id = a.otorgada_por
    where a.usuario_id = ${id} and a.revocada_en is null and a.vigente_hasta > now() order by a.vigente_desde desc limit 1`;
  const [autoRes] = await sql<{ id: string; todas: boolean; sucursal: string | null; desde: Date; hasta: Date; por: string; motivo: string; vigente: boolean }[]>`
    select a.id, a.todas_las_sucursales as todas, s.nombre as sucursal, a.vigente_desde as desde, a.vigente_hasta as hasta, o.nombre as por, a.motivo,
           vigente(a.vigente_desde, a.vigente_hasta, a.revocada_en) as vigente
    from autorresolucion a left join sucursal s on s.id = a.sucursal_id join usuario o on o.id = a.otorgada_por
    where a.usuario_id = ${id} and a.revocada_en is null and a.vigente_hasta > now() order by a.vigente_desde desc limit 1`;
  const [{ direccion }] = await sql<{ direccion: boolean }[]>`
    select exists (select 1 from alcance_general g where g.usuario_id = ${id} and g.rol = 'direccion' and vigente(g.vigente_desde, g.vigente_hasta, g.revocado_en))
        or exists (select 1 from asignacion a where a.usuario_id = ${id} and a.rol = 'direccion' and vigente(a.vigente_desde, a.vigente_hasta, a.revocada_en)) as direccion`;
  const otorg = <T extends { por: string | null }>(x: T) => {
    const { por, ...resto } = x;
    return { ...resto, otorgadoPor: por };
  };
  return {
    facultades: f, propia: id === usuarioId,
    persona: { id: p.id, nombre: p.nombre, correo: p.correo, puesto: p.puesto, activo: p.activo, sinContrasena: p.sin_contrasena, esPrueba: p.es_prueba },
    invitacion: inv ? { estado: inv.vencida ? "vencida" : "pendiente", expira: inv.expira_en, generadoPor: inv.por } : null,
    alcances: alcances.map((a) => ({ ...otorg(a), nombre: NOMBRE_PERFIL[a.rol] ?? a.rol })),
    asignaciones: asignaciones.map((a) => ({ ...otorg(a), nombre: NOMBRE_PERFIL[a.rol] ?? a.rol })),
    permisos: permisos.map(otorg), restricciones: restricciones.map(otorg),
    autorrevision: auto ? otorg(auto) : null,
    autorresolucion: autoRes ? otorg(autoRes) : null,
    esDireccion: direccion,
    accesosRestringidos: await accesosRestringidosDe(sql, id),
    puedeOtorgarRestringidos: (await sql<{ ok: boolean }[]>`select direccion_general_vigente(${usuarioId}) as ok`)[0].ok,
    cuentasCatalogo: [...await sql<{ id: string; nombre: string }[]>`
      select c.id, c.codigo || ' · ' || c.nombre as nombre from catalogo_cuenta c join catalogo_grupo g on g.id = c.grupo_id
      where not g.de_prueba order by c.codigo`],
    resumen: await resumenPermisos(sql, id),
    historial: await historialAccesos(sql, id),
    catalogo: await catalogo(sql),
  };
}

export async function pantallaPerfiles(sql: Sql, usuarioId: string) {
  const f = await facultadesAdministrar(sql, usuarioId);
  if (!algunaFacultad(f)) return null;
  const c = await catalogo(sql);
  const rp = await sql<{ rol: string; permiso: string }[]>`select rol, permiso from rol_permiso`;
  const de = new Map<string, Set<string>>();
  for (const x of rp) de.set(x.rol, (de.get(x.rol) ?? new Set()).add(x.permiso));
  return { facultades: f, roles: c.roles, permisos: c.permisos, incluye: Object.fromEntries([...de].map(([k, v]) => [k, [...v]])) as Record<string, string[]> };
}

export type EntradaHistorial = { id: string; en: Date; por: string | null; persona: string | null; accion: string; detalle: string; motivo: string | null };
const ACCIONES: Record<string, string> = {
  crear_cuenta: "Creó la cuenta", editar_cuenta: "Cambió nombre o puesto", activar: "Activó la cuenta", desactivar: "Desactivó la cuenta",
  invitar: "Generó invitación (48 horas)", dar_perfil: "Dio un perfil", quitar_perfil: "Quitó un perfil", dar_permiso: "Dio un permiso", facultad_gasto: "Dio la facultad para autorizar gastos",
  delegacion_gasto: "Dio una delegación temporal para autorizar gastos",
  quitar_permiso: "Quitó un permiso otorgado", restringir: "Restringió un permiso", quitar_restriccion: "Quitó una restricción",
  autorrevision: "Autorizó revisar lo propio", renovar_autorrevision: "Renovó la autorización para revisar lo propio",
  terminar_autorrevision: "Terminó la autorización para revisar lo propio",
  autorresolucion: "Autorizó resolver faltantes en los que participó", renovar_autorresolucion: "Renovó la autorización para resolver faltantes en los que participó",
  terminar_autorresolucion: "Terminó la autorización para resolver faltantes en los que participó", establecer_contrasena: "Fijó su contraseña",
  acceso_restringido: "Dio acceso a egresos restringidos", quitar_acceso_restringido: "Quitó el acceso a egresos restringidos",
  otorgar_alcance_general: "Dio un perfil en todas las sucursales", asignar: "Dio un perfil", crear: "Creó la cuenta",
  // Acciones que registraron los datos de prueba antes de esta sección.
  asignar_perfil: "Dio un perfil", otorgar_facultad: "Dio un permiso",
};
export async function historialAccesos(db: Sql | Tx, personaId: string | null = null, limite = 200): Promise<EntradaHistorial[]> {
  const filas = await db<{ id: string; en: Date; por: string | null; persona: string | null; accion: string; cambios: Record<string, unknown>; motivo: string | null }[]>`
    select h.id::text, h.en, a.nombre as por, p.nombre as persona, h.accion, h.cambios, h.motivo
    from historial_cambio h left join usuario a on a.id = h.usuario_id left join usuario p on p.id::text = h.entidad_id
    where h.entidad = 'usuario' and (${personaId}::uuid is null or h.entidad_id = ${personaId}::text)
    order by h.en desc, h.id desc limit ${limite}`;
  return filas.map((f) => ({
    id: f.id, en: f.en, por: f.por, persona: f.persona, accion: ACCIONES[f.accion] ?? f.accion, motivo: f.motivo,
    detalle: typeof f.cambios?.detalle === "string" ? f.cambios.detalle : "",
  }));
}

// ---------------------------------------------------------------------------
// Cuentas: crear, editar, activar o desactivar, invitar
// ---------------------------------------------------------------------------
export type ErrorUsuarios =
  | "sin_permiso" | "no_encontrada" | "nombre" | "correo" | "correo_repetido" | "puesto" | "motivo" | "propia" | "sin_canal"
  | "ultimo_administrador" | "rol" | "permiso" | "alcance" | "sucursales" | "limite" | "sin_limite" | "hasta" | "ya_tiene"
  | "no_vigente" | "no_direccion" | "ya_autorizada" | "sin_cambio" | "bloqueado_produccion" | "sin_consulta" | "sin_consulta_gastos"
  | "diario" | "sin_limite_montos" | "ya_tiene_gasto" | "usar_facultad_gasto" | "desde" | "solo_direccion_otorga"
  | "solo_direccion_general" | "cuentas";

const motivoValido = (m: string) => m.trim().length >= 5 && m.trim().length <= 300;
/** ¿Hay otra facultad de gastos de esa persona, sin revocar, en esos lugares y con periodo que se cruce? */
async function traslapaGasto(tx: Tx, personaId: string, alcance: Alcance, ids: string[], desde: Date, hasta: Date | null): Promise<boolean> {
  const [ya] = await tx`
    select 1 from facultad_otorgada f
    where f.usuario_id = ${personaId} and f.permiso = 'autorizacion.gasto' and f.revocada_en is null
      and (f.vigente_hasta is null or f.vigente_hasta > ${desde}) and (${hasta}::timestamptz is null or f.vigente_desde < ${hasta})
      and (f.todas_las_sucursales or ${alcance.todas} or f.sucursal_id = any(${ids}::uuid[]))`;
  return Boolean(ya);
}
/** Importe mayor que 0 (hasta $10,000,000), con dos decimales; null si no es válido. */
function monto(texto: string): string | null {
  const n = Number(texto.replace(/[$,\s]/g, ""));
  return texto.trim() && Number.isFinite(n) && n > 0 && n <= 10_000_000 ? n.toFixed(2) : null;
}
const ULTIMO = /al menos una cuenta activa que administre accesos/;
async function conProteccion<T>(f: () => Promise<T>): Promise<T | { ok: false; error: "ultimo_administrador" }> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof Error && ULTIMO.test(e.message)) return { ok: false, error: "ultimo_administrador" };
    throw e;
  }
}
async function historial(tx: Tx, actor: string, persona: string, accion: string, detalle: string, motivo: string | null, extra: object = {}) {
  await tx`insert into historial_cambio (entidad, entidad_id, accion, cambios, motivo, usuario_id)
           values ('usuario', ${persona}, ${accion}, ${tx.json({ detalle, ...extra } as postgres.JSONValue)}, ${motivo}, ${actor})`;
}

export async function crearPersona(
  sql: Sql, usuarioId: string, datos: { nombre: string; correo: string; puesto: string }, { entorno }: { entorno: Entorno },
): Promise<{ ok: true; id: string } | { ok: false; error: ErrorUsuarios }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  const nombre = datos.nombre.trim().replace(/\s+/g, " ");
  const correo = normalizarCorreo(datos.correo);
  const puesto = datos.puesto.trim().replace(/\s+/g, " ") || null;
  if (nombre.length < 2 || nombre.length > 120) return { ok: false, error: "nombre" };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo) || correo.length > 254) return { ok: false, error: "correo" };
  if (puesto && (puesto.length < 2 || puesto.length > 80)) return { ok: false, error: "puesto" };
  return sql.begin(async (tx) => {
    if (!(await facultadesAdministrar(tx, usuarioId)).crear) return { ok: false as const, error: "sin_permiso" as const };
    const [ya] = await tx`select 1 from usuario where correo = ${correo}`;
    if (ya) return { ok: false as const, error: "correo_repetido" as const };
    // Fuera de producción toda cuenta nueva es de prueba (datos ficticios). Nace sin perfiles ni contraseña.
    const [u] = await tx<{ id: string }[]>`
      insert into usuario (nombre, correo, puesto, es_prueba) values (${nombre}, ${correo}, ${puesto}, true) returning id`;
    await historial(tx, usuarioId, u.id, "crear_cuenta", `${nombre} · ${correo}${puesto ? ` · puesto «${puesto}»` : ""} · sin perfiles`, null);
    return { ok: true as const, id: u.id };
  });
}

export async function editarPersona(
  sql: Sql, usuarioId: string, datos: { id: string; nombre: string; puesto: string }, { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorUsuarios }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!esIdentificadorValido(datos.id)) return { ok: false, error: "no_encontrada" };
  const nombre = datos.nombre.trim().replace(/\s+/g, " ");
  const puesto = datos.puesto.trim().replace(/\s+/g, " ") || null;
  if (nombre.length < 2 || nombre.length > 120) return { ok: false, error: "nombre" };
  if (puesto && (puesto.length < 2 || puesto.length > 80)) return { ok: false, error: "puesto" };
  return sql.begin(async (tx) => {
    if (!(await facultadesAdministrar(tx, usuarioId)).editar) return { ok: false as const, error: "sin_permiso" as const };
    const [u] = await tx<{ nombre: string; puesto: string | null }[]>`select nombre, puesto from usuario where id = ${datos.id} for no key update`;
    if (!u) return { ok: false as const, error: "no_encontrada" as const };
    if (u.nombre === nombre && u.puesto === puesto) return { ok: false as const, error: "sin_cambio" as const };
    await tx`update usuario set nombre = ${nombre}, puesto = ${puesto}, actualizado_en = now() where id = ${datos.id}`;
    const partes = [
      u.nombre !== nombre ? `Nombre: «${u.nombre}» → «${nombre}»` : null,
      u.puesto !== puesto ? `Puesto: ${u.puesto ? `«${u.puesto}»` : "sin puesto"} → ${puesto ? `«${puesto}»` : "sin puesto"}` : null,
    ].filter(Boolean).join(" · ");
    await historial(tx, usuarioId, datos.id, "editar_cuenta", partes, null, { antes: u, despues: { nombre, puesto } });
    return { ok: true as const };
  });
}

/** Desactivar no borra: la cuenta deja de entrar y pierde todos sus permisos al instante; se cierran sus sesiones. */
export async function cambiarEstadoPersona(
  sql: Sql, usuarioId: string, datos: { id: string; activo: boolean; motivo: string }, { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorUsuarios }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!esIdentificadorValido(datos.id)) return { ok: false, error: "no_encontrada" };
  if (!motivoValido(datos.motivo)) return { ok: false, error: "motivo" };
  if (!datos.activo && datos.id === usuarioId) return { ok: false, error: "propia" };
  return conProteccion(() => sql.begin(async (tx) => {
    if (!(await facultadesAdministrar(tx, usuarioId)).editar) return { ok: false as const, error: "sin_permiso" as const };
    const [u] = await tx<{ activo: boolean; nombre: string }[]>`select activo, nombre from usuario where id = ${datos.id} for no key update`;
    if (!u) return { ok: false as const, error: "no_encontrada" as const };
    if (u.activo === datos.activo) return { ok: false as const, error: "sin_cambio" as const };
    await tx`update usuario set activo = ${datos.activo}, actualizado_en = now() where id = ${datos.id}`;
    if (!datos.activo) {
      await tx`update sesion set cerrada_en = now(), motivo_cierre = 'administrativo' where usuario_id = ${datos.id} and cerrada_en is null`;
      await tx`update enlace_recuperacion set invalidado_en = now() where usuario_id = ${datos.id} and usado_en is null and invalidado_en is null`;
    }
    await historial(tx, usuarioId, datos.id, datos.activo ? "activar" : "desactivar",
      datos.activo ? "La cuenta puede volver a entrar con sus perfiles vigentes" : "La cuenta ya no entra y pierde todos sus permisos; su historial se conserva", datos.motivo.trim());
    await tx`set constraints all immediate`;
    return { ok: true as const };
  }));
}

/**
 * Invitación de un solo uso por 48 horas para que la persona fije su contraseña. Generar otra invalida la anterior (y
 * cualquier enlace de recuperación pendiente). Fuera de producción y solo para cuentas de prueba; el enlace se muestra
 * una vez a quien la generó para que lo comparta (no se envían correos).
 */
export async function invitarPersona(
  sql: Sql, usuarioId: string, datos: { id: string }, { entorno, urlBase }: { entorno: Entorno; urlBase: string },
): Promise<{ ok: true; enlace: string; expira: Date } | { ok: false; error: ErrorUsuarios }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!esIdentificadorValido(datos.id)) return { ok: false, error: "no_encontrada" };
  const token = generarToken();
  return sql.begin(async (tx) => {
    if (!(await facultadesAdministrar(tx, usuarioId)).restablecer) return { ok: false as const, error: "sin_permiso" as const };
    const [u] = await tx<{ activo: boolean; es_prueba: boolean }[]>`select activo, es_prueba from usuario where id = ${datos.id} for no key update`;
    if (!u) return { ok: false as const, error: "no_encontrada" as const };
    if (!u.activo || !u.es_prueba) return { ok: false as const, error: "sin_canal" as const };
    const anteriores = await tx`update enlace_recuperacion set invalidado_en = now()
                                where usuario_id = ${datos.id} and usado_en is null and invalidado_en is null returning id`;
    const [e] = await tx<{ expira_en: Date }[]>`
      insert into enlace_recuperacion (token_hash, usuario_id, expira_en, tipo, generado_por)
      values (${huellaToken(token)}, ${datos.id}, now() + make_interval(hours => ${HORAS_INVITACION}), 'invitacion', ${usuarioId}) returning expira_en`;
    await historial(tx, usuarioId, datos.id, "invitar",
      `Enlace de un solo uso, vence en ${HORAS_INVITACION} horas${anteriores.length ? " · invalidó el enlace anterior" : ""}`, null);
    return { ok: true as const, enlace: `${urlBase}/recuperar/${token}`, expira: e.expira_en };
  });
}

// ---------------------------------------------------------------------------
// Cambios de acceso, con vista previa
// ---------------------------------------------------------------------------
export type Alcance = { todas: true } | { todas: false; sucursales: string[] };
export type CambioAcceso =
  | { tipo: "dar_perfil"; rol: string; alcance: Alcance; hasta: string; motivo: string }
  | { tipo: "quitar_perfil"; id: string; general: boolean; motivo: string }
  | { tipo: "dar_permiso"; permiso: string; alcance: Alcance; limite: string; hasta: string; motivo: string }
  | { tipo: "facultad_gasto"; alcance: Alcance; sinLimite: boolean; limite: string; diario: string; hasta: string; motivo: string }
  | { tipo: "delegacion_gasto"; alcance: Alcance; limite: string; diario: string; desde: string; hasta: string; motivo: string }
  | { tipo: "quitar_permiso"; id: string; motivo: string }
  | { tipo: "restringir"; permiso: string; alcance: Alcance; hasta: string; motivo: string }
  | { tipo: "quitar_restriccion"; id: string; motivo: string }
  | { tipo: "autorrevision"; alcance: Alcance; hasta: string; motivo: string }
  | { tipo: "terminar_autorrevision"; id: string; motivo: string }
  | { tipo: "autorresolucion"; alcance: Alcance; hasta: string; motivo: string }
  | { tipo: "terminar_autorresolucion"; id: string; motivo: string }
  | { tipo: "acceso_restringido"; cuentas: { todas: true } | { todas: false; ids: string[] }; alcance: Alcance; hasta: string; motivo: string }
  | { tipo: "quitar_acceso_restringido"; id: string; motivo: string };

/**
 * Solo Dirección otorga y revoca facultades para autorizar gastos, permanentes y delegaciones (5 dic 2026): quien hace
 * el cambio necesita perfil Dirección vigente en cada sucursal afectada, o alcance general si es «todas». El permiso de
 * asignar roles no basta. La base lo respalda (0063).
 */
async function actorEsDireccion(tx: Tx, actor: string, todas: boolean, ids: (string | null)[]): Promise<boolean> {
  const [d] = await tx<{ ok: boolean }[]>`
    select case when ${todas} then direccion_vigente_en(${actor}, true, null)
                else not exists (select 1 from unnest(${ids as string[]}::uuid[]) x where not direccion_vigente_en(${actor}, false, x)) end as ok`;
  return d.ok;
}

class Deshacer extends Error {
  constructor(public resultado: unknown) { super("deshacer"); }
}
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
/** Fin del día elegido en la zona de México. */
const finDelDia = (tx: Tx, fecha: string) => tx`((${fecha}::date + 1)::timestamp at time zone ${ZONA})`;

async function sucursalesValidas(tx: Tx, a: Alcance): Promise<{ id: string; nombre: string }[] | null> {
  if (a.todas) return [];
  const ids = [...new Set(a.sucursales)];
  if (!ids.length || ids.length > 50 || !ids.every(esIdentificadorValido)) return null;
  const filas = await tx<{ id: string; nombre: string }[]>`select id, nombre from sucursal where id in ${tx(ids)} order by nombre`;
  return filas.length === ids.length ? [...filas] : null;
}
/** Puede consultar el reporte de caja en esas sucursales (null: en todas, incluidas las que se abran después). */
async function puedeConsultarCaja(tx: Tx, personaId: string, sucursales: string[] | null): Promise<boolean> {
  if (sucursales) {
    const [r] = await tx<{ ok: boolean }[]>`select bool_and(tiene_permiso(${personaId}, 'reporte.caja', x)) as ok from unnest(${sucursales}::uuid[]) x`;
    return !!r.ok;
  }
  const [r] = await tx<{ ok: boolean }[]>`
    select exists (select 1 from facultad_otorgada f where f.usuario_id = ${personaId} and f.permiso = 'reporte.caja' and f.todas_las_sucursales
                   and vigente(f.vigente_desde, f.vigente_hasta, f.revocada_en))
       and not exists (select 1 from sucursal x where not tiene_permiso(${personaId}, 'reporte.caja', x.id)) as ok`;
  return r.ok;
}
async function puedeConsultarGastos(tx: Tx, personaId: string, sucursales: string[] | null): Promise<boolean> {
  const [r] = sucursales
    ? await tx<{ ok: boolean }[]>`select bool_and(tiene_permiso(${personaId}, 'gasto.consultar', x)) as ok from unnest(${sucursales}::uuid[]) x`
    : await tx<{ ok: boolean }[]>`select exists (select 1 from sucursal) and not exists (select 1 from sucursal x where not tiene_permiso(${personaId}, 'gasto.consultar', x.id)) as ok`;
  return !!r.ok;
}
const textoAlcance = (a: Alcance, s: { nombre: string }[]) => a.todas ? "todas las sucursales (incluidas las que se abran después)" : s.map((x) => x.nombre).join(", ");

/** Aplica el cambio dentro de la transacción. Devuelve el texto para el historial o un error. */
async function aplicar(tx: Tx, actor: string, personaId: string, c: CambioAcceso): Promise<{ ok: true; accion: string; detalle: string } | { ok: false; error: ErrorUsuarios }> {
  const motivo = c.motivo.trim();
  if (!motivoValido(motivo)) return { ok: false, error: "motivo" };
  const hastaDe = async (h: string) => {
    if (!h) return { ok: true as const, valor: null };
    if (!FECHA.test(h)) return { ok: false as const };
    const [x] = await tx<{ valido: boolean }[]>`select ${h}::date >= (now() at time zone ${ZONA})::date as valido`;
    return x.valido ? { ok: true as const, valor: h } : { ok: false as const };
  };
  switch (c.tipo) {
    case "dar_perfil": {
      const [r] = await tx<{ clave: string; nombre: string }[]>`select clave, nombre from rol where clave = ${c.rol}`;
      if (!r) return { ok: false, error: "rol" };
      const s = await sucursalesValidas(tx, c.alcance);
      if (!s) return { ok: false, error: "sucursales" };
      const h = await hastaDe(c.hasta);
      if (!h.ok) return { ok: false, error: "hasta" };
      // Primero se valida todo; después se escribe (y cualquier error deshace la operación completa).
      if (c.alcance.todas) {
        const [ya] = await tx`select 1 from alcance_general where usuario_id = ${personaId} and rol = ${r.clave} and revocado_en is null`;
        if (ya) return { ok: false, error: "ya_tiene" };
        await tx`insert into alcance_general (usuario_id, rol, vigente_hasta, otorgado_por, motivo)
                 values (${personaId}, ${r.clave}, ${h.valor ? finDelDia(tx, h.valor) : null}, ${actor}, ${motivo})`;
      } else {
        const [ya] = await tx`select 1 from asignacion where usuario_id = ${personaId} and rol = ${r.clave} and revocada_en is null
                              and sucursal_id in ${tx(s.map((x) => x.id))}`;
        if (ya) return { ok: false, error: "ya_tiene" };
        for (const x of s) {
          await tx`insert into asignacion (usuario_id, rol, sucursal_id, vigente_hasta, otorgada_por, motivo)
                   values (${personaId}, ${r.clave}, ${x.id}, ${h.valor ? finDelDia(tx, h.valor) : null}, ${actor}, ${motivo})`;
        }
      }
      return { ok: true, accion: "dar_perfil", detalle: `${r.nombre} en ${textoAlcance(c.alcance, s)}${h.valor ? ` · hasta ${h.valor}` : ""}` };
    }
    case "quitar_perfil": {
      if (!esIdentificadorValido(c.id)) return { ok: false, error: "no_vigente" };
      if (c.general) {
        const [g] = await tx<{ rol: Rol }[]>`
          update alcance_general set revocado_en = now(), revocado_por = ${actor}
          where id = ${c.id} and usuario_id = ${personaId} and revocado_en is null returning rol`;
        if (!g) return { ok: false, error: "no_vigente" };
        return { ok: true, accion: "quitar_perfil", detalle: `${NOMBRE_PERFIL[g.rol] ?? g.rol} en todas las sucursales` };
      }
      const [a] = await tx<{ rol: Rol; sucursal: string }[]>`
        update asignacion a set revocada_en = now(), revocada_por = ${actor} from sucursal s
        where a.id = ${c.id} and a.usuario_id = ${personaId} and a.revocada_en is null and s.id = a.sucursal_id returning a.rol, s.nombre as sucursal`;
      if (!a) return { ok: false, error: "no_vigente" };
      return { ok: true, accion: "quitar_perfil", detalle: `${NOMBRE_PERFIL[a.rol] ?? a.rol} en ${a.sucursal}` };
    }
    case "dar_permiso":
    case "restringir": {
      const [p] = await tx<{ clave: string; descripcion: string; ambito: string; es_autorizacion: boolean }[]>`
        select clave, descripcion, ambito, es_autorizacion from permiso where clave = ${c.permiso}`;
      if (!p) return { ok: false, error: "permiso" };
      // Autorizar gastos lleva límite por gasto y acumulado diario: se otorga con «Autorizar gastos» (27 nov 2026).
      if (c.tipo === "dar_permiso" && p.clave === "autorizacion.gasto") return { ok: false, error: "usar_facultad_gasto" };
      if (p.ambito === "general" && !c.alcance.todas) return { ok: false, error: "alcance" };
      const s = await sucursalesValidas(tx, c.alcance);
      if (!s) return { ok: false, error: "sucursales" };
      const h = await hastaDe(c.hasta);
      if (!h.ok) return { ok: false, error: "hasta" };
      const lugares: (string | null)[] = c.alcance.todas ? [null] : s.map((x) => x.id);
      if (c.tipo === "dar_permiso") {
        let limite: string | null = null;
        if (p.es_autorizacion) {
          const n = Number(c.limite.replace(/[$,\s]/g, ""));
          if (!c.limite.trim() || !Number.isFinite(n) || n <= 0 || n > 10_000_000) return { ok: false, error: "limite" };
          limite = n.toFixed(2);
        } else if (c.limite.trim()) return { ok: false, error: "sin_limite" };
        for (const l of lugares) {
          await tx`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, todas_las_sucursales, limite_monto, vigente_hasta, otorgada_por, motivo)
                   values (${personaId}, ${p.clave}, ${l}, ${l === null}, ${limite}, ${h.valor ? finDelDia(tx, h.valor) : null}, ${actor}, ${motivo})`;
        }
        // Descargar el reporte de caja exige poder consultarlo en esa sucursal (aprobado el 21 nov 2026). En «todas»
        // (incluidas las futuras) se exige también la consulta en todas.
        if (p.clave === "reporte.caja_descargar" && !(await puedeConsultarCaja(tx, personaId, c.alcance.todas ? null : s.map((x) => x.id)))) {
          return { ok: false, error: "sin_consulta" };
        }
        // Descargar el reporte de gastos exige consultar gastos en esas sucursales (28 nov 2026); en «todas», en todas.
        if (p.clave === "reporte.gastos_descargar" && !(await puedeConsultarGastos(tx, personaId, c.alcance.todas ? null : s.map((x) => x.id)))) {
          return { ok: false, error: "sin_consulta_gastos" };
        }
        return { ok: true, accion: "dar_permiso", detalle: `${p.descripcion} en ${textoAlcance(c.alcance, s)}${limite ? ` · límite $${limite}` : ""}${h.valor ? ` · hasta ${h.valor}` : ""}` };
      }
      for (const l of lugares) {
        const [ya] = await tx`select 1 from restriccion_permiso where usuario_id = ${personaId} and permiso = ${p.clave}
                              and sucursal_id is not distinct from ${l} and revocada_en is null`;
        if (ya) return { ok: false, error: "ya_tiene" };
      }
      for (const l of lugares) {
        await tx`insert into restriccion_permiso (usuario_id, permiso, sucursal_id, todas_las_sucursales, vigente_hasta, otorgada_por, motivo)
                 values (${personaId}, ${p.clave}, ${l}, ${l === null}, ${h.valor ? finDelDia(tx, h.valor) : null}, ${actor}, ${motivo})`;
      }
      return { ok: true, accion: "restringir", detalle: `No puede: ${p.descripcion} en ${textoAlcance(c.alcance, s)} (prevalece sobre sus perfiles)${h.valor ? ` · hasta ${h.valor}` : ""}` };
    }
    case "facultad_gasto": {
      const s = await sucursalesValidas(tx, c.alcance);
      if (!s) return { ok: false, error: "sucursales" };
      const h = await hastaDe(c.hasta);
      if (!h.ok) return { ok: false, error: "hasta" };
      let limite: string | null = null;
      let diario: string | null = null;
      if (c.sinLimite) {
        if (c.limite.trim() || c.diario.trim()) return { ok: false, error: "sin_limite_montos" };
      } else {
        limite = monto(c.limite);
        if (!limite) return { ok: false, error: "limite" };
        diario = monto(c.diario);
        if (!diario || Number(diario) < Number(limite)) return { ok: false, error: "diario" };
      }
      const ids = s.map((x) => x.id);
      if (!(await actorEsDireccion(tx, actor, c.alcance.todas, ids))) return { ok: false, error: "solo_direccion_otorga" };
      // Una sola facultad de gastos por lugar y periodo: para cambiar los límites se quita la anterior (queda en el historial).
      const [p] = await tx<{ hasta: Date | null }[]>`select ${h.valor ? finDelDia(tx, h.valor) : null}::timestamptz as hasta`;
      if (await traslapaGasto(tx, personaId, c.alcance, ids, new Date(), p.hasta)) return { ok: false, error: "ya_tiene_gasto" };
      if (c.sinLimite) {
        // «Sin límite» solo para Dirección, explícito (la base también lo exige).
        const [d] = await tx<{ ok: boolean }[]>`
          select case when ${c.alcance.todas}
                      then exists (select 1 from alcance_general g where g.usuario_id = ${personaId} and g.rol = 'direccion' and vigente(g.vigente_desde, g.vigente_hasta, g.revocado_en))
                      else not exists (select 1 from unnest(${ids}::uuid[]) x
                                       where not exists (select 1 from perfiles_en_sucursal(${personaId}, x) r where r = 'direccion')) end as ok`;
        if (!d.ok) return { ok: false, error: "no_direccion" };
      }
      for (const l of c.alcance.todas ? [null] : ids) {
        await tx`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, todas_las_sucursales, limite_monto, limite_diario, sin_limite,
                                                vigente_hasta, otorgada_por, motivo)
                 values (${personaId}, 'autorizacion.gasto', ${l}, ${l === null}, ${limite}, ${diario}, ${c.sinLimite},
                         ${h.valor ? finDelDia(tx, h.valor) : null}, ${actor}, ${motivo})`;
      }
      const montos = c.sinLimite ? "sin límite" : `hasta ${pesosTexto(limite!)} por gasto y ${pesosTexto(diario!)} en total por día`;
      return {
        ok: true, accion: "facultad_gasto",
        detalle: `Autorizar gastos en ${textoAlcance(c.alcance, s)} · ${montos}${h.valor ? ` · hasta ${h.valor}` : ""}. `
          + (c.sinLimite ? "" : "Lo que pase de ahí se escala; nunca se aprueba en parte. ")
          + "Quien solicita o paga un gasto no lo autoriza (salvo Dirección, lo propio)",
      };
    }
    case "delegacion_gasto": {
      // Delegación temporal (27 nov 2026): límites y sucursales fijados expresamente; no se heredan; con inicio y fin.
      const s = await sucursalesValidas(tx, c.alcance);
      if (!s) return { ok: false, error: "sucursales" };
      const limite = monto(c.limite);
      if (!limite) return { ok: false, error: "limite" };
      const diario = monto(c.diario);
      if (!diario || Number(diario) < Number(limite)) return { ok: false, error: "diario" };
      if (!FECHA.test(c.desde)) return { ok: false, error: "desde" };
      if (!FECHA.test(c.hasta)) return { ok: false, error: "hasta" };
      const [p] = await tx<{ desde_ok: boolean; hasta_ok: boolean; desde: Date; hasta: Date }[]>`
        select ${c.desde}::date >= (now() at time zone ${ZONA})::date as desde_ok, ${c.hasta}::date >= ${c.desde}::date as hasta_ok,
               greatest(now(), (${c.desde}::date::timestamp at time zone ${ZONA})) as desde, ${finDelDia(tx, c.hasta)} as hasta`;
      if (!p.desde_ok) return { ok: false, error: "desde" };
      if (!p.hasta_ok) return { ok: false, error: "hasta" };
      const ids = s.map((x) => x.id);
      if (!(await actorEsDireccion(tx, actor, c.alcance.todas, ids))) return { ok: false, error: "solo_direccion_otorga" };
      if (await traslapaGasto(tx, personaId, c.alcance, ids, p.desde, p.hasta)) return { ok: false, error: "ya_tiene_gasto" };
      for (const l of c.alcance.todas ? [null] : ids) {
        await tx`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, todas_las_sucursales, limite_monto, limite_diario, es_delegacion,
                                                vigente_desde, vigente_hasta, otorgada_por, motivo)
                 values (${personaId}, 'autorizacion.gasto', ${l}, ${l === null}, ${limite}, ${diario}, true, ${p.desde}, ${p.hasta}, ${actor}, ${motivo})`;
      }
      return {
        ok: true, accion: "delegacion_gasto",
        detalle: `Delegación temporal para autorizar gastos en ${textoAlcance(c.alcance, s)} · del ${c.desde.split("-").reverse().join("/")} al `
          + `${c.hasta.split("-").reverse().join("/")} · hasta ${pesosTexto(limite)} por gasto y ${pesosTexto(diario)} en total por día. Al terminar se apaga sola`,
      };
    }
    case "quitar_permiso": {
      if (!esIdentificadorValido(c.id)) return { ok: false, error: "no_vigente" };
      const [g] = await tx<{ todas: boolean; sucursal: string | null }[]>`
        select todas_las_sucursales as todas, sucursal_id as sucursal from facultad_otorgada
        where id = ${c.id} and usuario_id = ${personaId} and revocada_en is null and permiso = 'autorizacion.gasto'`;
      if (g && !(await actorEsDireccion(tx, actor, g.todas, [g.sucursal]))) return { ok: false, error: "solo_direccion_otorga" };
      const [f] = await tx<{ descripcion: string; sucursal: string | null }[]>`
        update facultad_otorgada f set revocada_en = now(), revocada_por = ${actor} from permiso p
        where f.id = ${c.id} and f.usuario_id = ${personaId} and f.revocada_en is null and p.clave = f.permiso
        returning p.descripcion, (select nombre from sucursal where id = f.sucursal_id) as sucursal`;
      if (!f) return { ok: false, error: "no_vigente" };
      return { ok: true, accion: "quitar_permiso", detalle: `${f.descripcion} en ${f.sucursal ?? "todas las sucursales"}` };
    }
    case "quitar_restriccion": {
      if (!esIdentificadorValido(c.id)) return { ok: false, error: "no_vigente" };
      const [r] = await tx<{ descripcion: string; sucursal: string | null }[]>`
        update restriccion_permiso r set revocada_en = now(), revocada_por = ${actor} from permiso p
        where r.id = ${c.id} and r.usuario_id = ${personaId} and r.revocada_en is null and p.clave = r.permiso
        returning p.descripcion, (select nombre from sucursal where id = r.sucursal_id) as sucursal`;
      if (!r) return { ok: false, error: "no_vigente" };
      return { ok: true, accion: "quitar_restriccion", detalle: `Vuelve a poder: ${r.descripcion} en ${r.sucursal ?? "todas las sucursales"} (si sus perfiles o permisos lo incluyen)` };
    }
    case "autorrevision":
    case "autorresolucion": {
      const resolver = c.tipo === "autorresolucion";
      if (!c.alcance.todas && c.alcance.sucursales.length !== 1) return { ok: false, error: "sucursales" };
      const s = await sucursalesValidas(tx, c.alcance);
      if (!s) return { ok: false, error: "sucursales" };
      if (!FECHA.test(c.hasta)) return { ok: false, error: "hasta" };
      // Máximo 90 días desde ahora: hasta el fin del día elegido, sin pasar de 90 días exactos.
      const [h] = await tx<{ valido: boolean; hasta: Date }[]>`
        select ${c.hasta}::date >= (now() at time zone ${ZONA})::date
               and ${c.hasta}::date <= ((now() + make_interval(days => ${DIAS_AUTORREVISION})) at time zone ${ZONA})::date as valido,
               least(${finDelDia(tx, c.hasta)}, now() + make_interval(days => ${DIAS_AUTORREVISION})) as hasta`;
      if (!h.valido) return { ok: false, error: "hasta" };
      const sucursal = c.alcance.todas ? null : s[0].id;
      const [d] = await tx<{ ok: boolean }[]>`
        select case when ${sucursal}::uuid is null
                    then exists (select 1 from alcance_general g where g.usuario_id = ${personaId} and g.rol = 'direccion' and vigente(g.vigente_desde, g.vigente_hasta, g.revocado_en))
                    else exists (select 1 from perfiles_en_sucursal(${personaId}, ${sucursal}::uuid) p where p = 'direccion') end as ok`;
      if (!d.ok) return { ok: false, error: "no_direccion" };
      // Renovar: se termina la vigente y empieza otra de hasta 90 días desde hoy.
      // Cada autorización es aparte: renovar una no toca la otra.
      const tabla = resolver ? "autorresolucion" : "autorrevision";
      const anteriores = await tx<{ id: string }[]>`
        update ${tx(tabla)} set revocada_en = now(), revocada_por = ${actor}, motivo_revocacion = 'Renovada'
        where usuario_id = ${personaId} and revocada_en is null and vigente_hasta > now() returning id`;
      await tx`insert into ${tx(tabla)} (usuario_id, sucursal_id, todas_las_sucursales, vigente_hasta, otorgada_por, motivo, renueva_a)
               values (${personaId}, ${sucursal}, ${sucursal === null}, ${h.hasta}, ${actor}, ${motivo}, ${anteriores[0]?.id ?? null})`;
      const hasta = new Intl.DateTimeFormat("es-MX", { timeZone: ZONA, dateStyle: "long", timeStyle: "short" }).format(h.hasta);
      if (resolver) {
        return {
          ok: true, accion: anteriores.length ? "renovar_autorresolucion" : "autorresolucion",
          detalle: `Puede resolver con «Lo absorbe la sucursal» faltantes ya confirmados de retiros y sobres en los que participó, en ${textoAlcance(c.alcance, s)}, hasta el ${hasta}; `
            + "cada resolución queda marcada «Resuelta por quien participó». No cambia dinero ni descuenta a personas; no se renueva sola",
        };
      }
      return {
        ok: true, accion: anteriores.length ? "renovar_autorrevision" : "autorrevision",
        detalle: `Puede revisar diferencias e incidencias en las que participó, en ${textoAlcance(c.alcance, s)}, hasta el ${hasta}; cada revisión queda marcada «Revisada por quien participó»`,
      };
    }
    case "terminar_autorrevision": {
      if (!esIdentificadorValido(c.id)) return { ok: false, error: "no_vigente" };
      const [a] = await tx`update autorrevision set revocada_en = now(), revocada_por = ${actor}, motivo_revocacion = ${motivo}
                           where id = ${c.id} and usuario_id = ${personaId} and revocada_en is null and vigente_hasta > now() returning id`;
      if (!a) return { ok: false, error: "no_vigente" };
      return { ok: true, accion: "terminar_autorrevision", detalle: "Vuelve la regla: quien participó no revisa" };
    }
    case "terminar_autorresolucion": {
      if (!esIdentificadorValido(c.id)) return { ok: false, error: "no_vigente" };
      const [a] = await tx`update autorresolucion set revocada_en = now(), revocada_por = ${actor}, motivo_revocacion = ${motivo}
                           where id = ${c.id} and usuario_id = ${personaId} and revocada_en is null and vigente_hasta > now() returning id`;
      if (!a) return { ok: false, error: "no_vigente" };
      return { ok: true, accion: "terminar_autorresolucion", detalle: "Vuelve la regla: quien participó no resuelve su faltante; las resoluciones ya hechas conservan su marca" };
    }
    // Consultar egresos restringidos (8 dic 2026): solo Dirección general lo otorga o lo quita, también a sí misma; ningún
    // perfil lo da. Consultar no concede ninguna otra acción. La base lo respalda (0070).
    case "acceso_restringido": {
      if (!(await tx<{ ok: boolean }[]>`select direccion_general_vigente(${actor}) as ok`)[0].ok) return { ok: false, error: "solo_direccion_general" };
      let cuentas: string[] = [];
      let nombresCuentas: string[] = [];
      if (!c.cuentas.todas) {
        const ids = [...new Set(c.cuentas.ids)];
        if (!ids.length || ids.length > 200 || !ids.every(esIdentificadorValido)) return { ok: false, error: "cuentas" };
        const filas = await tx<{ id: string; nombre: string }[]>`
          select c.id, c.codigo || ' · ' || c.nombre as nombre from catalogo_cuenta c join catalogo_grupo g on g.id = c.grupo_id
          where c.id in ${tx(ids)} and not g.de_prueba order by c.codigo`;
        if (filas.length !== ids.length) return { ok: false, error: "cuentas" };
        cuentas = filas.map((f) => f.id);
        nombresCuentas = filas.map((f) => f.nombre);
      }
      const s = await sucursalesValidas(tx, c.alcance);
      if (!s) return { ok: false, error: "sucursales" };
      const h = await hastaDe(c.hasta);
      if (!h.ok) return { ok: false, error: "hasta" };
      const [{ activa }] = await tx<{ activa: boolean }[]>`select activo as activa from usuario where id = ${personaId}`;
      if (!activa) return { ok: false, error: "no_vigente" };
      const [fila] = await tx<{ hasta: Date | null }[]>`
        insert into acceso_restringido (usuario_id, todas_las_cuentas, cuentas, todas_las_sucursales, sucursales, vigente_hasta, otorgado_por, motivo)
        values (${personaId}, ${c.cuentas.todas}, ${cuentas}::uuid[], ${c.alcance.todas}, ${s.map((x) => x.id)}::uuid[],
                ${h.valor ? finDelDia(tx, h.valor) : null}, ${actor}, ${motivo})
        returning vigente_hasta as hasta`;
      const texto = textoAccesoRestringido({ todasCuentas: c.cuentas.todas, cuentas: nombresCuentas, todasSucursales: c.alcance.todas, sucursales: s.map((x) => x.nombre), hasta: fila.hasta });
      return { ok: true, accion: "acceso_restringido", detalle: `Consultar egresos restringidos: ${texto}. Solo consultar: no permite solicitar, autorizar, pagar ni descargar` };
    }
    case "quitar_acceso_restringido": {
      if (!(await tx<{ ok: boolean }[]>`select direccion_general_vigente(${actor}) as ok`)[0].ok) return { ok: false, error: "solo_direccion_general" };
      if (!esIdentificadorValido(c.id)) return { ok: false, error: "no_vigente" };
      const [a] = await tx<{ id: string }[]>`
        update acceso_restringido set revocado_en = now(), revocado_por = ${actor}, motivo_revocacion = ${motivo}
        where id = ${c.id} and usuario_id = ${personaId} and revocado_en is null and (vigente_hasta is null or vigente_hasta > now()) returning id`;
      if (!a) return { ok: false, error: "no_vigente" };
      const [o] = await accesosRestringidosDeId(tx, c.id);
      return { ok: true, accion: "quitar_acceso_restringido", detalle: `Consultar egresos restringidos: ${o ? textoAccesoRestringido(o) : ""}. Deja de valer desde ahora; lo que haya descargado antes no se puede recuperar` };
    }
  }
}

async function accesosRestringidosDeId(db: Sql | Tx, id: string) {
  return db<Pick<AccesoRestringido, "todasCuentas" | "cuentas" | "todasSucursales" | "sucursales" | "hasta">[]>`
    select a.todas_las_cuentas as "todasCuentas",
           coalesce(array(select c.codigo || ' · ' || c.nombre from catalogo_cuenta c where c.id = any (a.cuentas) order by c.codigo), '{}') as cuentas,
           a.todas_las_sucursales as "todasSucursales",
           coalesce(array(select x.nombre from sucursal x where x.id = any (a.sucursales) order by x.nombre), '{}') as sucursales,
           a.vigente_hasta as hasta
    from acceso_restringido a where a.id = ${id}`;
}

async function preparar(tx: Tx, actor: string, personaId: string) {
  if (!(await facultadesAdministrar(tx, actor)).asignar) return { ok: false as const, error: "sin_permiso" as const };
  // «for no key update»: serializa los cambios a la misma persona sin bloquear a quien solo la referencia (por ejemplo,
  // revocado_por), para que dos cuentas que se cambian entre sí no se bloqueen mutuamente.
  const [u] = await tx<{ id: string }[]>`select id from usuario where id = ${personaId} for no key update`;
  if (!u) return { ok: false as const, error: "no_encontrada" as const };
  return { ok: true as const };
}

/** Muestra cómo quedarán sus permisos y sucursales, sin guardar nada (la transacción se deshace). */
export async function previsualizarCambio(
  sql: Sql, usuarioId: string, personaId: string, cambio: CambioAcceso, { entorno }: { entorno: Entorno },
): Promise<{ ok: true; vista: VistaPrevia; detalle: string } | { ok: false; error: ErrorUsuarios }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!esIdentificadorValido(personaId)) return { ok: false, error: "no_encontrada" };
  try {
    await sql.begin(async (tx) => {
      const p = await preparar(tx, usuarioId, personaId);
      if (!p.ok) throw new Deshacer(p);
      const antes = await resumenPermisos(tx, personaId);
      const r = await aplicar(tx, usuarioId, personaId, cambio);
      if (!r.ok) throw new Deshacer(r);
      try {
        await tx`set constraints all immediate`;
      } catch (e) {
        if (e instanceof Error && ULTIMO.test(e.message)) throw new Deshacer({ ok: false, error: "ultimo_administrador" });
        throw e;
      }
      throw new Deshacer({ ok: true, vista: compararResumen(antes, await resumenPermisos(tx, personaId)), detalle: r.detalle });
    });
  } catch (e) {
    if (e instanceof Deshacer) return e.resultado as { ok: true; vista: VistaPrevia; detalle: string } | { ok: false; error: ErrorUsuarios };
    throw e;
  }
  throw new Error("inalcanzable");
}

/** Guarda el cambio (las mismas validaciones que la vista previa) y lo deja en el historial. */
export async function aplicarCambio(
  sql: Sql, usuarioId: string, personaId: string, cambio: CambioAcceso, { entorno }: { entorno: Entorno },
): Promise<{ ok: true } | { ok: false; error: ErrorUsuarios }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (!esIdentificadorValido(personaId)) return { ok: false, error: "no_encontrada" };
  // Todo o nada: si algo falla a la mitad (por ejemplo, la segunda de varias sucursales), se deshace la operación
  // completa; nunca queda un permiso guardado a medias ni sin su historial.
  const r = await conProteccion(() => sql.begin(async (tx) => {
    const p = await preparar(tx, usuarioId, personaId);
    if (!p.ok) throw new Deshacer(p);
    const antes = await resumenPermisos(tx, personaId);
    const r = await aplicar(tx, usuarioId, personaId, cambio);
    if (!r.ok) throw new Deshacer(r);
    await tx`set constraints all immediate`;
    const vista = compararResumen(antes, await resumenPermisos(tx, personaId));
    await historial(tx, usuarioId, personaId, r.accion, r.detalle, cambio.motivo.trim(), {
      gana: vista.gana.map((g) => `${g.descripcion}: ${g.despues}`), pierde: vista.pierde.map((g) => `${g.descripcion}: ${g.antes}`),
      cambia: vista.cambia.map((g) => `${g.descripcion}: ${g.antes} → ${g.despues}`),
      sucursales: { antes: vista.sucursalesAntes, despues: vista.sucursalesDespues },
    });
    return { ok: true as const };
  }).catch((e) => {
    if (e instanceof Deshacer) return e.resultado as { ok: false; error: ErrorUsuarios };
    throw e;
  }));
  return r;
}

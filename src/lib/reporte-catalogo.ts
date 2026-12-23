import type { Sql, TransactionSql } from "postgres";
import { NOMBRE_TIPO, type TipoEgreso } from "@/lib/catalogo-egresos";
import { calcular, POR_CLASIFICAR, sucursalesGastos, ventanaGastos, type FilaGasto } from "@/lib/reporte-gastos";

type Tx = TransactionSql<Record<string, unknown>>;

/**
 * Reporte por tipo de egreso, grupo, cuenta y subcuenta (catálogo de egresos, PR 7; acordado el 21 dic 2026, 18:23).
 *   - Parte de las mismas filas que el reporte de gastos (mismo periodo por fecha de pago, corte, acceso restringido y
 *     desglose real): cada importe se suma una sola vez y el total se obtiene una vez de las partidas. Los subtotales
 *     de cada nivel son agrupaciones: no se suman entre sí para el total.
 *   - Vista histórica (por omisión): agrupa por código, con los nombres con que se registró cada importe; si un mismo
 *     código tuvo varios nombres en los movimientos incluidos, los muestra y avisa del cambio de nombre. Un renombre
 *     posterior al corte no la cambia. «Movimientos al corte, presentados con la clasificación actual» es otra vista
 *     (22 dic 2026, 11:02): el corte decide qué operaciones e importes entran; solo cambia cómo se agrupan (la
 *     clasificación más reciente, aunque sea posterior al corte, y los nombres actuales). El total no cambia.
 *   - Por omisión, solo lo que tuvo movimiento; «Mostrar también cuentas sin movimiento» agrega lo demás del catálogo
 *     que existía al corte, respetando el acceso restringido de quien consulta.
 *   - Una columna por sucursal elegida (una, varias o todas las que consulta) y un total.
 */
export type VistaCatalogo = "historica" | "hoy";
export const NOMBRE_VISTA_CATALOGO: Record<VistaCatalogo, string> = {
  historica: "Clasificación con que se registró (histórica)",
  hoy: "Movimientos al corte, presentados con la clasificación actual",
};
export type Nivel = "tipo" | "grupo" | "cuenta" | "subcuenta";
export type Importes = { porSucursal: Record<string, string>; total: string; gastos: number };
export type Nodo = Importes & {
  nivel: Nivel; codigo: string; nombres: string[]; cambioNombre: boolean; hijos: Nodo[];
};
export type LineaDetalle = { clave: string; sucursal: string; codigo: string; ruta: string; importe: string; nota: string | null };
export type ReporteCatalogo = {
  /** Sucursales que consulta (para elegir) y las incluidas (columnas). */
  disponibles: { codigo: string; nombre: string; descargar: boolean }[];
  sucursales: { codigo: string; nombre: string }[];
  vista: VistaCatalogo; sinMovimiento: boolean;
  desde: string; hasta: string; periodoInvalido: boolean; corte: Date; corteInvalido: boolean; generadoEn: Date;
  tipos: Nodo[];
  /** Lo declarado sin acceso que al corte faltaba clasificar (no está en ninguna subcuenta todavía). */
  porClasificar: Importes | null;
  total: Importes;
  detalle: LineaDetalle[];
};

/** Vista actual (22 dic 2026, 11:02): pantalla, Excel y PDF. */
export const NOTA_VISTA_ACTUAL = "Movimientos al corte, presentados con la clasificación actual: el corte decide qué pagos e importes entran; se agrupan con la clasificación más reciente (aunque sea posterior al corte) y los nombres actuales. El total no cambia.";
export const NOTA_SUBTOTALES = "Los subtotales de cada nivel agrupan lo de abajo y no se suman entre sí: el total sale una sola vez de las partidas.";
export const NOTA_CONTEO_CATALOGO = "Un gasto con varias partidas aparece en cada subcuenta; el total lo cuenta una vez.";
export const NOTA_CAMBIO_NOMBRE = "Cambió de nombre: se muestran los nombres con que se registraron los importes incluidos.";

const ORDEN_TIPOS: TipoEgreso[] = ["operativo", "equipo_obras", "mercancia", "impuestos", "deposito", "por_clasificar", "prueba"];
/** Tipo de egreso por el bloque de códigos del grupo (los códigos no cambian ni se mueven). */
export function tipoDeCodigo(codigo: string): TipoEgreso {
  const n = Number(codigo.slice(0, 2));
  if (n === 0) return "prueba";
  if (n === 99) return "por_clasificar";
  if (n >= 10 && n <= 49) return "operativo";
  if (n >= 50 && n <= 59) return "equipo_obras";
  if (n >= 60 && n <= 69) return "mercancia";
  if (n >= 70 && n <= 79) return "impuestos";
  return "deposito";
}

const cent = (v: string) => Math.round(Number(v) * 100);
const pesos = (c: number) => (c / 100).toFixed(2);

/** Línea con su clasificación: la histórica (de la partida) o la de hoy (del catálogo actual, por código). */
type Linea = { fila: FilaGasto; importe: string; subcuenta: string; nombres: { grupo: string; cuenta: string; subcuenta: string }; ruta: string; reclasificada: boolean };

function lineasDe(f: FilaGasto, actual = false): { porClasificar: boolean; lineas: Omit<Linea, "fila">[] } {
  if (actual ? f.porClasificarActual : f.porClasificar) return { porClasificar: true, lineas: [] };
  const desglose = actual ? f.desgloseActual : f.desglose;
  const d = desglose.length ? desglose
    : f.subcuentaCodigo && f.ruta ? [{ codigo: f.subcuentaCodigo, nombre: f.categoria, ruta: f.ruta, importe: f.importe, periodo: f.periodo, nueva: false }] : [];
  return {
    porClasificar: false,
    lineas: d.map((l) => {
      const [grupo = "", cuenta = "", sub = l.nombre] = l.ruta.split(" › ");
      return { importe: l.importe, subcuenta: l.codigo, nombres: { grupo, cuenta, subcuenta: sub || l.nombre }, ruta: l.ruta, reclasificada: Boolean(l.reclasificada) };
    }),
  };
}

export async function reporteCatalogo(
  sql: Sql, usuarioId: string,
  filtros: { sucursales: string[] | "todas"; desde?: string; hasta?: string; corte?: string; vista?: string; sinMovimiento?: boolean },
): Promise<ReporteCatalogo | null> {
  return sql.begin("isolation level repeatable read read only", (tx) => calcularCatalogo(tx, usuarioId, filtros, false));
}

/** Calcula el reporte. Para una descarga, solo las sucursales donde además tiene permiso de descarga. */
export async function calcularCatalogo(
  tx: Tx, usuarioId: string,
  filtros: { sucursales: string[] | "todas"; desde?: string; hasta?: string; corte?: string; vista?: string; sinMovimiento?: boolean },
  paraDescarga: boolean,
): Promise<ReporteCatalogo | null> {
  const disponibles = await sucursalesGastos(tx, usuarioId);
  if (!disponibles.length) return null;
  const pedidas = filtros.sucursales === "todas" ? disponibles : disponibles.filter((s) => (filtros.sucursales as string[]).includes(s.codigo));
  const elegidas = paraDescarga ? pedidas.filter((s) => s.descargar) : pedidas;
  if (!elegidas.length) return null;
  const vista: VistaCatalogo = filtros.vista === "hoy" ? "hoy" : "historica";
  const v = await ventanaGastos(tx, filtros);
  const datos = await calcular(tx, usuarioId, elegidas.map((s) => s.id), v.inicio, v.fin, v.corte, v.p.desde, v.p.hasta);
  const codigos = elegidas.map((s) => s.codigo);

  // Nombres actuales por código (vista «de hoy»).
  const actuales = new Map<string, { grupo: string; cuenta: string; subcuenta: string }>();
  for (const x of await tx<{ codigo: string; grupo: string; cuenta: string; subcuenta: string }[]>`
    select s.codigo, g.nombre as grupo, cu.nombre as cuenta, s.nombre as subcuenta
    from categoria_gasto s join catalogo_cuenta cu on cu.id = s.cuenta_id join catalogo_grupo g on g.id = cu.grupo_id`) {
    actuales.set(x.codigo, { grupo: x.grupo, cuenta: x.cuenta, subcuenta: x.subcuenta });
  }

  // Árbol por código: tipo → grupo (GG) → cuenta (GG.CC) → subcuenta (GG.CC.SS).
  type Acum = { c: Map<string, number>; gastos: Set<string>; nombres: Set<string>; hijos: Map<string, Acum> };
  const nuevo = (): Acum => ({ c: new Map(), gastos: new Set(), nombres: new Set(), hijos: new Map() });
  const raiz = new Map<TipoEgreso, Acum>();
  const sumar = (a: Acum, suc: string, c: number, gasto: string, nombre?: string) => {
    a.c.set(suc, (a.c.get(suc) ?? 0) + c);
    a.gastos.add(gasto);
    if (nombre) a.nombres.add(nombre);
  };
  const ramas = (codigo: string) => {
    const tipo = tipoDeCodigo(codigo);
    const t = raiz.get(tipo) ?? nuevo(); raiz.set(tipo, t);
    const g = t.hijos.get(codigo.slice(0, 2)) ?? nuevo(); t.hijos.set(codigo.slice(0, 2), g);
    const cu = g.hijos.get(codigo.slice(0, 5)) ?? nuevo(); g.hijos.set(codigo.slice(0, 5), cu);
    const s = cu.hijos.get(codigo) ?? nuevo(); cu.hijos.set(codigo, s);
    return { t, g, cu, s };
  };
  const porClasificar = { c: new Map<string, number>(), gastos: new Set<string>() };
  const total = { c: new Map<string, number>(), gastos: new Set<string>() };
  const detalle: LineaDetalle[] = [];
  for (const f of datos.filas) {
    // El total, una sola vez por gasto, de lo pagado.
    total.c.set(f.codigo, (total.c.get(f.codigo) ?? 0) + cent(f.importe));
    total.gastos.add(f.id);
    const { porClasificar: pc, lineas } = lineasDe(f, vista === "hoy");
    // Para la nota de la vista actual: cómo estaba cada línea al corte.
    const alCorte = vista === "hoy" ? lineasDe(f) : null;
    if (pc) {
      porClasificar.c.set(f.codigo, (porClasificar.c.get(f.codigo) ?? 0) + cent(f.importe));
      porClasificar.gastos.add(f.id);
      detalle.push({ clave: f.clave, sucursal: f.codigo, codigo: "—", ruta: POR_CLASIFICAR, importe: f.importe, nota: "Lo declaró quien recibió el anticipo" });
      continue;
    }
    for (const l of lineas) {
      const n = vista === "hoy" ? actuales.get(l.subcuenta) ?? l.nombres : l.nombres;
      const { t, g, cu, s } = ramas(l.subcuenta);
      const c = cent(l.importe);
      sumar(t, f.codigo, c, f.id);
      sumar(g, f.codigo, c, f.id, n.grupo);
      sumar(cu, f.codigo, c, f.id, n.cuenta);
      sumar(s, f.codigo, c, f.id, n.subcuenta);
      const rutaHoy = actuales.get(l.subcuenta);
      const ruta = vista === "hoy" && rutaHoy ? `${rutaHoy.grupo} › ${rutaHoy.cuenta} › ${rutaHoy.subcuenta}` : l.ruta;
      // Al corte: la misma línea (mismo orden) en la vista histórica.
      const antes = alCorte ? (alCorte.porClasificar ? null : alCorte.lineas[lineas.indexOf(l)] ?? null) : null;
      detalle.push({ clave: f.clave, sucursal: f.codigo, codigo: l.subcuenta, importe: l.importe, ruta,
                     nota: vista === "hoy"
                       ? (alCorte?.porClasificar ? "Al corte estaba por clasificar"
                          : antes && (antes.subcuenta !== l.subcuenta || antes.ruta !== ruta) ? `Al corte: «${antes.subcuenta} · ${antes.ruta}»` : null)
                       : l.reclasificada ? "Reclasificada por Dirección hasta el corte (mismo importe)" : null });
    }
  }

  // Sin movimiento: lo demás del catálogo que existía al corte y sigue disponible; lo restringido, solo con acceso en
  // todas las sucursales elegidas. En la vista histórica, con el nombre que tenía al corte.
  if (filtros.sinMovimiento) {
    const ids = elegidas.map((s) => s.id);
    for (const x of await tx<{ codigo: string; grupo: string; cuenta: string; subcuenta: string }[]>`
      select s.codigo,
             case when ${vista} = 'hoy' then g.nombre else nombre_catalogo_al('grupo', g.id::text, g.nombre, ${v.corte}) end as grupo,
             case when ${vista} = 'hoy' then cu.nombre else nombre_catalogo_al('cuenta', cu.id::text, cu.nombre, ${v.corte}) end as cuenta,
             case when ${vista} = 'hoy' then s.nombre else nombre_catalogo_al('subcuenta', s.clave, s.nombre, ${v.corte}) end as subcuenta
      from categoria_gasto s join catalogo_cuenta cu on cu.id = s.cuenta_id join catalogo_grupo g on g.id = cu.grupo_id
      where subcuenta_seleccionable(s.clave)
        and not exists (select 1 from catalogo_cambio k where k.nivel = 'subcuenta' and k.objeto = s.clave and k.accion = 'crear' and k.en > ${v.corte})
        and (not cu.restringida or not exists (select 1 from unnest(${ids}::uuid[]) as u(id) where not acceso_restringido_en(${usuarioId}, cu.id, u.id)))`) {
      const { g, cu, s } = ramas(x.codigo);
      if (!g.nombres.size) g.nombres.add(x.grupo);
      if (!cu.nombres.size) cu.nombres.add(x.cuenta);
      if (!s.nombres.size) s.nombres.add(x.subcuenta);
    }
  }

  const importes = (c: Map<string, number>, gastos: number): Importes => ({
    porSucursal: Object.fromEntries(codigos.map((k) => [k, pesos(c.get(k) ?? 0)])), total: pesos([...c.values()].reduce((a, b) => a + b, 0)), gastos,
  });
  const nodo = (nivel: Nivel, codigo: string, a: Acum, hijos: Nodo[], nombreTipo?: string): Nodo => {
    const nombres = nombreTipo ? [nombreTipo] : [...a.nombres];
    return { nivel, codigo, nombres, cambioNombre: nombres.length > 1, ...importes(a.c, a.gastos.size), hijos };
  };
  const ordenar = <T>(m: Map<string, T>) => [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  const tipos = ORDEN_TIPOS.filter((t) => raiz.has(t)).map((t) => {
    const a = raiz.get(t)!;
    return nodo("tipo", t, a, ordenar(a.hijos).map(([gc, g]) =>
      nodo("grupo", gc, g, ordenar(g.hijos).map(([cc, cu]) =>
        nodo("cuenta", cc, cu, ordenar(cu.hijos).map(([sc, s]) => nodo("subcuenta", sc, s, [])))))), NOMBRE_TIPO[t]);
  });
  return {
    disponibles: disponibles.map(({ codigo, nombre, descargar }) => ({ codigo, nombre, descargar })),
    sucursales: elegidas.map(({ codigo, nombre }) => ({ codigo, nombre })),
    vista, sinMovimiento: Boolean(filtros.sinMovimiento),
    desde: v.p.desde, hasta: v.p.hasta, periodoInvalido: v.p.invalido, corte: v.corte, corteInvalido: v.corteInvalido, generadoEn: v.ahora,
    tipos,
    porClasificar: porClasificar.gastos.size ? importes(porClasificar.c, porClasificar.gastos.size) : null,
    total: importes(total.c, total.gastos.size),
    detalle: detalle.sort((a, b) => a.codigo.localeCompare(b.codigo) || a.clave.localeCompare(b.clave)),
  };
}

/** Nombre de un nodo para mostrar: con varios nombres históricos, todos y el aviso del cambio. */
export const nombreNodo = (n: Nodo) => n.nombres.join(" / ") || "—";

export type ArchivoCatalogo = { reporte: ReporteCatalogo; excluidas: string[]; formato: "xlsx" | "pdf"; por: string; en: Date };
export type ErrorDescargaCatalogo = "bloqueado_produccion" | "formato" | "no_encontrada" | "sin_descarga";

/**
 * Descarga (Excel o PDF) con la misma selección de la pantalla: vista, sucursales, periodo, corte y «sin movimiento».
 * Solo incluye las sucursales donde, además de consultar, tiene permiso de descarga; las demás se anotan como excluidas.
 */
export async function prepararDescargaCatalogo(
  sql: Sql, usuarioId: string,
  pedido: { sucursales: string[] | "todas"; desde?: string; hasta?: string; corte?: string; vista?: string; sinMovimiento?: boolean; formato: string },
  { entorno }: { entorno: string },
): Promise<{ ok: true; archivo: ArchivoCatalogo } | { ok: false; error: ErrorDescargaCatalogo }> {
  if (entorno === "produccion") return { ok: false, error: "bloqueado_produccion" };
  if (pedido.formato !== "xlsx" && pedido.formato !== "pdf") return { ok: false, error: "formato" };
  return sql.begin(async (tx) => {
    const disponibles = await sucursalesGastos(tx, usuarioId);
    const pedidas = pedido.sucursales === "todas" ? disponibles : disponibles.filter((s) => (pedido.sucursales as string[]).includes(s.codigo));
    if (!pedidas.length) return { ok: false as const, error: "no_encontrada" as const };
    if (!pedidas.some((s) => s.descargar)) return { ok: false as const, error: "sin_descarga" as const };
    const reporte = await calcularCatalogo(tx, usuarioId, pedido, true);
    if (!reporte) return { ok: false as const, error: "no_encontrada" as const };
    const excluidas = pedidas.filter((s) => !s.descargar);
    const [{ en, por }] = await tx<{ en: Date; por: string }[]>`
      insert into descarga_reporte_gastos (usuario_id, sucursales, excluidas, desde, hasta, corte, formato, contenido)
      values (${usuarioId}, ${pedidas.filter((s) => s.descargar).map((s) => s.id)}::uuid[], ${excluidas.map((s) => s.id)}::uuid[], ${reporte.desde}, ${reporte.hasta},
              ${reporte.corte}, ${pedido.formato}, ${reporte.vista === "hoy" ? "catalogo_hoy" : "catalogo_historica"})
      returning en, (select nombre from usuario where id = ${usuarioId}) as por`;
    return { ok: true as const, archivo: { reporte, excluidas: excluidas.map((s) => s.nombre), formato: pedido.formato as "xlsx" | "pdf", por, en } };
  });
}

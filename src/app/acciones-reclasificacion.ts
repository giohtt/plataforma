"use server";

/**
 * Reclasificación por Dirección (catálogo de egresos, PR 8; 22 dic 2026). Aquí se leen la sesión y el formulario; quién
 * puede reclasificar, las reglas y el bloqueo en producción se comprueban en src/lib/reclasificacion.ts y en la base.
 */
import { redirect } from "next/navigation";
import { obtenerBaseDatos } from "@/lib/db";
import { leerEntorno } from "@/lib/entorno";
import { MENSAJES } from "@/lib/mensajes-gasto";
import { reclasificarPartidas, type ErrorReclasificacion, type PreviaReclasificacion } from "@/lib/reclasificacion";
import { obtenerSesionActual } from "@/lib/sesion-servidor";

export type EstadoReclasificacion = { error?: string; previa?: PreviaReclasificacion; valores?: Record<string, string>; intento: number } | null;

const MENSAJES_RECLASIFICACION: Record<Exclude<ErrorReclasificacion, keyof typeof MENSAJES>, string> = {
  sin_lineas: "Elige la nueva subcuenta de al menos una línea.",
  ya_tiene: "Esa línea ya tiene esa subcuenta.",
  previa_cambio: "Algo cambió desde la vista previa. Revisa la vista previa actualizada antes de confirmar.",
  sin_pago: "Solo se reclasifica lo ya pagado.",
};
const mensaje = (e: ErrorReclasificacion) =>
  e === "confirmar_acceso" ? "Cambia quién puede consultar este egreso: confirma expresamente que lo revisaste." : e === "motivo" ? "Escribe el motivo (de 5 a 300 caracteres)." : (MENSAJES as Record<string, string>)[e] ?? (MENSAJES_RECLASIFICACION as Record<string, string>)[e] ?? "No se pudo reclasificar.";

export async function accionReclasificar(previo: EstadoReclasificacion, datos: FormData): Promise<EstadoReclasificacion> {
  const sesion = await obtenerSesionActual();
  if (!sesion) redirect("/iniciar-sesion");
  const sql = obtenerBaseDatos();
  if (!sql) throw new Error("Sin base de datos");
  const leer = (campo: string, max = 60) => {
    const v = datos.get(campo);
    return typeof v === "string" ? v.slice(0, max) : "";
  };
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const valores: Record<string, string> = { motivo: leer("motivo", 400) };
  const lineas: { orden: number; categoria: string; periodoDesde: string; periodoHasta: string }[] = [];
  const excedentes: typeof lineas = [];
  for (const [k] of datos.entries()) {
    const m = /^(linea|excedente)_(\d{1,2})_categoria$/.exec(k);
    if (!m) continue;
    const f = (c: string, max: number) => (valores[`${m[1]}_${m[2]}_${c}`] = leer(`${m[1]}_${m[2]}_${c}`, max));
    (m[1] === "linea" ? lineas : excedentes).push({ orden: Number(m[2]), categoria: f("categoria", 60), periodoDesde: f("desde", 10), periodoHasta: f("hasta", 10) });
  }
  const intento = (previo?.intento ?? 0) + 1;
  const confirmar = leer("paso", 10) === "confirmar";
  const r = await reclasificarPartidas(sql, sesion.usuarioId, codigo, {
    clave, lineas, excedentes, motivo: valores.motivo, confirmar, huella: leer("huella", 40), confirmoAcceso: leer("confirmo_acceso", 2) === "si",
  }, { entorno: leerEntorno() });
  if (r.ok && r.guardado) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=reclasificado`);
  if (r.ok) return { previa: r.previa, valores, intento };
  return { error: mensaje(r.error), previa: r.previa, valores, intento };
}

"use server";

/** Plazos de anticipos de una sucursal (5 dic 2026), por POST. Quién configura se comprueba en src/lib/plazos-anticipo.ts y en la base. */
import { redirect } from "next/navigation";
import { obtenerBaseDatos } from "@/lib/db";
import { leerEntorno } from "@/lib/entorno";
import { configurarPlazos, type ErrorPlazos, type Previa } from "@/lib/plazos-anticipo";
import { obtenerSesionActual } from "@/lib/sesion-servidor";

export type EstadoPlazos = { error?: string; errores?: Partial<Record<string, string>>; valores?: Record<string, string>; previa?: Previa; intento: number } | null;

const MENSAJES: Record<ErrorPlazos, string> = {
  no_encontrada: "No encontrada.",
  sin_permiso: "Solo Dirección, con su perfil vigente en esta sucursal, configura los plazos de anticipos.",
  horas_comprobar: "Escribe las horas para comprobar: un número entero de 1 a 720.",
  horas_cambio: "Escribe las horas para devolver el cambio: un número entero de 1 a 720.",
  motivo: "Escribe el motivo (de 5 a 300 caracteres).",
  sin_cambio: "Esos ya son los plazos vigentes.",
  bloqueado_produccion: "No disponible en producción todavía.",
};
const CAMPO: Partial<Record<ErrorPlazos, string>> = { horas_comprobar: "horasComprobar", horas_cambio: "horasCambio", motivo: "motivo" };

export async function accionPlazos(previo: EstadoPlazos, datos: FormData): Promise<EstadoPlazos> {
  const sesion = await obtenerSesionActual();
  if (!sesion) redirect("/iniciar-sesion");
  const sql = obtenerBaseDatos();
  if (!sql) throw new Error("Sin base de datos");
  const leer = (c: string, max = 60) => { const v = datos.get(c); return typeof v === "string" ? v.slice(0, max) : ""; };
  const codigo = leer("codigo", 8);
  const valores = { horasComprobar: leer("horasComprobar", 5), horasCambio: leer("horasCambio", 5), motivo: leer("motivo", 400) };
  const intento = (previo?.intento ?? 0) + 1;
  const r = await configurarPlazos(sql, sesion.usuarioId, codigo, { ...valores, confirmar: leer("confirmar", 2) === "si" }, { entorno: leerEntorno() });
  if (!r.ok) {
    const campo = CAMPO[r.error];
    return campo ? { error: "Revisa los campos marcados.", errores: { [campo]: MENSAJES[r.error] }, valores, intento } : { error: MENSAJES[r.error], valores, intento };
  }
  if (r.guardado) redirect(`/sucursales/${codigo}/plazos-anticipos?aviso=guardado`);
  return { valores, previa: r.previa, intento };
}

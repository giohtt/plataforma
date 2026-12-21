"use server";

/** Catálogo operativo de egresos (7 dic 2026), por POST. Quién lo administra se comprueba en src/lib/catalogo-egresos.ts y en la base. */
import { redirect } from "next/navigation";
import { cambiarCatalogo, type ErrorCatalogo, type PreviaCatalogo } from "@/lib/catalogo-egresos";
import { obtenerBaseDatos } from "@/lib/db";
import { leerEntorno } from "@/lib/entorno";
import { obtenerSesionActual } from "@/lib/sesion-servidor";

export type EstadoCatalogo = { error?: string; errores?: Partial<Record<string, string>>; valores?: Record<string, string>; previa?: PreviaCatalogo; intento: number } | null;

const MENSAJES: Record<ErrorCatalogo, string> = {
  sin_permiso: "Solo Dirección, con alcance general vigente, administra el catálogo de egresos.",
  bloqueado_produccion: "No disponible en producción todavía.",
  accion: "Elige qué cambio quieres hacer.",
  tipo: "Elige el tipo de egreso del grupo.",
  destino: "Elige dónde va el cambio.",
  prueba: "Las categorías de prueba no se modifican desde el catálogo.",
  nombre: "Escribe el nombre (de 2 a 80 caracteres).",
  nombre_repetido: "Ya existe ese nombre en el mismo lugar del catálogo.",
  motivo: "Escribe el motivo (de 5 a 300 caracteres).",
  sin_cambio: "Ese ya es el nombre actual.",
  inactivo: "Está desactivado: no se le agregan cuentas ni subcuentas.",
  ya_inactivo: "Ya está desactivado.",
  ya_activo: "Ya está activo.",
  sin_codigos: "Ya no quedan códigos libres en ese lugar del catálogo.",
  ya_restringida: "Esa cuenta ya está marcada como restringida.",
  no_restringida: "Esa cuenta no está marcada como restringida.",
  confirmar_quitar: "Para quitar la restricción, marca que entiendes que esos egresos volverán a verse.",
  ya_aparte: "Esa cuenta ya va en solicitud aparte.",
  no_aparte: "Esa cuenta no está marcada para ir en solicitud aparte.",
  ya_requiere: "Esa subcuenta ya requiere periodo.",
  no_requiere: "Esa subcuenta no requiere periodo.",
  codigo_cambio: "Algo cambió desde la vista previa (el catálogo o lo que escribiste): revisa la vista previa actualizada y confirma de nuevo.",
};
const CAMPO: Partial<Record<ErrorCatalogo, string>> = {
  tipo: "tipo", destino: "destino", nombre: "nombre", nombre_repetido: "nombre", sin_cambio: "nombre", motivo: "motivo",
};

export async function accionCatalogo(previo: EstadoCatalogo, datos: FormData): Promise<EstadoCatalogo> {
  const sesion = await obtenerSesionActual();
  if (!sesion) redirect("/iniciar-sesion");
  const sql = obtenerBaseDatos();
  if (!sql) throw new Error("Sin base de datos");
  const leer = (c: string, max = 100) => { const v = datos.get(c); return typeof v === "string" ? v.slice(0, max) : ""; };
  const valores = { accion: leer("accion", 20), destino: leer("destino", 10), nombre: leer("nombre", 120), tipo: leer("tipo", 20), motivo: leer("motivo", 400),
                    requierePeriodo: leer("requierePeriodo", 2) };
  const intento = (previo?.intento ?? 0) + 1;
  const r = await cambiarCatalogo(sql, sesion.usuarioId, { ...valores, codigoEsperado: leer("codigoEsperado", 10), nombreEsperado: leer("nombreEsperado", 120), confirmar: leer("confirmar", 2) === "si", confirmarQuitar: leer("confirmarQuitar", 2) === "si",
    requierePeriodo: leer("requierePeriodo", 2) === "si", requierePeriodoEsperado: leer("requierePeriodoEsperado", 2) === "si" }, { entorno: leerEntorno() });
  if (!r.ok) {
    const campo = CAMPO[r.error];
    if (r.previa) return { error: MENSAJES[r.error], valores, previa: r.previa, intento };
    return campo ? { error: "Revisa los campos marcados.", errores: { [campo]: MENSAJES[r.error] }, valores, intento } : { error: MENSAJES[r.error], valores, intento };
  }
  // «n» cambia en cada guardado para que los formularios empiecen de nuevo, sin la vista previa anterior.
  if (r.guardado) redirect(`/catalogo-egresos?aviso=guardado&codigo=${encodeURIComponent(r.previa.codigo)}&n=${intento}${Date.now().toString(36)}`);
  return { valores, previa: r.previa, intento };
}

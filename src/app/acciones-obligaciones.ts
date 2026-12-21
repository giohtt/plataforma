"use server";

/**
 * «Mis obligaciones» (8 dic 2026, 15:22), por POST. Quién participa, el paso y el bloqueo en producción se comprueban en
 * src/lib/obligaciones.ts y la base los respalda (0072).
 */
import { redirect } from "next/navigation";
import { obtenerBaseDatos } from "@/lib/db";
import { leerEntorno } from "@/lib/entorno";
import {
  avisarErrorObligacion, comprobarObligacion, confirmarRecepcionObligacion, confirmarReembolsoObligacion, recibirCambioObligacion, registrarExcedenteObligacion, responderPregunta,
  revisarAvisoObligacion,
  type ErrorObligacion,
} from "@/lib/obligaciones";
import { obtenerSesionActual } from "@/lib/sesion-servidor";
import type { EstadoGasto } from "@/app/acciones-gastos";
import { MENSAJES } from "@/lib/mensajes-gasto";

const PROPIOS: Partial<Record<ErrorObligacion, string>> = {
  obligacion: "Esta obligación ya no está pendiente para ti (o ya no eres quien debe atenderla). Recarga la página.",
  paso: "Ese paso ya quedó registrado. Recarga la página.",
  nota: "Escribe la nota (de 5 a 300 caracteres).",
  confirmar_excedente: "Confirma la diferencia exacta que cubriste con dinero personal.",
  no_responsable: "Para recibir el cambio debes ser la responsable vigente de ese lugar en el turno abierto (sin cambio de turno en curso).",
  desglose_falta: "Registra qué compraste: una línea por cosa, con su importe.",
  respuesta: "Escribe tu respuesta (de 2 a 300 caracteres).",
  desglose_suma: "Las líneas de lo que compraste deben sumar exactamente lo que pagaste al proveedor.",
  desglose_excedente: "Lo que pusiste de tu bolsillo, por línea, debe sumar exactamente la diferencia con el anticipo.",
};
const CAMPO: Partial<Record<ErrorObligacion, string>> = {
  importe: "importe", fecha: "pagadoEl", a_quien: "aQuien", comprobante: "tipo", folio: "folio", motivo: "motivoSin", nota: "nota", cambio: "importe",
};
async function inicio() {
  const sesion = await obtenerSesionActual();
  if (!sesion) redirect("/iniciar-sesion");
  const sql = obtenerBaseDatos();
  if (!sql) throw new Error("Sin base de datos");
  return { sesion, sql };
}
const lector = (datos: FormData) => (campo: string, max = 60) => {
  const v = datos.get(campo);
  return typeof v === "string" ? v.slice(0, max) : "";
};
function conError(error: ErrorObligacion, valores: Record<string, string>, intento: number, otros: Partial<Record<ErrorObligacion, string>> = {}): EstadoGasto {
  const texto = PROPIOS[error] ?? MENSAJES[error as keyof typeof MENSAJES];
  const campo = { ...CAMPO, ...otros }[error];
  return campo ? { error: "Revisa los campos marcados.", errores: { [campo]: texto }, valores, intento } : { error: texto, valores, intento };
}

export async function accionConfirmarRecepcion(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const ref = lector(datos)("referencia", 12);
  const r = await confirmarRecepcionObligacion(sql, sesion.usuarioId, ref, { entorno: leerEntorno() });
  if (r.ok) redirect(`/obligaciones?aviso=recibido#${ref}`);
  return conError(r.error, {}, (previo?.intento ?? 0) + 1);
}

export async function accionComprobarObligacion(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const ref = leer("referencia", 12);
  const valores = { gastado: leer("gastado", 20), pagadoEl: leer("pagadoEl", 10), aQuien: leer("aQuien", 200), tipo: leer("tipo", 12), folio: leer("folio", 80),
                    motivoSin: leer("motivoSin", 400), cubrio: leer("cubrio", 20) };
  // Con varias partidas: lo que compró, sin catálogo (descripción, importe y lo que puso de su bolsillo).
  const declaradas: { descripcion: string; importe: string; excedente: string }[] = [];
  const extra: Record<string, string> = {};
  for (let i = 1; i <= 8; i++) {
    const l = { descripcion: leer(`declarada_${i}_descripcion`, 200), importe: leer(`declarada_${i}_importe`, 20), excedente: leer(`declarada_${i}_excedente`, 20) };
    Object.assign(extra, { [`declarada_${i}_descripcion`]: l.descripcion, [`declarada_${i}_importe`]: l.importe, [`declarada_${i}_excedente`]: l.excedente });
    if (l.descripcion || l.importe) declaradas.push(l);
  }
  const r = await comprobarObligacion(sql, sesion.usuarioId, ref, { ...valores, envio: leer("envio", 40), declaradas: leer("varias", 4) === "si" ? declaradas : undefined },
    { entorno: leerEntorno() });
  if (r.ok) redirect(`/obligaciones?aviso=${Number(r.cambio) > 0 ? "comprobado_cambio" : Number(r.excedente) > 0 ? "comprobado_excedente" : "comprobado"}#${ref}`);
  return conError(r.error, { ...valores, ...extra }, (previo?.intento ?? 0) + 1,
    { importe: "gastado", confirmar_excedente: "cubrio", declarado: "declaradas", desglose_suma: "declaradas", desglose_excedente: "declaradas", desglose_falta: "declaradas" });
}

export async function accionRecibirCambioObligacion(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const ref = leer("referencia", 12);
  const valores = { importe: leer("importe", 20) };
  const r = await recibirCambioObligacion(sql, sesion.usuarioId, ref, { ...valores, envio: leer("envio", 40) }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/obligaciones?aviso=cambio_recibido`);
  return conError(r.error, valores, (previo?.intento ?? 0) + 1);
}

export async function accionRegistrarExcedenteObligacion(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const ref = lector(datos)("referencia", 12);
  const r = await registrarExcedenteObligacion(sql, sesion.usuarioId, ref, { entorno: leerEntorno() });
  if (r.ok) redirect(`/obligaciones?aviso=excedente_registrado`);
  return conError(r.error, {}, (previo?.intento ?? 0) + 1);
}

export async function accionConfirmarReembolsoObligacion(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const ref = lector(datos)("referencia", 12);
  const r = await confirmarReembolsoObligacion(sql, sesion.usuarioId, ref, { entorno: leerEntorno() });
  if (r.ok) redirect(`/obligaciones?aviso=reembolso_recibido`);
  return conError(r.error, {}, (previo?.intento ?? 0) + 1);
}

export async function accionAvisarErrorObligacion(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const ref = leer("referencia", 12);
  const valores = { nota: leer("nota", 400) };
  const r = await avisarErrorObligacion(sql, sesion.usuarioId, ref, valores.nota, { entorno: leerEntorno() });
  if (r.ok) redirect(`/obligaciones?aviso=error_avisado#${ref}`);
  return conError(r.error, valores, (previo?.intento ?? 0) + 1);
}

export async function accionResponderPregunta(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const ref = leer("referencia", 12);
  const valores = { respuesta: leer("respuesta", 400) };
  const r = await responderPregunta(sql, sesion.usuarioId, ref, { pregunta: leer("pregunta", 40), respuesta: valores.respuesta }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/obligaciones?aviso=respondida#${ref}`);
  return conError(r.error, valores, (previo?.intento ?? 0) + 1, { respuesta: "respuesta" });
}

export async function accionRevisarAvisoObligacion(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const valores = { nota: leer("nota", 400) };
  const r = await revisarAvisoObligacion(sql, sesion.usuarioId, leer("aviso", 40), valores.nota, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=aviso_revisado`);
  return conError(r.error, valores, (previo?.intento ?? 0) + 1);
}

"use server";

/**
 * Solicitudes de gasto (bloque 6, PR 3), por POST. Aquí se leen la sesión y el formulario; quién puede solicitar o
 * corregir y el bloqueo en producción se comprueban en src/lib/gastos.ts y la base los respalda.
 */
import { redirect } from "next/navigation";
import { obtenerBaseDatos } from "@/lib/db";
import { leerEntorno } from "@/lib/entorno";
import {
  registrarGastoPagado, comprobarAnticipo, confirmarAnticipo, confirmarReembolso, corregirGasto, decidirGasto, decidirReembolso, entregarAnticipo, pagarReembolso, pedirExcedente,
  ampliarPlazoAnticipo, presentarReembolso, recibirCambioAnticipo, registrarComprobante, registrarPago, relacionarDiferencia, resolverCompraDividida, revisarGasto, solicitarGasto, TEXTO_IMPEDIMENTO, type ErrorGasto,
  revisarCambioComprado, type DatosDesglose, clasificarDesglose, aclararDesglose,
} from "@/lib/gastos";
import { MENSAJES } from "@/lib/mensajes-gasto";
import { obtenerSesionActual } from "@/lib/sesion-servidor";

export type EstadoGasto = { error?: string; errores?: Partial<Record<string, string>>; valores?: Record<string, string>; intento: number } | null;

const CAMPO: Partial<Record<ErrorGasto, string>> = {
  concepto: "concepto", categoria: "categoria", importe: "importe", proveedor: "proveedor", nota: "nota",
  sucursal_paga: "paga", compra: "compra", motivo: "motivo", periodo: "periodo", periodo_requerido: "periodo",
  origen: "origen", excede: "importe", fecha: "pagadoEl", cuenta: "cuenta", referencia: "referencia", a_quien: "aQuien", comprobante: "tipo", folio: "folio",
  no_excede: "importeReal",
  pagado_por: "pagadoPor", turno: "turno", turno_abierto: "turno", motivo_ya_pagado: "motivoPagado", hora: "hora",
  revision: "resultado", motivo_revision: "motivo", relacion: "decision",
  desglose: "desglose", desglose_falta: "desglose", desglose_suma: "desglose", desglose_confirmar: "desglose_confirmo",
  desglose_restringida: "desglose", desglose_mezcla: "desglose", desglose_aparte: "desglose", desglose_excedente: "desglose", excedente_varias_partidas: "desglose",
  partidas: "partidas", clasificacion: "clasificacion", motivo_aclaracion: "texto", pregunta: "texto", pregunta_restringida: "texto",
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
function conError(error: ErrorGasto, valores: Record<string, string>, intento: number): EstadoGasto {
  const campo = CAMPO[error];
  return campo ? { error: "Revisa los campos marcados.", errores: { [campo]: MENSAJES[error] }, valores, intento } : { error: MENSAJES[error], valores, intento };
}
const MAX_PARTIDAS = 8;
const campos = (leer: ReturnType<typeof lector>) => {
  const base: Record<string, string> = {
    concepto: leer("concepto", 200), categoria: leer("categoria", 40), importe: leer("importe", 20), proveedor: leer("proveedor", 200), nota: leer("nota", 400),
    periodoDesde: leer("periodoDesde", 10), periodoHasta: leer("periodoHasta", 10), varias: leer("varias", 4),
  };
  // Varias partidas (PR 6): una subcuenta e importe por línea, con su periodo; vuelven al formulario si hay un error.
  if (base.varias === "si") {
    for (let i = 1; i <= MAX_PARTIDAS; i++) {
      for (const [c, max] of [["categoria", 60], ["importe", 20], ["desde", 10], ["hasta", 10]] as const) base[`partida_${i}_${c}`] = leer(`partida_${i}_${c}`, max);
    }
  }
  return base as { concepto: string; categoria: string; importe: string; proveedor: string; nota: string; periodoDesde: string; periodoHasta: string } & Record<string, string>;
};
const partidasDe = (v: Record<string, string>) => v.varias !== "si" ? undefined
  : Array.from({ length: MAX_PARTIDAS }, (_, n) => n + 1)
    .map((i) => ({ categoria: v[`partida_${i}_categoria`] ?? "", importe: v[`partida_${i}_importe`] ?? "", periodoDesde: v[`partida_${i}_desde`], periodoHasta: v[`partida_${i}_hasta`] }))
    .filter((p) => p.categoria || p.importe);

export async function accionSolicitarGasto(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const valores = { ...campos(leer), paga: leer("paga", 40), compra: leer("compra", 40), parte: leer("parte", 3) };
  const intento = (previo?.intento ?? 0) + 1;
  if (valores.parte === "si" && !valores.compra) return conError("compra", valores, intento);
  const r = await solicitarGasto(sql, sesion.usuarioId, codigo,
    { ...valores, partidas: partidasDe(valores), pagaId: valores.paga, compraDe: valores.parte === "si" ? valores.compra : "", envio: leer("envio", 40) }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${r.clave}?aviso=solicitado`);
  return conError(r.error, valores, intento);
}

export async function accionCorregirGasto(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const valores = { ...campos(leer), motivo: leer("motivo", 400) };
  const intento = (previo?.intento ?? 0) + 1;
  const r = await corregirGasto(sql, sesion.usuarioId, codigo, { ...valores, partidas: partidasDe(valores), clave, version: Number(leer("version", 8)),
                                                               confirmoAcceso: leer("confirmo_acceso", 2) === "si" }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=corregido`);
  // Cambia el acceso: se muestra quién lo gana o pierde y se pide confirmación expresa (con los mismos datos capturados).
  if (r.error === "confirmar_acceso") return { error: MENSAJES.confirmar_acceso, valores: { ...valores, cambiaAcceso: "si", ganan: (r.ganan ?? []).join(", "), pierden: (r.pierden ?? []).join(", ") }, intento };
  return conError(r.error, valores, intento);
}

export async function accionDecidirGasto(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const decision = leer("decision", 12);
  const valores = { motivo: leer("motivo", 400) };
  const intento = (previo?.intento ?? 0) + 1;
  if (decision === "rechazado" && valores.motivo.trim().length < 5) {
    return { error: "Revisa los campos marcados.", errores: { motivo: "Para rechazar escribe el motivo (de 5 a 300 caracteres)." }, valores, intento };
  }
  const r = await decidirGasto(sql, sesion.usuarioId, codigo, { clave, version: Number(leer("version", 8)), decision, motivo: valores.motivo }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=${decision}`);
  if (r.error === "motivo") return { error: "Revisa los campos marcados.", errores: { motivo: "El motivo debe tener de 5 a 300 caracteres." }, valores, intento };
  return conError(r.error, valores, intento);
}

/**
 * Desglose real (21 dic 2026): una línea por partida solicitada (`desglose_p_<orden>`) y, si se compró algo que no estaba
 * en lo solicitado, hasta tres subcuentas más (`desglose_n_<i>_…`). Los valores vuelven al formulario si hay un error.
 */
function leerDesglose(datos: FormData, leer: ReturnType<typeof lector>): { desglose: DatosDesglose | undefined; valores: Record<string, string> } {
  const valores: Record<string, string> = {};
  const lineas: DatosDesglose["lineas"] = [];
  for (const [k, v] of datos.entries()) {
    const m = /^desglose_p_(\d{1,2})$/.exec(k);
    if (m && typeof v === "string") {
      valores[k] = v.slice(0, 20);
      const x = leer(`desglose_x_${m[1]}`, 20);
      valores[`desglose_x_${m[1]}`] = x;
      lineas.push({ partida: Number(m[1]), importe: v.slice(0, 20), excedente: x });
    }
  }
  for (let i = 1; i <= 3; i++) {
    const f = (c: string, max: number) => (valores[`desglose_n_${i}_${c}`] = leer(`desglose_n_${i}_${c}`, max));
    const categoria = f("categoria", 60), importe = f("importe", 20), periodoDesde = f("desde", 10), periodoHasta = f("hasta", 10), excedente = f("excedente", 20);
    if (categoria || importe) lineas.push({ partida: null, categoria, importe, periodoDesde, periodoHasta, excedente });
  }
  valores.desglose_confirmo = leer("desglose_confirmo", 4);
  return { desglose: lineas.length ? { lineas, confirmo: valores.desglose_confirmo === "si" } : undefined, valores };
}

const comprobante = (leer: ReturnType<typeof lector>) => ({ tipo: leer("tipo", 12), folio: leer("folio", 80), motivoSin: leer("motivoSin", 400) });

export async function accionRegistrarPago(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const d = leerDesglose(datos, leer);
  const valores = { origen: leer("origen", 30), importe: leer("importe", 20), aQuien: leer("aQuien", 200), pagadoEl: leer("pagadoEl", 10),
                    cuenta: leer("cuenta", 60), referencia: leer("referencia", 80), hora: leer("hora", 8), ...comprobante(leer), ...d.valores };
  const intento = (previo?.intento ?? 0) + 1;
  const cambio = leer("cambio_declarado", 4);
  Object.assign(valores, { cambio_declarado: cambio });
  const r = await registrarPago(sql, sesion.usuarioId, codigo, { ...valores, clave, version: Number(leer("version", 8)), desglose: d.desglose, cambioDeclarado: cambio === "si" },
    { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=pagado`);
  if (r.error === "motivo") return { error: "Revisa los campos marcados.", errores: { motivoSin: "Escribe por qué no hay comprobante (de 5 a 300 caracteres)." }, valores, intento };
  return conError(r.error, valores, intento);
}

export async function accionRegistrarComprobante(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const valores = comprobante(leer);
  const intento = (previo?.intento ?? 0) + 1;
  const r = await registrarComprobante(sql, sesion.usuarioId, codigo, { ...valores, clave }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=comprobante`);
  if (r.error === "motivo") return { error: "Revisa los campos marcados.", errores: { motivoSin: "Escribe por qué no hay comprobante (de 5 a 300 caracteres)." }, valores, intento };
  return conError(r.error, valores, intento);
}

export async function accionPedirExcedente(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const d = leerDesglose(datos, leer);
  const valores = { importeReal: leer("importeReal", 20), ...d.valores };
  const intento = (previo?.intento ?? 0) + 1;
  const r = await pedirExcedente(sql, sesion.usuarioId, codigo, { clave: leer("clave", 20), importeReal: valores.importeReal, envio: leer("envio", 40), desglose: d.desglose },
    { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${r.clave}?aviso=excedente`);
  if (r.error === "importe") return { error: "Revisa los campos marcados.", errores: { importeReal: MENSAJES.importe }, valores, intento };
  return conError(r.error, valores, intento);
}

export async function accionEntregarAnticipo(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const valores = { lugar: leer("lugar", 30), recibe: leer("recibe", 40) };
  const intento = (previo?.intento ?? 0) + 1;
  const r = await entregarAnticipo(sql, sesion.usuarioId, codigo, { ...valores, clave, version: Number(leer("version", 8)) }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=anticipo`);
  if (r.error === "lugar" || r.error === "recibe") return { error: "Revisa los campos marcados.", errores: { [r.error]: MENSAJES[r.error] }, valores, intento };
  return conError(r.error, valores, intento);
}

export async function accionConfirmarAnticipo(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const intento = (previo?.intento ?? 0) + 1;
  const r = await confirmarAnticipo(sql, sesion.usuarioId, codigo, { clave }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=anticipo_recibido`);
  return conError(r.error, {}, intento);
}

export async function accionComprobarAnticipo(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const d = leerDesglose(datos, leer);
  const valores = { gastado: leer("gastado", 20), pagadoEl: leer("pagadoEl", 10), aQuien: leer("aQuien", 200), ...comprobante(leer), ...d.valores };
  const intento = (previo?.intento ?? 0) + 1;
  const cambio = leer("cambio_declarado", 4);
  Object.assign(valores, { cambio_declarado: cambio });
  const r = await comprobarAnticipo(sql, sesion.usuarioId, codigo, { ...valores, clave, envio: leer("envio", 40), desglose: d.desglose, cambioDeclarado: cambio === "si" },
    { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=${r.excedente ? "anticipo_excedente" : Number(r.cambio) > 0 ? "anticipo_cambio" : "anticipo_comprobado"}`);
  if (r.error === "importe") return { error: "Revisa los campos marcados.", errores: { gastado: MENSAJES.importe }, valores, intento };
  if (r.error === "fecha") return { error: "Revisa los campos marcados.", errores: { pagadoEl: "La fecha del pago al proveedor va desde el día de la entrega del anticipo hasta hoy." }, valores, intento };
  if (r.error === "motivo") return { error: "Revisa los campos marcados.", errores: { motivoSin: "Escribe por qué no hay comprobante (de 5 a 300 caracteres)." }, valores, intento };
  if (r.error === "comprobante") return { error: "Revisa los campos marcados.", errores: { tipo: "Para comprobar, elige ticket, nota o factura, o «Sin comprobante» con motivo." }, valores, intento };
  return conError(r.error, valores, intento);
}

export async function accionRecibirCambioAnticipo(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const valores = { importe: leer("importe", 20) };
  const intento = (previo?.intento ?? 0) + 1;
  const r = await recibirCambioAnticipo(sql, sesion.usuarioId, codigo, { clave, importe: valores.importe }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=${Number(r.pendiente) > 0 ? "cambio_parcial" : "cambio_recibido"}`);
  if (r.error === "cambio" || r.error === "importe") return { error: "Revisa los campos marcados.", errores: { importe: MENSAJES[r.error] }, valores, intento };
  return conError(r.error, valores, intento);
}

export async function accionDecidirReembolso(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const decision = leer("decision", 12);
  const valores = { motivo: leer("motivo", 400) };
  const intento = (previo?.intento ?? 0) + 1;
  if (decision === "rechazado" && valores.motivo.trim().length < 5) {
    return { error: "Revisa los campos marcados.", errores: { motivo: "Para rechazar escribe el motivo (de 5 a 300 caracteres)." }, valores, intento };
  }
  const r = await decidirReembolso(sql, sesion.usuarioId, codigo, { clave, decision, motivo: valores.motivo }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=reembolso_${decision}`);
  if (r.error === "motivo_sin_comprobante") return { error: "Revisa los campos marcados.", errores: { motivo: MENSAJES.motivo_sin_comprobante }, valores, intento };
  if (r.error === "motivo") return { error: "Revisa los campos marcados.", errores: { motivo: "El motivo debe tener de 5 a 300 caracteres." }, valores, intento };
  return conError(r.error, valores, intento);
}

/** Revisión de Dirección (1 dic 2026): un asunto a la vez; no cambia importes ni autoriza el reembolso. */
export async function accionRevisarGasto(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const asunto = leer("asunto", 20);
  const valores = { resultado: leer("resultado", 30), motivo: leer("motivo", 400) };
  const intento = (previo?.intento ?? 0) + 1;
  const r = await revisarGasto(sql, sesion.usuarioId, codigo, { clave, asunto, ...valores }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=revisado`);
  return conError(r.error, valores, intento);
}

/** Revisión posterior de un «Cambio en lo comprado» ya pagado (21 dic 2026), con motivo. */
export async function accionRevisarCambio(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const valores = { motivo: leer("motivo", 400) };
  const intento = (previo?.intento ?? 0) + 1;
  const r = await revisarCambioComprado(sql, sesion.usuarioId, codigo, { clave, motivo: valores.motivo }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=cambio_revisado`);
  return conError(r.error, valores, intento);
}

/** Clasifica lo declarado sin acceso al comprobar un anticipo (21 dic 2026, 10:31): una subcuenta por línea. */
export async function accionClasificarDesglose(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const valores: Record<string, string> = {};
  const lineas: { orden: number; categoria: string; periodoDesde: string; periodoHasta: string }[] = [];
  for (const [k, v] of datos.entries()) {
    const m = /^clasificar_(\d{1,2})_categoria$/.exec(k);
    if (!m || typeof v !== "string") continue;
    const f = (c: string, max: number) => (valores[`clasificar_${m[1]}_${c}`] = leer(`clasificar_${m[1]}_${c}`, max));
    lineas.push({ orden: Number(m[1]), categoria: f("categoria", 60), periodoDesde: f("desde", 10), periodoHasta: f("hasta", 10) });
  }
  const intento = (previo?.intento ?? 0) + 1;
  const r = await clasificarDesglose(sql, sesion.usuarioId, codigo, { clave, lineas }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=clasificado`);
  return conError(r.error, valores, intento);
}

export async function accionAclararDesglose(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const valores = { texto: leer("texto", 400), tipo: leer("tipo", 10), orden: leer("orden", 3) };
  const intento = (previo?.intento ?? 0) + 1;
  const tipo = valores.tipo === "nota" ? "nota" : "pregunta";
  const r = await aclararDesglose(sql, sesion.usuarioId, codigo, { clave, tipo, texto: valores.texto, orden: valores.orden ? Number(valores.orden) : null }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=${tipo === "nota" ? "nota_interna" : "pregunta"}`);
  return conError(r.error, valores, intento);
}

/** Dirección decide si un faltante sugerido está relacionado con el pago de un turno cerrado (1 dic 2026). */
export async function accionRelacionarDiferencia(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const valores = { decision: leer("decision", 20), motivo: leer("motivo", 400), clase: leer("clase", 20), caso: leer("caso", 40) };
  const intento = (previo?.intento ?? 0) + 1;
  const r = await relacionarDiferencia(sql, sesion.usuarioId, codigo, { clave, ...valores }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=relacion`);
  if (r.error === "motivo") return { error: "Revisa los campos marcados.", errores: { motivo: "Escribe el motivo (de 5 a 300 caracteres)." }, valores, intento };
  return conError(r.error, valores, intento);
}

export async function accionCompraDividida(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const valores = { decision: leer("decision", 20), motivo: leer("motivo", 400) };
  const intento = (previo?.intento ?? 0) + 1;
  const r = await resolverCompraDividida(sql, sesion.usuarioId, codigo, { clave, ...valores }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=compra_dividida`);
  if (r.error === "motivo") return { error: "Revisa los campos marcados.", errores: { motivo: "Escribe el motivo (de 5 a 300 caracteres)." }, valores, intento };
  if (r.error === "decision") return { error: "Revisa los campos marcados.", errores: { decision: "Elige «Misma compra» o «Compras independientes»." }, valores, intento };
  return conError(r.error, valores, intento);
}

export async function accionAmpliarPlazo(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const valores = { plazo: leer("plazo", 20), fecha: leer("fecha", 10), hora: leer("hora", 5), motivo: leer("motivo", 400) };
  const intento = (previo?.intento ?? 0) + 1;
  const r = await ampliarPlazoAnticipo(sql, sesion.usuarioId, codigo, { clave, ...valores }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=plazo_ampliado`);
  if (r.error === "motivo") return { error: "Revisa los campos marcados.", errores: { motivo: "Escribe el motivo (de 5 a 300 caracteres)." }, valores, intento };
  if (r.error === "fecha" || r.error === "plazo") return { error: "Revisa los campos marcados.", errores: { fecha: MENSAJES.plazo }, valores, intento };
  return conError(r.error, valores, intento);
}

export async function accionPagarReembolso(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const valores = { origen: leer("origen", 30), cuenta: leer("cuenta", 60), referencia: leer("referencia", 80) };
  const intento = (previo?.intento ?? 0) + 1;
  const r = await pagarReembolso(sql, sesion.usuarioId, codigo, { clave, ...valores }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=reembolso_pagado`);
  return conError(r.error, valores, intento);
}

export async function accionConfirmarReembolso(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const intento = (previo?.intento ?? 0) + 1;
  const r = await confirmarReembolso(sql, sesion.usuarioId, codigo, { clave }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=reembolso_recibido`);
  return conError(r.error, {}, intento);
}

export async function accionPresentarReembolso(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const clave = leer("clave", 20);
  const valores = { nota: leer("nota", 400) };
  const intento = (previo?.intento ?? 0) + 1;
  const r = await presentarReembolso(sql, sesion.usuarioId, codigo, { clave, nota: valores.nota }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${clave}?aviso=reembolso_presentado`);
  if (r.error === "nota") return { error: "Revisa los campos marcados.", errores: { nota: "Escribe qué corregiste o qué información agregas (de 5 a 300 caracteres)." }, valores, intento };
  return conError(r.error, valores, intento);
}

export async function accionRegistrarGastoPagado(previo: EstadoGasto, datos: FormData): Promise<EstadoGasto> {
  const { sesion, sql } = await inicio();
  const leer = lector(datos);
  const codigo = leer("codigo", 8);
  const valores = {
    ...campos(leer), ...comprobante(leer), origen: leer("origen", 30), pagadoPor: leer("pagadoPor", 40), pagadoEl: leer("pagadoEl", 10),
    pagaId: leer("paga", 40), turno: leer("turno", 40), hora: leer("hora", 8), aQuien: leer("aQuien", 200), cuenta: leer("cuenta", 60), referencia: leer("referencia", 80), motivoPagado: leer("motivoPagado", 400),
  };
  const intento = (previo?.intento ?? 0) + 1;
  const r = await registrarGastoPagado(sql, sesion.usuarioId, codigo, { ...valores, partidas: partidasDe(valores), envio: leer("envio", 40) }, { entorno: leerEntorno() });
  if (r.ok) redirect(`/sucursales/${codigo}/gastos/${r.clave}?aviso=ya_pagado`);
  if (r.error === "motivo") return { error: "Revisa los campos marcados.", errores: { motivoSin: "Escribe por qué no hay comprobante (de 5 a 300 caracteres)." }, valores, intento };
  if (r.error === "comprobante") return { error: "Revisa los campos marcados.", errores: { tipo: "Elige ticket, nota o factura, o «Sin comprobante» con motivo." }, valores, intento };
  if (r.error === "fecha") return { error: "Revisa los campos marcados.", errores: { pagadoEl: "La fecha no puede ser futura y, si fue en efectivo, cae dentro del turno elegido." }, valores, intento };
  return conError(r.error, valores, intento);
}

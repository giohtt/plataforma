/** Textos y tipos de gastos que también usa el navegador (sin acceso a la base). */

/** Por qué una persona no puede decidir un gasto (impedimento_decision_gasto). */
export type Impedimento = "ya_decidido" | "propio" | "de_direccion" | "sin_facultad" | "limite" | "diario" | "ya_pagado";
/** «sin_autorizacion_previa»: se registró después de pagarse (PR 8); no pasa por la ruta de autorización. */
export type EstadoGasto = "por_autorizar" | "autorizado" | "rechazado" | "sin_autorizacion_previa";
export const NOMBRE_ESTADO_GASTO: Record<EstadoGasto, string> = {
  por_autorizar: "Por autorizar", autorizado: "Autorizado", rechazado: "Rechazado",
  sin_autorizacion_previa: "Pagado sin autorización previa · por revisar · Dirección",
};

/** Autorización previa del pago, por fecha y hora (PR 8). */
export type AutorizacionPrevia = "comprobada" | "no_comprobada" | "sin_autorizacion_previa" | "pendiente";
export const NOMBRE_AUTORIZACION_PREVIA: Record<AutorizacionPrevia, string> = {
  comprobada: "Autorización previa comprobada", no_comprobada: "Autorización previa no comprobada",
  sin_autorizacion_previa: "Pagado sin autorización previa", pendiente: "Pagado · autorización pendiente",
};

export type OrigenPago = "bolsa_visitas" | "cajon_mensualidades" | "transferencia" | "tarjeta" | "dinero_personal" | "anticipo";
export const NOMBRE_ORIGEN: Record<OrigenPago, string> = {
  bolsa_visitas: "Bolsa de visitas", cajon_mensualidades: "Cajón de mensualidades", transferencia: "Transferencia",
  tarjeta: "Tarjeta", dinero_personal: "Dinero personal (pendiente de reembolso)", anticipo: "Anticipo comprobado",
};

export type LugarAnticipo = "bolsa_visitas" | "cajon_mensualidades";

/** Reembolso de lo pagado con dinero personal (bloque 6, PR 7). */
export type EstadoReembolso = "por_decidir" | "presentado_de_nuevo" | "rechazado" | "por_pagar" | "pagado" | "recibido";
export const NOMBRE_REEMBOLSO: Record<EstadoReembolso, string> = {
  por_decidir: "Reembolso por decidir · Dirección", presentado_de_nuevo: "Reembolso presentado de nuevo · por decidir · Dirección",
  rechazado: "Reembolso rechazado · puede presentarse de nuevo", por_pagar: "Reembolso autorizado · por pagar",
  pagado: "Reembolso pagado · falta que lo confirme quien lo recibe", recibido: "Reembolso recibido",
};
export type OrigenReembolso = "bolsa_visitas" | "cajon_mensualidades" | "transferencia";
export type Comprobacion = "por_comprobar" | "comprobado" | "sin_comprobante";
export const NOMBRE_COMPROBACION: Record<Comprobacion, string> = {
  // «Comprobado» solo con tipo y folio escritos se muestra como declarado (aprobado el 4 dic 2026): sin archivo no está
  // verificado. Cuando haya fotos se distinguirán «Comprobante adjunto» y «Revisado por Dirección».
  por_comprobar: "Por comprobar", comprobado: "Comprobante declarado · sin archivo", sin_comprobante: "Sin comprobante · por revisar · Dirección",
};

/** Texto para quien no puede decidir un gasto, y a quién le llega. */
export const TEXTO_IMPEDIMENTO: Record<Impedimento, string> = {
  ya_decidido: "Esta versión ya se decidió.",
  propio: "Tú solicitaste este gasto: lo decide otra persona con facultad suficiente.",
  de_direccion: "Lo solicitó Dirección: solo lo decide Dirección.",
  sin_facultad: "No tienes facultad vigente para autorizar gastos aquí (en la sucursal beneficiada y, si es otra, en la que paga).",
  limite: "La compra pasa tu límite por gasto: la decide quien tenga facultad suficiente (Gestión administrativa o Dirección).",
  diario: "Con este gasto pasarías tu acumulado de hoy: lo decide quien tenga facultad suficiente (Gestión administrativa o Dirección).",
  ya_pagado: "Se registró después de pagarse: no se autoriza, lo revisa Dirección.",
};

/**
 * Revisión de Dirección (decidida el 1 dic 2026). Cada asunto se revisa aparte: revisar el pago sin autorización previa
 * no acepta la falta de comprobante ni autoriza el reembolso, y la marca de «sin autorización previa» se conserva.
 */
export type AsuntoRevision = "autorizacion" | "comprobante";
export type ResultadoRevision = "procede" | "observacion_pendiente" | "observacion_atendida" | "aceptado_sin_comprobante" | "comprobante_pedido";
export const NOMBRE_RESULTADO_REVISION: Record<ResultadoRevision, string> = {
  procede: "Revisado: procede",
  observacion_pendiente: "Revisado con observación · pendiente",
  observacion_atendida: "Revisado con observación · atendida",
  aceptado_sin_comprobante: "Se acepta sin comprobante",
  comprobante_pedido: "Comprobante pedido · sigue pendiente",
};
/** Opciones de revisión por asunto, en el orden en que se muestran. */
export const RESULTADOS_REVISION: Record<AsuntoRevision, ResultadoRevision[]> = {
  autorizacion: ["procede", "observacion_pendiente", "observacion_atendida"],
  comprobante: ["aceptado_sin_comprobante", "comprobante_pedido"],
};
/** Llevan motivo obligatorio. */
export const REVISION_CON_MOTIVO: ResultadoRevision[] = ["observacion_pendiente", "observacion_atendida", "aceptado_sin_comprobante"];
/** Cierran el pendiente de su asunto (los demás lo dejan abierto). */
export const REVISION_CIERRA: ResultadoRevision[] = ["procede", "observacion_atendida", "aceptado_sin_comprobante"];

/** Cómo va la revisión del pago sin autorización previa; la marca «sin autorización previa» siempre se conserva. */
export function textoRevisionAutorizacion(r: ResultadoRevision | null): string {
  if (r === "procede") return "revisado por Dirección: procede";
  if (r === "observacion_pendiente") return "revisado con observación · pendiente";
  if (r === "observacion_atendida") return "revisado con observación · atendida";
  return "por revisar · Dirección";
}
/** Texto de la comprobación con la revisión de Dirección de la falta de comprobante. */
export function textoComprobacion(c: Comprobacion, r: ResultadoRevision | null): string {
  if (c !== "sin_comprobante") return NOMBRE_COMPROBACION[c];
  if (r === "aceptado_sin_comprobante") return "Sin comprobante · aceptado por Dirección";
  if (r === "comprobante_pedido") return "Sin comprobante · comprobante pedido por Dirección";
  return NOMBRE_COMPROBACION.sin_comprobante;
}
/** Estado del gasto con la revisión: «Pagado sin autorización previa · revisado por Dirección: procede». */
export function textoEstadoGasto(e: EstadoGasto, r: ResultadoRevision | null): string {
  return e === "sin_autorizacion_previa" ? `Pagado sin autorización previa · ${textoRevisionAutorizacion(r)}` : NOMBRE_ESTADO_GASTO[e];
}

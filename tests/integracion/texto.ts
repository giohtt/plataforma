/**
 * Texto de un resultado para comprobar que NO aparece un monto (por ejemplo, en un conteo a ciegas), sin los
 * identificadores internos (UUID) ni las fechas y horas técnicas (ISO). Esos se generan al azar o con la hora y pueden
 * contener por casualidad las mismas cifras: el 7 dic 2026 el identificador «3100bb52-…» hizo fallar la búsqueda de
 * «3100». Los montos y los demás datos se conservan tal cual.
 */
export function textoSinIdentificadores(valor: unknown): string {
  return JSON.stringify(valor)
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "«id»")
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, "«fecha»");
}

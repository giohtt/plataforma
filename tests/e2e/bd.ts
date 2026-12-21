import postgres from "postgres";

/**
 * Conexión de las pruebas de extremo a extremo con su base (E2E_DATABASE_URL): una por proceso de Playwright, compartida
 * por todos los archivos que corre ese proceso.
 *
 * Antes cada archivo abría la suya y la cerraba en `afterAll`. Con `fullyParallel`, un mismo proceso puede volver a un
 * archivo después de haber corrido su `afterAll` (Playwright repite `beforeAll`, pero el módulo ya está cargado), y las
 * pruebas usaban una conexión ya cerrada: «write CONNECTION_ENDED». Ahora no se cierra a mano: `idle_timeout` suelta
 * las conexiones inactivas (se reabren solas en la siguiente consulta), así el proceso puede terminar sin quedarse
 * esperando.
 */
export const sql = postgres(process.env.E2E_DATABASE_URL!, { max: 2, prepare: false, onnotice: () => {}, idle_timeout: 5 });

const LETRAS = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
/**
 * Código único para una sucursal de prueba: la letra de la prueba y 4 caracteres de una secuencia de la base. Antes eran
 * 4 caracteres al azar, y con cientos de sucursales por corrida dos pruebas podían sacar el mismo código (choque con
 * «sucursal_codigo_unico»). La secuencia es la misma para todos los procesos de Playwright: nunca se repite.
 */
export async function codigoSucursal(letra: string) {
  const [{ n }] = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('pruebas: secuencia de códigos de sucursal'))`;
    await tx`create sequence if not exists pruebas_codigo_sucursal`;
    return tx<{ n: number }[]>`select nextval('pruebas_codigo_sucursal')::int as n`;
  });
  let x = n, s = "";
  for (let i = 0; i < 4; i++) { s = LETRAS[x % 34] + s; x = Math.floor(x / 34); }
  return `${letra}${s}`;
}

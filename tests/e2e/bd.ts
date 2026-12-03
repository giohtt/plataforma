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

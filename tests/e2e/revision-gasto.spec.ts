import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { cifrarContrasena } from "../../src/lib/contrasena";
import { registrarGastoPagado } from "../../src/lib/gastos";

/**
 * Bloque 6 (decidido el 1 dic 2026, 15:59; solo datos ficticios): Dirección revisa un gasto pagado sin autorización
 * previa y sin comprobante. La observación pendiente no se cierra sola; pedir el comprobante deja el pendiente abierto y
 * quien registró el pago puede agregarlo; revisar no autoriza el reembolso; la marca se conserva. Solo Dirección.
 */
const sql = postgres(process.env.E2E_DATABASE_URL!, { max: 2, prepare: false, onnotice: () => {} });
test.afterAll(async () => sql.end({ timeout: 5 }));
const PRUEBAS = { entorno: "pruebas" as const };
const CLAVE = "frase para probar la revision de gastos 2026";
const id = () => randomUUID().slice(0, 8);
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());

async function cuenta(nombre: string, rol: string, sucursal: string | null) {
  const correo = `revision-${id()}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena) values (${nombre}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  if (sucursal) await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${u.id}, ${rol}, ${sucursal}, 'Prueba de la revisión')`;
  else await sql`insert into alcance_general (usuario_id, rol, motivo) values (${u.id}, ${rol}, 'Prueba de la revisión')`;
  return { id: u.id, correo, nombre };
}
async function entrar(page: Page, correo: string) {
  await page.context().clearCookies();
  await page.goto("/iniciar-sesion");
  await page.getByLabel("Correo").fill(correo);
  await page.getByLabel("Contraseña").fill(CLAVE);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page).toHaveURL(/\/$/);
}

test("Dirección revisa: observación pendiente y luego atendida; pide el comprobante y quien pagó lo agrega; el reembolso sigue por decidir", async ({ page }) => {
  test.setTimeout(90_000);
  const codigo = `V${Array.from({ length: 4 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789"[Math.floor(Math.random() * 34)]).join("")}`;
  const [s] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${"Revisión " + codigo}, ${codigo}) returning id`;
  const enc = await cuenta(`Encargado ${id()}`, "encargado", s.id);
  const ges = await cuenta(`Gestión ${id()}`, "gestion_administrativa", s.id);
  const dir = await cuenta(`Dirección ${id()}`, "direccion", null);
  const r = await registrarGastoPagado(sql, enc.id, codigo, {
    concepto: "Cloro ficticio", categoria: "prueba_limpieza", importe: "150", proveedor: "", nota: "", pagaId: "", origen: "dinero_personal", pagadoPor: enc.id,
    pagadoEl: hoy(), turno: "", aQuien: "", cuenta: "", referencia: "", motivoPagado: "Prueba ficticia: urgente", tipo: "sin", folio: "",
    motivoSin: "Prueba ficticia: no dieron ticket", envio: randomUUID() }, PRUEBAS);
  if (!r.ok) throw new Error(r.error);
  const url = `/sucursales/${codigo}/gastos/${r.clave}`;

  // Gestión administrativa ve el estado, pero no revisa.
  await entrar(page, ges.correo);
  await page.goto(url);
  await expect(page.getByTestId("revision-autorizacion")).toContainText("por revisar · Dirección");
  await expect(page.getByTestId("formulario-revision-autorizacion")).toHaveCount(0);
  await expect(page.getByTestId("formulario-revision-comprobante")).toHaveCount(0);

  // Dirección: observación pendiente, con motivo obligatorio.
  await entrar(page, dir.correo);
  await page.goto(url);
  const aut = page.getByTestId("formulario-revision-autorizacion");
  await aut.getByLabel(/Revisado con observación · pendiente/).check();
  await aut.getByRole("button", { name: "Guardar revisión" }).click();
  await expect(page.getByTestId("formulario-revision-autorizacion").getByText(/Escribe el motivo/)).toBeVisible();
  await page.getByTestId("formulario-revision-autorizacion").getByLabel(/Revisado con observación · pendiente/).check();
  await page.getByTestId("formulario-revision-autorizacion").getByLabel("Motivo (obligatorio)").fill("Prueba: falta explicar la urgencia");
  await page.getByTestId("formulario-revision-autorizacion").getByRole("button", { name: "Guardar revisión" }).click();
  await expect(page.locator("p.aviso[role=status]")).toContainText("Revisión guardada");
  await expect(page.getByTestId("estado-gasto")).toContainText("Pagado sin autorización previa · revisado con observación · pendiente");
  await expect(page.getByTestId("reembolso-gasto")).toContainText("Reembolso por decidir");
  // Pide el comprobante: sigue pendiente.
  const comp = page.getByTestId("formulario-revision-comprobante");
  await comp.getByLabel(/Comprobante pedido/).check();
  await comp.getByRole("button", { name: "Guardar revisión" }).click();
  await expect(page.getByTestId("revision-comprobante")).toHaveText("Sin comprobante · comprobante pedido por Dirección");
  // Marca atendida la observación: la marca de «sin autorización previa» se conserva.
  const aut2 = page.getByTestId("formulario-revision-autorizacion");
  await expect(aut2.getByLabel(/Revisado con observación · pendiente/)).toHaveCount(0);
  await aut2.getByLabel(/Revisado con observación · atendida/).check();
  await aut2.getByLabel("Motivo (obligatorio)").fill("Prueba: el Encargado explicó la urgencia");
  await aut2.getByRole("button", { name: "Guardar revisión" }).click();
  await expect(page.getByTestId("estado-gasto")).toContainText("Pagado sin autorización previa · revisado con observación · atendida");
  await expect(page.getByTestId("formulario-revision-autorizacion")).toHaveCount(0);
  await expect(page.getByTestId("revisiones").locator("li")).toHaveCount(3);
  await expect(page.getByTestId("reembolso-gasto")).toContainText("Reembolso por decidir");

  // Quien registró el pago agrega el comprobante pedido: queda comprobado; la revisión se conserva.
  await entrar(page, enc.correo);
  await page.goto(url);
  await page.getByTestId("abrir-comprobante").click();
  await page.getByTestId("formulario-comprobante").getByLabel("Tipo de comprobante").selectOption("ticket");
  await page.getByTestId("formulario-comprobante").getByRole("button", { name: "Guardar comprobante" }).click();
  await expect(page.getByTestId("comprobacion")).toHaveText("Comprobado");
  await expect(page.getByTestId("revisiones")).toContainText("Comprobante pedido · sigue pendiente");
  await expect(page.getByTestId("estado-gasto")).toContainText("Pagado sin autorización previa");
});

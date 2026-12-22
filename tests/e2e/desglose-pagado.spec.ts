import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "./bd";
import { sucursalesExclusivas } from "./alterar";
import { cifrarContrasena } from "../../src/lib/contrasena";
import { decidirGasto } from "../../src/lib/gastos";

/**
 * Catálogo de egresos, PR 6 (21 dic 2026; solo datos ficticios): desglose real al pagar y «Cambio en lo comprado».
 * La solicitud con dos partidas se prepara directo en la base. Quien paga ve la propuesta con el mismo importe y la confirma; con otro importe, la captura. Una subcuenta
 * que no estaba en lo solicitado queda por revisar, y la revisa Dirección general, no quien pagó.
 */
const PRUEBAS = { entorno: "pruebas" as const };
const CLAVE = "frase para probar el desglose real 2026";
async function cuenta(nombre: string, rol: string, sucursal: string, general = false) {
  const correo = `dp-${randomUUID().slice(0, 8)}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena) values (${nombre}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${u.id}, ${rol}, ${sucursal}, 'Prueba de navegador')`;
  if (general) {
    await sql`insert into alcance_general (usuario_id, rol, motivo) values (${u.id}, 'direccion', 'Prueba de navegador')`;
    await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, sin_limite, motivo) values (${u.id}, 'autorizacion.gasto', true, true, 'Prueba de navegador')`;
  }
  return { id: u.id, correo };
}
async function entrar(page: Page, correo: string) {
  await page.context().clearCookies();
  await page.goto("/iniciar-sesion");
  await page.getByLabel("Correo").fill(correo);
  await page.getByLabel("Contraseña").fill(CLAVE);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page).toHaveURL(/\/$/);
}

test("desglose real al pagar y revisión del cambio en lo comprado", async ({ page }) => {
  test.setTimeout(120_000);
  const { propia: x } = await sucursalesExclusivas(sql, "Desglose");
  const dg = await cuenta(`Dirección general desglose ${randomUUID().slice(0, 6)}`, "direccion", x.id, true);
  const adm = await cuenta(`Administración desglose ${randomUUID().slice(0, 6)}`, "administracion", x.id);
  const enc = await cuenta(`Encargado desglose ${randomUUID().slice(0, 6)}`, "encargado", x.id);
  const clave = await sql.begin(async (tx) => {
    const [g] = await tx<{ id: string; clave: string }[]>`insert into gasto (sucursal_id, sucursal_paga_id, solicitado_por, clave_envio, numero, clave)
                                                          values (${x.id}, ${x.id}, ${enc.id}, ${randomUUID()}, 0, '') returning id, clave`;
    await tx`insert into gasto_version (gasto_id, version, concepto, categoria, importe, proveedor, registrada_por)
             values (${g.id}, 1, 'Compra ficticia de insumos', 'prueba_limpieza', 800, ${`Proveedor ficticio ${randomUUID().slice(0, 6)}`}, ${enc.id})`;
    await tx`insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta) values (${g.id}, 1, 1, 'prueba_limpieza', 500, '', '', '')`;
    await tx`insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta) values (${g.id}, 1, 2, 'prueba_papeleria', 300, '', '', '')`;
    return g.clave;
  });
  const d = await decidirGasto(sql, dg.id, x.codigo, { clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS);
  if (!d.ok) throw new Error(d.error);

  await entrar(page, adm.correo);
  await page.goto(`/sucursales/${x.codigo}/gastos/${clave}`);
  await expect(page.getByTestId("partidas-solicitadas")).toContainText("Limpieza (de prueba): $500.00");
  await expect(page.getByTestId("categoria-gasto")).toHaveText("Varias partidas (ver desglose: lo solicitado)");
  const f = page.getByTestId("formulario-pago");
  await f.getByRole("radio", { name: "Transferencia" }).check();
  await f.getByLabel("Cuenta de origen (nombre corto)").fill("Cuenta ficticia");
  await f.getByLabel("Referencia de la operación").fill("TRF-321");
  // Mismo importe: se propone lo solicitado y hay que confirmarlo.
  await expect(f.getByTestId("desglose-indicacion")).toContainText("Es el mismo importe solicitado");
  await expect(f.getByTestId("desglose-partida-1")).toHaveValue("500.00");
  await expect(f.getByTestId("desglose-partida-2")).toHaveValue("300.00");
  await f.getByRole("button", { name: "Registrar pago" }).click();
  await expect(page.getByText("Confirma que el desglose coincide con el comprobante.")).toBeVisible();
  // Otro importe: sin propuesta; se captura. Lo de papelería no se compró; se compró otra cosa.
  const g = page.getByTestId("formulario-pago");
  await g.getByLabel("Importe pagado").fill("750");
  await expect(g.getByTestId("desglose-indicacion")).toContainText("El importe es distinto de lo solicitado");
  await expect(g.getByTestId("desglose-partida-1")).toHaveValue("");
  await expect(g.getByTestId("desglose-confirmo")).toHaveCount(0);
  await g.getByTestId("desglose-partida-1").fill("480");
  await g.getByTestId("agregar-subcuenta-desglose").click();
  await g.getByLabel("Subcuenta que no estaba en lo solicitado").selectOption({ label: "00.01.05 · Categorías de prueba › Otros (de prueba)" });
  await g.getByTestId("desglose-nueva-1").getByLabel("Importe").fill("200");
  await g.getByRole("button", { name: "Registrar pago" }).click();
  await expect(page.getByText("El desglose real debe sumar exactamente lo pagado.")).toBeVisible();
  const h = page.getByTestId("formulario-pago");
  await expect(h.getByTestId("desglose-partida-1")).toHaveValue("480");
  await h.getByTestId("desglose-nueva-1").getByLabel("Importe").fill("270");
  await h.getByRole("button", { name: "Registrar pago" }).click();
  await expect(page.getByTestId("importe-pagado")).toHaveText("$750.00");
  await expect(page.getByTestId("desglose-pagado")).toContainText("Limpieza (de prueba): $480.00");
  await expect(page.getByTestId("desglose-pagado")).toContainText("Otros (de prueba): $270.00 · no estaba en lo solicitado");
  await expect(page.getByTestId("cambio-comprado")).toContainText("Cambio en lo comprado · por revisar");
  await expect(page.getByTestId("categoria-gasto")).toHaveText("Varias partidas (ver desglose: lo solicitado y lo realmente pagado)");
  await expect(page.getByTestId("formulario-revision-cambio")).toHaveCount(0);

  await entrar(page, dg.correo);
  await page.goto(`/sucursales/${x.codigo}/gastos/${clave}`);
  const r = page.getByTestId("formulario-revision-cambio");
  await r.getByLabel("Motivo de la revisión (obligatorio)").fill("Se compró otro insumo en lugar de papelería (ficticio)");
  await r.getByRole("button", { name: "Dar por revisado" }).click();
  await expect(page.getByRole("status")).toContainText("Cambio en lo comprado revisado");
  await expect(page.getByTestId("cambio-comprado")).toContainText("revisado después del pago");
  await expect(page.getByTestId("cambio-comprado")).toContainText("No es autorización previa.");
  await expect(page.getByTestId("formulario-revision-cambio")).toHaveCount(0);

  await page.goto(`/reportes/gastos?sucursal=${x.codigo}`);
  await page.getByTestId("vista-categoria").click();
  await expect(page.getByTestId("nota-por-categoria")).toHaveText("Un gasto con varias partidas aparece en cada subcuenta; el total lo cuenta una vez.");
  await expect(page.getByTestId("revisado-reporte").first()).toContainText("Cambio en lo comprado · revisado después del pago (no es autorización previa)");
});

import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "./bd";
import { sucursalesExclusivas } from "./alterar";
import { cuentaRestringidaDePrueba } from "./catalogo-prueba";
import { cifrarContrasena } from "../../src/lib/contrasena";

/**
 * Catálogo de egresos, PR 5 (17 dic 2026; solo datos ficticios): Dirección general indica «Requiere periodo» al crear
 * una subcuenta y en una existente, con vista previa, motivo e historial; la solicitud pide el periodo donde se requiere
 * y el detalle lo muestra con la ruta de la partida. La cuenta se crea con el ayudante que turna la creación de grupos.
 */
const CLAVE = "frase para probar partidas y periodo 2026";
const MOTIVO = "Prueba ficticia de navegador: requiere periodo";
const id = () => randomUUID().slice(0, 6);
async function cuenta(nombre: string, rol: string, sucursal: string, general = false) {
  const correo = `pp-${randomUUID().slice(0, 8)}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena) values (${nombre}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${u.id}, ${rol}, ${sucursal}, 'Prueba de navegador')`;
  if (general) await sql`insert into alcance_general (usuario_id, rol, motivo) values (${u.id}, 'direccion', 'Prueba de navegador')`;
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

test("«Requiere periodo» desde el catálogo y el periodo en la solicitud", async ({ page }) => {
  test.setTimeout(120_000);
  const { propia: x } = await sucursalesExclusivas(sql, "Periodo");
  const dg = await cuenta(`Dirección general periodo ${id()}`, "direccion", x.id, true);
  const rec = await cuenta(`Recepción periodo ${id()}`, "recepcion", x.id);
  const { cuenta: c } = await cuentaRestringidaDePrueba(dg.id, MOTIVO);
  const [{ cuentaCodigo }] = await sql<{ cuentaCodigo: string }[]>`select codigo as "cuentaCodigo" from catalogo_cuenta where id = ${c}`;
  const [{ nomina }] = await sql<{ nomina: string }[]>`select codigo as nomina from categoria_gasto where cuenta_id = ${c}`;
  const renta = `Renta ficticia ${id()}`;

  await entrar(page, dg.correo);
  await page.goto("/catalogo-egresos");
  // Al crear: la casilla no viene marcada; se marca a propósito y la vista previa lo dice.
  const f = page.getByTestId("formulario-crear_subcuenta");
  await f.locator("select[name=destino]").selectOption(cuentaCodigo);
  await f.locator("input[name=nombre]").fill(renta);
  await expect(f.getByTestId("requiere-periodo").getByRole("checkbox")).not.toBeChecked();
  await f.getByTestId("requiere-periodo").getByRole("checkbox").check();
  await f.getByLabel("Motivo (obligatorio)").fill(MOTIVO);
  await f.getByRole("button", { name: "Ver vista previa" }).click();
  const v = page.getByTestId("vista-previa-crear_subcuenta");
  await expect(v.getByTestId("previa-requiere-periodo")).toHaveText("Requiere periodo: sí (fecha inicial y final en cada solicitud).");
  const codigoRenta = (await v.getByTestId("previa-codigo").locator("strong").textContent())!.trim();
  await v.getByRole("button", { name: "Confirmar y guardar" }).click();
  await expect(page.getByTestId("aviso-catalogo")).toContainText(`(${codigoRenta})`);
  await expect(page.locator(`tr[data-codigo='${codigoRenta}']`).getByTestId("subcuenta-requiere-periodo")).toHaveText("Requiere periodo");

  // En una existente: vista previa con lo que no cambia; historial.
  const p = page.getByTestId("formulario-requerir_periodo");
  await p.locator("select[name=destino]").selectOption(nomina);
  await p.getByLabel("Motivo (obligatorio)").fill(MOTIVO);
  await p.getByRole("button", { name: "Ver vista previa" }).click();
  const vp = page.getByTestId("vista-previa-requerir_periodo");
  await expect(vp.getByTestId("previa-periodo")).toContainText("No modifica ni invalida lo ya registrado: 0 solicitud(es) sin pagar");
  await vp.getByRole("button", { name: "Confirmar y guardar" }).click();
  await expect(page.locator(`tr[data-codigo='${nomina}']`).getByTestId("subcuenta-requiere-periodo")).toHaveText("Requiere periodo");
  await expect(page.getByTestId("historial-catalogo")).toContainText(`Indicó «Requiere periodo» en la subcuenta ${nomina}`);

  // La solicitud lo pide donde se requiere.
  await entrar(page, rec.correo);
  await page.goto(`/sucursales/${x.codigo}/gastos`);
  await page.getByTestId("abrir-solicitud").click();
  const s = page.getByTestId("formulario-solicitud");
  await s.getByLabel("Qué se va a comprar o pagar").fill("Renta de local ficticio");
  await s.getByLabel("Categoría").selectOption({ label: `${renta} · requiere periodo` });
  await expect(s.getByTestId("periodo")).toContainText("Periodo que cubre (obligatorio en esta categoría)");
  await s.getByLabel("Importe").fill("1200");
  await s.getByRole("button", { name: "Enviar solicitud" }).click();
  await expect(page.getByText("Esta subcuenta requiere el periodo que cubre: escribe la fecha inicial y la final.")).toBeVisible();
  const s2 = page.getByTestId("formulario-solicitud");
  await s2.getByLabel("Desde").fill("2027-01-01");
  await s2.getByLabel("Hasta").fill("2027-12-31");
  await s2.getByRole("button", { name: "Enviar solicitud" }).click();
  await expect(page.getByRole("status")).toContainText("Solicitud registrada");
  await expect(page.getByTestId("periodo-gasto")).toHaveText("1 ene 2027 al 31 dic 2027");
  await expect(page.getByTestId("ruta-partida")).toContainText(`${codigoRenta} · `);
  await expect(page.getByTestId("ruta-partida")).toContainText(renta);
});

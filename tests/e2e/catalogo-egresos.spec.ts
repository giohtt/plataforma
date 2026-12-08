import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "./bd";
import { cifrarContrasena } from "../../src/lib/contrasena";

/**
 * Catálogo de egresos (decisión 9, acordada el 7 dic 2026; solo datos ficticios): Dirección general crea un grupo, una
 * cuenta principal y una subcuenta, renombra y desactiva, siempre con vista previa y motivo; el historial lo registra.
 * Dirección de una sola sucursal no ve la pantalla.
 */
const CLAVE = "frase para probar el catalogo de egresos 2026";

async function cuenta(nombre: string, general: boolean, rol = "direccion") {
  const correo = `cat-${randomUUID().slice(0, 8)}@prueba.fitnessland.invalid`;
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, hash_contrasena) values (${nombre}, ${correo}, true, ${await cifrarContrasena(CLAVE)}) returning id`;
  await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) select ${u.id}, ${rol}, id, 'Prueba de navegador' from sucursal where codigo = 'TEN'`;
  if (general) await sql`insert into alcance_general (usuario_id, rol, motivo) values (${u.id}, 'direccion', 'Prueba de navegador')`;
  return correo;
}
async function entrar(page: Page, correo: string) {
  await page.goto("/iniciar-sesion");
  await page.getByLabel("Correo").fill(correo);
  await page.getByLabel("Contraseña").fill(CLAVE);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page).toHaveURL(/\/$/);
}
/** Llena un formulario del catálogo, revisa la vista previa y confirma. Devuelve el código que mostró la vista previa. */
async function cambiar(page: Page, accion: string, campos: { tipo?: string; destino?: string; nombre?: string }, motivo: string, revisar?: (previa: ReturnType<Page["getByTestId"]>) => Promise<void>) {
  const f = page.getByTestId(`formulario-${accion}`);
  if (campos.tipo) await f.getByLabel("Tipo de egreso").selectOption({ label: campos.tipo });
  if (campos.destino) await f.locator("select[name=destino]").selectOption({ label: campos.destino });
  if (campos.nombre) await f.locator("input[name=nombre]").fill(campos.nombre);
  await f.getByLabel("Motivo (obligatorio)").fill(motivo);
  await f.getByRole("button", { name: "Ver vista previa" }).click();
  const previa = page.getByTestId(`vista-previa-${accion}`);
  await expect(previa).toBeVisible();
  const codigo = (await previa.getByTestId("previa-codigo").locator("strong").textContent())!.trim();
  if (revisar) await revisar(previa);
  await previa.getByRole("button", { name: "Confirmar y guardar" }).click();
  await expect(page.getByTestId("aviso-catalogo")).toContainText(`Cambio guardado con tu motivo (${codigo})`);
  return codigo;
}

test("Dirección general crea, renombra y desactiva con vista previa y motivo; todo queda en el historial", async ({ page }) => {
  const id = randomUUID().slice(0, 6);
  await entrar(page, await cuenta("Dirección general catálogo", true));
  await page.getByTestId("ir-catalogo-egresos").click();
  await expect(page.getByRole("heading", { name: "Catálogo de egresos" })).toBeVisible();
  const arbol = page.getByTestId("catalogo-arbol");
  await expect(arbol.locator("tr[data-codigo='00.01.01']")).toContainText("Limpieza (de prueba)");
  await expect(arbol.locator("tr[data-codigo='00']")).toContainText("De prueba · no se modifica aquí");

  const nombreGrupo = `Operación e2e ${id}`;
  const g = await cambiar(page, "crear_grupo", { tipo: "Gastos operativos", nombre: nombreGrupo }, "Prueba ficticia de navegador",
    async (p) => { await expect(p).toContainText("no decide cómo se contabilizan"); });
  expect(g).toMatch(/^(1\d|[234]\d)$/);
  await expect(arbol.locator(`tr[data-codigo='${g}']`)).toContainText(nombreGrupo);

  const c = await cambiar(page, "crear_cuenta", { destino: `${g} · ${nombreGrupo}`, nombre: "Limpieza e higiene" }, "Prueba ficticia de navegador");
  expect(c).toBe(`${g}.01`);
  const s = await cambiar(page, "crear_subcuenta", { destino: `${c} · ${nombreGrupo} › Limpieza e higiene`, nombre: "Utensilios" }, "Prueba ficticia de navegador",
    async (p) => { await expect(p.getByTestId("previa-ruta")).toHaveText(`Ubicación: ${g} · ${nombreGrupo} › ${c} · Limpieza e higiene › ${c}.01 · Utensilios`); });
  expect(s).toBe(`${c}.01`);

  await cambiar(page, "renombrar", { destino: `${s} · Utensilios`, nombre: "Utensilios de limpieza" }, "Nombre más claro (ficticio)",
    async (p) => { await expect(p.getByTestId("previa-nombres")).toContainText("«Utensilios» → «Utensilios de limpieza». Lo ya registrado conserva el nombre"); });
  await expect(arbol.locator(`tr[data-codigo='${s}']`)).toContainText("Utensilios de limpieza");

  await cambiar(page, "desactivar", { destino: `${c} · Limpieza e higiene` }, "Ya no se usa (ficticio)",
    async (p) => { await expect(p.getByTestId("previa-efecto")).toContainText("Dejan de poder elegirse 1 subcuenta(s) activa(s). 0 gasto(s)"); });
  await expect(arbol.locator(`tr[data-codigo='${c}']`)).toContainText("Desactivada");
  await expect(arbol.locator(`tr[data-codigo='${s}']`)).toContainText("No se puede elegir: su cuenta o grupo está desactivado");

  await cambiar(page, "reactivar", { destino: `${c} · Limpieza e higiene` }, "Se vuelve a usar (ficticio)",
    async (p) => { await expect(p.getByTestId("previa-efecto")).toContainText(`Conserva su código ${c} y no cambia ningún registro anterior. Vuelven a poder elegirse 1 subcuenta(s).`); });
  await expect(arbol.locator(`tr[data-codigo='${c}']`)).toContainText("Activa");
  await expect(arbol.locator(`tr[data-codigo='${s}']`)).toHaveText(new RegExp(`${s.replace(/\./g, "\\.")}\\s*Utensilios de limpieza\\s*Activa`));
  await expect(page.getByTestId("sin-inactivos")).toBeVisible();

  const h = page.getByTestId("historial-catalogo");
  await expect(h).toContainText(`Creó grupo ${g} «${nombreGrupo}»`);
  await expect(h).toContainText(`Renombró subcuenta ${s}: «Utensilios» → «Utensilios de limpieza»`);
  await expect(h).toContainText(`Desactivó cuenta principal ${c}`);
  await expect(h).toContainText("Ya no se usa (ficticio)");
  await expect(h).toContainText(`Reactivó cuenta principal ${c}`);
});

test("sin motivo no hay vista previa; Dirección de una sola sucursal no ve el catálogo", async ({ page }) => {
  await entrar(page, await cuenta("Dirección general catálogo dos", true));
  await page.goto("/catalogo-egresos");
  const f = page.getByTestId("formulario-crear_grupo");
  await f.getByLabel("Tipo de egreso").selectOption({ label: "Mercancía para venta" });
  await f.locator("input[name=nombre]").fill(`Sin motivo ${randomUUID().slice(0, 6)}`);
  await f.getByRole("button", { name: "Ver vista previa" }).click();
  await expect(page.getByTestId("formulario-crear_grupo").getByText("Escribe el motivo (de 5 a 300 caracteres).")).toBeVisible();
  await expect(page.getByTestId("vista-previa-crear_grupo")).toHaveCount(0);

  await page.context().clearCookies();
  await entrar(page, await cuenta("Dirección Tenango catálogo", false));
  await expect(page.getByTestId("ir-catalogo-egresos")).toHaveCount(0);
  expect((await page.goto("/catalogo-egresos"))?.status()).toBe(404);
});

// Que tampoco pueda modificarlo (aunque envíe los datos sin la pantalla) lo comprueba catalogo-cambios.test.ts, en el
// servidor y en la base de datos.
test("el Encargado no ve el botón ni entra directamente al catálogo", async ({ page }) => {
  await entrar(page, await cuenta("Encargado Tenango catálogo", false, "encargado"));
  await expect(page.getByTestId("ir-catalogo-egresos")).toHaveCount(0);
  const respuesta = await page.goto("/catalogo-egresos");
  expect(respuesta?.status()).toBe(404);
  await expect(page.getByTestId("catalogo-arbol")).toHaveCount(0);
  await expect(page.getByTestId("formulario-crear_grupo")).toHaveCount(0);
});

test("dos cuentas de Dirección general crean un grupo al mismo tiempo: ninguna falla ni repite código; la segunda confirma la vista previa nueva", async ({ browser }) => {
  test.setTimeout(90_000);
  // Las copias de esta prueba (escritorio y celular) se turnan con un candado de la base, para que cada una vea solo su
  // propia carrera; dentro de la prueba, las dos cuentas confirman a la vez. Usa «Impuestos y contribuciones», que no
  // usa ninguna otra prueba.
  const candado = await sql.reserve();
  try {
    await candado`select pg_advisory_lock(hashtext('pruebas: grupos de impuestos'))`;
    const id = randomUUID().slice(0, 6);
    const paginas: Page[] = [];
    for (const n of ["uno", "dos"]) {
      const p = await (await browser.newContext()).newPage();
      await entrar(p, await cuenta(`Dirección general ${n} ${id}`, true));
      await p.goto("/catalogo-egresos");
      const f = p.getByTestId("formulario-crear_grupo");
      await f.getByLabel("Tipo de egreso").selectOption({ label: "Impuestos y contribuciones" });
      await f.locator("input[name=nombre]").fill(`Contribuciones ${n} ${id}`);
      await f.getByLabel("Motivo (obligatorio)").fill("Prueba ficticia de navegador: dos a la vez");
      await f.getByRole("button", { name: "Ver vista previa" }).click();
      await expect(p.getByTestId("vista-previa-crear_grupo")).toBeVisible();
      paginas.push(p);
    }
    const codigos = await Promise.all(paginas.map(async (p) => (await p.getByTestId("vista-previa-crear_grupo").getByTestId("previa-codigo").locator("strong").textContent())!.trim()));
    expect(codigos[0]).toBe(codigos[1]);
    // Confirman a la vez.
    await Promise.all(paginas.map((p) => p.getByTestId("vista-previa-crear_grupo").getByRole("button", { name: "Confirmar y guardar" }).click()));
    const resultado = async (p: Page) => {
      const guardado = p.getByTestId("aviso-catalogo");
      const cambio = p.getByText("Algo cambió desde la vista previa");
      await expect(guardado.or(cambio)).toBeVisible();
      return (await guardado.isVisible()) ? "guardado" : "cambio";
    };
    const r = await Promise.all(paginas.map(resultado));
    expect([...r].sort()).toEqual(["cambio", "guardado"]);
    const segunda = paginas[r.indexOf("cambio")];
    const nueva = segunda.getByTestId("vista-previa-crear_grupo");
    const siguiente = String(Number(codigos[0]) + 1);
    await expect(nueva.getByTestId("previa-codigo").locator("strong")).toHaveText(siguiente);
    await nueva.getByRole("button", { name: "Confirmar y guardar" }).click();
    await expect(segunda.getByTestId("aviso-catalogo")).toContainText(`Cambio guardado con tu motivo (${siguiente})`);
    const grupos = await sql<{ codigo: string }[]>`select codigo from catalogo_grupo where nombre like ${`Contribuciones % ${id}`} order by codigo`;
    expect(grupos.map((g) => g.codigo)).toEqual([codigos[0], siguiente]);
    for (const p of paginas) await p.context().close();
  } finally {
    await candado`select pg_advisory_unlock(hashtext('pruebas: grupos de impuestos'))`;
    candado.release();
  }
});

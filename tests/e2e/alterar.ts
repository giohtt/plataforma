import type { Page } from "@playwright/test";

/**
 * Simula a alguien que altera campos ocultos de un formulario (por ejemplo, el identificador de otra sucursal) para
 * comprobar que el servidor lo rechaza.
 *
 * Los valores se aplican ya y otra vez justo al enviar (en la fase de captura del evento «submit», antes de que el
 * navegador o React lean los datos del formulario). Sin esto, React puede volver a poner el valor original al terminar
 * de cargar la página (hidratación) o al volver a pintar el formulario, y la prueba enviaría sin querer los datos
 * propios: el 7 dic 2026 así se desactivó Tenango en la base de pruebas compartida. Se aplica solo al siguiente envío.
 */
export async function alterarAlEnviar(page: Page, valores: Record<string, string>) {
  await page.evaluate((v) => {
    const aplicar = (raiz: ParentNode) => {
      for (const [nombre, valor] of Object.entries(v)) {
        for (const campo of raiz.querySelectorAll<HTMLInputElement>(`input[name="${nombre}"]`)) campo.value = valor;
      }
    };
    for (const f of document.querySelectorAll("form")) aplicar(f);
    document.addEventListener("submit", (e) => aplicar(e.target as HTMLFormElement), { capture: true, once: true });
  }, valores);
}

/**
 * Dos sucursales ficticias solo para una prueba: la propia (donde la cuenta tiene su perfil) y la ajena (a la que se
 * intenta llegar). Si algo saliera mal, solo se afectan estas dos: nunca Tenango ni lo que usan otras pruebas.
 */
export async function sucursalesExclusivas(sql: import("postgres").Sql, etiqueta: string) {
  const codigo = () => `X${Array.from({ length: 4 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789"[Math.floor(Math.random() * 34)]).join("")}`;
  const crear = async (rol: string) => {
    const c = codigo();
    const [s] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${`${etiqueta} ${rol} ${c}`}, ${c}) returning id`;
    return { id: s.id, codigo: c };
  };
  return { propia: await crear("propia"), ajena: await crear("ajena") };
}

/** Guarda el cuerpo de cada envío (POST) de la página, para comprobar qué datos salieron realmente del navegador. */
export function capturarEnvios(page: Page) {
  const cuerpos: string[] = [];
  page.on("request", (r) => { if (r.method() === "POST") cuerpos.push(r.postData() ?? ""); });
  return { ultimo: () => cuerpos.at(-1) ?? "" };
}

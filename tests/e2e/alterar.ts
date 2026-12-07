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

import { describe, expect, it } from "vitest";
import { textoSinIdentificadores } from "../integracion/texto";

/**
 * Garantía del ayudante de las comprobaciones de conteo a ciegas (7 dic 2026): quita solo identificadores internos
 * (UUID) y fechas técnicas (ISO); un monto real se sigue detectando aunque tenga las mismas cifras que esos valores.
 */
const ID = "3100bb52-758a-4e16-8f81-2cb9ba979b6a";
const FECHA = "2026-12-08T23:00:31.400Z";

describe("textoSinIdentificadores", () => {
  it("quita los identificadores y las fechas técnicas, aunque contengan las cifras buscadas", () => {
    expect(textoSinIdentificadores({ id: ID, en: FECHA })).not.toMatch(/3100|2300|3140/);
    expect(textoSinIdentificadores({ id: ID.toUpperCase(), en: "2026-12-08T23:00:31Z" })).not.toMatch(/3100|2300/);
  });

  it("sigue detectando un monto real con las mismas cifras, junto a un identificador o una fecha", () => {
    expect(textoSinIdentificadores({ id: ID, cerrado: "3100.00" })).toMatch(/3100/);
    expect(textoSinIdentificadores({ en: FECHA, entregado: 2300 })).toMatch(/2300/);
    expect(textoSinIdentificadores({ id: ID, en: FECHA, montos: ["3400.00"] })).toMatch(/3400/);
    // Un monto pegado a un identificador, en el mismo texto, también se detecta.
    expect(textoSinIdentificadores({ nota: `${ID} 3100.00` })).toMatch(/3100/);
    // Un monto con forma de año no se confunde con una fecha técnica.
    expect(textoSinIdentificadores({ en: FECHA, importe: "2026.00" })).toMatch(/2026\.00/);
  });

  it("no quita nada más: claves, textos y cifras que no son UUID completos ni fechas ISO se conservan", () => {
    const valor = { clave: "TEN-G3100", nombre: "Sucursal 3400", parcial: "3100bb52", fecha: "2026-12-08", hora: "23:00", folio: "A-2300" };
    expect(JSON.parse(textoSinIdentificadores(valor))).toEqual(valor);
  });
});

import type postgres from "postgres";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cambiarCatalogo } from "@/lib/catalogo-egresos";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";

/**
 * Capacidad de los códigos del catálogo (20 dic 2026): el catálogo aprobado (docs/catalogo-egresos.md, sección 2) cabe,
 * con la misma forma (grupos por tipo, cuentas por grupo, subcuentas por cuenta) y nombres ficticios: el catálogo real
 * no se carga. Los códigos no se reutilizan, aunque el elemento se desactive; al agotarse un bloque, la plataforma lo
 * dice (sin_codigos) sin fallar.
 */
const PRUEBAS = { entorno: "pruebas" as const };
const MOTIVO = "Prueba ficticia de capacidad del catálogo";
// [tipo, subcuentas por cuenta] de cada grupo aprobado, en orden.
const APROBADO: [string, number[]][] = [
  ["operativo", [3, 3]], ["operativo", [3]], ["operativo", [4, 3]], ["operativo", [1]], ["operativo", [5]], ["operativo", [6, 6, 3]],
  ["operativo", [5]], ["operativo", [3]], ["operativo", [5]], ["operativo", [3]], ["operativo", [4, 3, 1]], ["operativo", [4]],
  ["equipo_obras", [4, 3, 4, 4]], ["mercancia", [4]], ["impuestos", [4]], ["deposito", [2]], ["por_clasificar", [1]],
];

describe.skipIf(!URL_ADMIN)("capacidad de los códigos del catálogo", () => {
  let sql: postgres.Sql;
  let cerrar: () => Promise<void>;
  let dg = "";
  const hacer = async (p: { accion: string; destino?: string; nombre?: string; tipo?: string }) => {
    const base = { destino: "", nombre: "", tipo: "", motivo: MOTIVO, ...p };
    const v = await cambiarCatalogo(sql, dg, { ...base, codigoEsperado: "", confirmar: false }, PRUEBAS);
    if (!v.ok) return v;
    return cambiarCatalogo(sql, dg, { ...base, codigoEsperado: v.previa.codigo, nombreEsperado: v.previa.nombreNuevo ?? "", confirmar: true }, PRUEBAS);
  };
  const codigo = async (p: Parameters<typeof hacer>[0]) => {
    const r = await hacer(p);
    if (!r.ok) throw new Error(`${p.accion} ${p.nombre}: ${r.error}`);
    return r.previa.codigo;
  };
  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 2 }));
    await cargarDatosPrueba(sql, PRUEBAS);
    [{ id: dg }] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values ('Dirección general capacidad', ${`cap-${randomUUID().slice(0, 8)}@prueba.fitnessland.invalid`}, true) returning id`;
    await sql`insert into alcance_general (usuario_id, rol, motivo) values (${dg}, 'direccion', 'Prueba')`;
  });
  afterAll(async () => cerrar?.());

  it("el catálogo aprobado cabe con los códigos acordados y deja espacio en cada tipo", async () => {
    const grupos: string[] = [];
    let n = 0;
    for (const [tipo, cuentas] of APROBADO) {
      const g = await codigo({ accion: "crear_grupo", tipo, nombre: `Grupo ficticio ${++n}` });
      grupos.push(g);
      for (const [i, subs] of cuentas.entries()) {
        const c = await codigo({ accion: "crear_cuenta", destino: g, nombre: `Cuenta ficticia ${n}.${i + 1}` });
        expect(c).toBe(`${g}.${String(i + 1).padStart(2, "0")}`);
        for (let k = 1; k <= subs; k++) expect(await codigo({ accion: "crear_subcuenta", destino: c, nombre: `Subcuenta ficticia ${k}` })).toBe(`${c}.${String(k).padStart(2, "0")}`);
      }
    }
    // Los mismos códigos que el catálogo aprobado.
    expect(grupos).toEqual(["10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "50", "60", "70", "80", "99"]);
    const [x] = await sql<{ cuentas: number; subcuentas: number }[]>`
      select (select count(*)::int from catalogo_cuenta c join catalogo_grupo g on g.id = c.grupo_id where not g.de_prueba) as cuentas,
             (select count(*)::int from categoria_gasto where not de_prueba) as subcuentas`;
    expect(x).toEqual({ cuentas: 26, subcuentas: 91 });
  });

  it("los códigos no se reutilizan; al agotarse un bloque la plataforma lo dice, sin fallar", async () => {
    // Desactivar no libera el código: el siguiente grupo de equipo y obras recibe el 51.
    expect(await hacer({ accion: "desactivar", destino: "50" })).toMatchObject({ ok: true });
    expect(await codigo({ accion: "crear_grupo", tipo: "equipo_obras", nombre: "Grupo ficticio extra 1" })).toBe("51");
    // Por clasificar tiene un solo código (99), ya usado.
    expect(await hacer({ accion: "crear_grupo", tipo: "por_clasificar", nombre: "Otro por clasificar" })).toEqual({ ok: false, error: "sin_codigos" });
    // Equipo y obras: 10 códigos (50 a 59). Ya van 2; caben 8 más y después ninguno.
    for (let i = 2; i <= 9; i++) expect(await codigo({ accion: "crear_grupo", tipo: "equipo_obras", nombre: `Grupo ficticio extra ${i}` })).toBe(`5${i}`);
    expect(await hacer({ accion: "crear_grupo", tipo: "equipo_obras", nombre: "Grupo ficticio extra 10" })).toEqual({ ok: false, error: "sin_codigos" });
    // Los demás tipos no se afectan.
    expect(await codigo({ accion: "crear_grupo", tipo: "operativo", nombre: "Grupo operativo ficticio extra" })).toBe("22");
  });
});

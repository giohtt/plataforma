import { randomUUID } from "node:crypto";
import { sql } from "./bd";
import { cambiarCatalogo } from "../../src/lib/catalogo-egresos";

const PRUEBAS = { entorno: "pruebas" as const };

/**
 * Cuenta ficticia del catálogo para una prueba de egresos restringidos, creada por Dirección general con vista previa y
 * confirmación. La marca se pone aparte (marcarRestringida).
 *
 * Los códigos de grupo se asignan por tipo (el siguiente libre): si dos pruebas crean un grupo del mismo tipo a la vez,
 * la confirmación de una puede encontrar otro código («codigo_cambio», como en la pantalla). Para no interferir con la
 * prueba del catálogo (gastos operativos), estas usan otro tipo (equipo y obras) y se turnan con un candado de la base,
 * sin reintentos.
 */
export async function cuentaRestringidaDePrueba(dg: string, motivo: string) {
  const paso = async (accion: string, destino: string, nombre: string, tipo = "") => {
    const base = { accion, destino, nombre, tipo, motivo };
    const v = await cambiarCatalogo(sql, dg, { ...base, codigoEsperado: "", confirmar: false }, PRUEBAS);
    if (!v.ok) throw new Error(v.error);
    const r = await cambiarCatalogo(sql, dg, { ...base, codigoEsperado: v.previa.codigo, nombreEsperado: v.previa.nombreNuevo ?? "", confirmar: true }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    return r.previa.codigo;
  };
  // Un solo grupo compartido para todas estas pruebas (el bloque de equipo y obras tiene solo 10 códigos de grupo) y una
  // cuenta propia por prueba. Crear el grupo y la cuenta se turna con un candado de la base; las subcuentas van en la
  // cuenta propia, sin carrera.
  const candado = await sql.reserve();
  let c: string;
  try {
    await candado`select pg_advisory_lock(hashtext('pruebas: grupos de equipo y obras'))`;
    const [g0] = await sql<{ codigo: string }[]>`select codigo from catalogo_grupo where nombre = 'Remuneraciones ficticias de navegador'`;
    const g = g0?.codigo ?? await paso("crear_grupo", "", "Remuneraciones ficticias de navegador", "equipo_obras");
    c = await paso("crear_cuenta", g, `Sueldos ficticios ${randomUUID().slice(0, 6)}`);
  } finally {
    await candado`select pg_advisory_unlock(hashtext('pruebas: grupos de equipo y obras'))`;
    candado.release();
  }
  const s = await paso("crear_subcuenta", c, "Nómina ficticia");
  const [{ cuenta }] = await sql<{ cuenta: string }[]>`select id as cuenta from catalogo_cuenta where codigo = ${c}`;
  const [{ categoria }] = await sql<{ categoria: string }[]>`select clave as categoria from categoria_gasto where codigo = ${s}`;
  return { cuenta, categoria };
}

/** Marca directa solo para preparar pruebas (sin la vista previa del catálogo, que tiene su propia prueba), en la cuenta de la prueba. */
export async function marcarRestringida(cuenta: string) {
  await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update catalogo_cuenta set restringida = true where id = ${cuenta}`;
  });
}

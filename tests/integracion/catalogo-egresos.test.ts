import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pantallaGastos, solicitarGasto } from "@/lib/gastos";
import { aplicarMigraciones, DIRECTORIO_MIGRACIONES } from "../../scripts/migrar.mjs";
import { cargarDatosPrueba, CATEGORIAS_PRUEBA } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";

/**
 * Catálogo operativo de egresos, estructura (decisión 9, acordada el 7 dic 2026; solo datos ficticios): grupo → cuenta
 * principal → subcuenta, códigos que no cambian ni se reutilizan, tipo de egreso por bloque, subcuentas que no se mueven,
 * desactivar impide nuevas selecciones sin tocar lo registrado, y las cinco categorías de prueba en el grupo 00.
 */
let sql: postgres.Sql;
let cerrar: () => Promise<void>;
const PRUEBAS = { entorno: "pruebas" as const };
const D = "@prueba.fitnessland.invalid";
let rec: string;

/** Espera que la sentencia falle con un mensaje que contenga el texto, sin dejar cambios. */
async function rechaza(texto: string, f: (tx: postgres.TransactionSql) => Promise<unknown>) {
  await expect(sql.begin(f)).rejects.toThrow(texto);
}
/** Ejecuta algo dentro de una transacción que siempre se deshace (para no dejar grupos ficticios). */
async function yDeshacer(f: (tx: postgres.TransactionSql) => Promise<void>) {
  await sql.begin(async (tx) => { await f(tx); throw new Error("deshacer"); }).catch((e) => {
    if ((e as Error).message !== "deshacer") throw e;
  });
}
/** Altas respaldadas por Dirección general en el historial del catálogo (0067), como las hace la pantalla. */
let general: string;
async function respaldo(tx: postgres.TransactionSql, nivel: string, objeto: string, codigo: string, nombre: string) {
  await tx`insert into catalogo_cambio (nivel, objeto, accion, codigo, nombre_nuevo, motivo, por)
           values (${nivel}, ${objeto}, 'crear', ${codigo}, ${nombre}, 'Prueba ficticia del catálogo', ${general})`;
}
async function grupo(tx: postgres.TransactionSql, codigo: string, nombre: string, tipo: string) {
  const id = randomUUID();
  await respaldo(tx, "grupo", id, codigo, nombre);
  await tx`insert into catalogo_grupo (id, codigo, nombre, tipo, de_prueba) values (${id}, ${codigo}, ${nombre}, ${tipo}::tipo_egreso, false)`;
  return id;
}
async function cuenta(tx: postgres.TransactionSql, grupoId: string, codigo: string, nombre: string) {
  const id = randomUUID();
  await respaldo(tx, "cuenta", id, codigo, nombre);
  await tx`insert into catalogo_cuenta (id, grupo_id, codigo, nombre) values (${id}, ${grupoId}, ${codigo}, ${nombre})`;
  return id;
}
async function subcuenta(tx: postgres.TransactionSql, cuentaId: string, clave: string, codigo: string, nombre: string, dePrueba = false) {
  await respaldo(tx, "subcuenta", clave, codigo, nombre);
  await tx`insert into categoria_gasto (clave, nombre, de_prueba, cuenta_id, codigo) values (${clave}, ${nombre}, ${dePrueba}, ${cuentaId}, ${codigo})`;
}
const campos = (categoria: string) => ({ concepto: "Compra ficticia de catálogo", categoria, importe: "100", proveedor: "PRUEBA · Catálogo", nota: "" });

describe.skipIf(!URL_ADMIN)("catálogo operativo de egresos: estructura", () => {
  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 2 }));
    await cargarDatosPrueba(sql, PRUEBAS);
    [{ id: general }] = await sql<{ id: string }[]>`select id from usuario where correo = ${`direccion.general${D}`}`;
    const [u] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values ('Recepción catálogo', ${`cat-${randomUUID().slice(0, 8)}${D}`}, true) returning id`;
    rec = u.id;
    await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) select ${rec}, 'recepcion', id, 'Prueba' from sucursal where codigo = 'TEN'`;
  });
  afterAll(async () => cerrar?.());

  it("las cinco categorías de prueba quedan en el grupo 00, con su nombre, su clave y un código", async () => {
    const filas = await sql<{ clave: string; nombre: string; codigo: string; cuenta: string; grupo: string; tipo: string; de_prueba: boolean }[]>`
      select c.clave, c.nombre, c.codigo, cu.codigo as cuenta, g.codigo as grupo, g.tipo::text as tipo, g.de_prueba
      from categoria_gasto c join catalogo_cuenta cu on cu.id = c.cuenta_id join catalogo_grupo g on g.id = cu.grupo_id
      order by c.codigo`;
    expect(filas).toEqual(CATEGORIAS_PRUEBA.map((c) => ({
      clave: c.clave, nombre: c.nombre, codigo: c.codigo, cuenta: "00.01", grupo: "00", tipo: "prueba", de_prueba: true,
    })));
    expect(filas.every((f) => f.nombre.endsWith("(de prueba)"))).toBe(true);
    // Siguen pudiéndose usar.
    const p = (await pantallaGastos(sql, rec, "TEN"))!;
    expect(p.categorias.map((c) => c.clave)).toEqual(CATEGORIAS_PRUEBA.map((c) => c.clave));
  });

  it("el tipo de egreso sigue al bloque de códigos y no se puede cambiar", async () => {
    await yDeshacer(async (tx) => {
      for (const [codigo, tipo] of [["10", "operativo"], ["49", "operativo"], ["50", "equipo_obras"], ["60", "mercancia"],
                                    ["70", "impuestos"], ["80", "deposito"], ["99", "por_clasificar"]]) {
        await grupo(tx, codigo, "Grupo ficticio " + codigo, tipo);
      }
    });
    await rechaza("grupo_tipo_por_bloque", (tx) => grupo(tx, "10", "Ficticio", "mercancia"));
    await rechaza("grupo_tipo_por_bloque", (tx) => grupo(tx, "95", "Ficticio", "por_clasificar"));
    await rechaza("grupo_de_prueba", (tx) => tx`insert into catalogo_grupo (codigo, nombre, tipo, de_prueba) values ('11', 'Ficticio', 'operativo', true)`);
    // Sin su renglón de Dirección general en el historial, no se crea nada real.
    await rechaza("requiere a Dirección general", (tx) => tx`insert into catalogo_grupo (codigo, nombre, tipo, de_prueba) values ('12', 'Ficticio', 'operativo', false)`);
    await rechaza("solo cambian", (tx) => tx`update catalogo_grupo set tipo = 'operativo' where codigo = '00'`);
  });

  it("los códigos siguen la jerarquía, no cambian, no se borran y no se reutilizan", async () => {
    await yDeshacer(async (tx) => {
      const g = { id: await grupo(tx, "10", "Operación ficticia", "operativo") };
      const cu = { id: await cuenta(tx, g.id, "10.01", "Limpieza ficticia") };
      await subcuenta(tx, cu.id, "ficticia_limpieza", "10.01.01", "Productos ficticios");
      // Cuenta y subcuenta deben empezar con el código de su nivel superior.
      await expect(tx.savepoint((s) => cuenta(s, g.id, "11.01", "Otra"))).rejects.toThrow("debe empezar con el de su grupo");
      await expect(tx.savepoint((s) => subcuenta(s, cu.id, "ficticia_b", "10.02.01", "Otra"))).rejects.toThrow("debe empezar con el de su cuenta");
      // Una subcuenta real no va en el grupo de pruebas ni una de prueba fuera de él.
      await expect(tx.savepoint((s) => subcuenta(s, cu.id, "ficticia_c", "10.01.02", "Otra", true))).rejects.toThrow("Las categorías de prueba solo van");
      // Un código desactivado no se reutiliza.
      await tx`insert into catalogo_cambio (nivel, objeto, accion, codigo, motivo, por) values ('subcuenta', 'ficticia_limpieza', 'desactivar', '10.01.01', 'Prueba ficticia', ${general})`;
      await tx`update categoria_gasto set activa = false where codigo = '10.01.01'`;
      await expect(tx.savepoint((s) => subcuenta(s, cu.id, "ficticia_d", "10.01.01", "Nueva"))).rejects.toThrow("categoria_gasto_codigo_key");
      // Toda subcuenta necesita cuenta y código.
      await expect(tx.savepoint((s) => s`insert into categoria_gasto (clave, nombre, de_prueba) values ('ficticia_e', 'Sin cuenta', false)`)).rejects.toThrow();
      // No se mueven: ni la subcuenta de cuenta ni la cuenta de grupo.
      const g2 = { id: await grupo(tx, "11", "Administración ficticia", "operativo") };
      const cu2 = { id: await cuenta(tx, g2.id, "11.01", "Papelería ficticia") };
      await expect(tx.savepoint((s) => s`update categoria_gasto set cuenta_id = ${cu2.id} where clave = 'ficticia_limpieza'`)).rejects.toThrow("no se mueve de cuenta");
      await expect(tx.savepoint((s) => s`update catalogo_cuenta set grupo_id = ${g2.id} where id = ${cu.id}`)).rejects.toThrow("no se mueve de grupo");
    });
    for (const [tabla, donde] of [["catalogo_grupo", "codigo = '00'"], ["catalogo_cuenta", "codigo = '00.01'"], ["categoria_gasto", "clave = 'prueba_agua'"]]) {
      await rechaza("no se borra", (tx) => tx.unsafe(`delete from ${tabla} where ${donde}`));
      await rechaza("solo cambian", (tx) => tx.unsafe(`update ${tabla} set codigo = codigo || '9' where ${donde}`));
      await rechaza("no se renombran", (tx) => tx.unsafe(`update ${tabla} set nombre = nombre || ' renombrada' where ${donde}`));
      await rechaza("no se permite truncate", (tx) => tx.unsafe(`truncate ${tabla} cascade`));
    }
    await rechaza("solo cambian", (tx) => tx`update categoria_gasto set de_prueba = false where clave = 'prueba_agua'`);
  });

  it("las categorías de prueba siguen disponibles: no se desactivan ni se renombran (desactivar lo real: catalogo-cambios)", async () => {
    await rechaza("no se desactivan", (tx) => tx`update catalogo_cuenta set activa = false where codigo = '00.01'`);
    await rechaza("no se desactivan", (tx) => tx`update catalogo_grupo set activo = false where codigo = '00'`);
    await rechaza("no se desactivan", (tx) => tx`update categoria_gasto set activa = false where clave = 'prueba_limpieza'`);
    await rechaza("no se renombran", (tx) => tx`update categoria_gasto set nombre = 'Limpieza real' where clave = 'prueba_limpieza'`);
    const r = await solicitarGasto(sql, rec, "TEN", { ...campos("prueba_limpieza"), pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
    expect(r.ok).toBe(true);
  });
});

describe.skipIf(!URL_ADMIN)("catálogo operativo de egresos: migración sobre categorías existentes", () => {
  let base: postgres.Sql;
  let admin: postgres.Sql;
  let nombre: string;
  let dir: string;
  beforeAll(async () => {
    nombre = `prueba_cat_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    admin = postgres(URL_ADMIN!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`create database ${nombre}`);
    const url = new URL(URL_ADMIN!);
    url.pathname = `/${nombre}`;
    base = postgres(url.toString(), { max: 1, prepare: false, onnotice: () => {} });
    dir = await mkdtemp(path.join(tmpdir(), "migraciones-"));
  });
  afterAll(async () => {
    await base?.end({ timeout: 5 });
    await admin?.unsafe(`drop database if exists ${nombre} with (force)`);
    await admin?.end({ timeout: 5 });
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("las categorías de prueba registradas antes pasan al grupo 00 sin cambiar sus registros", async () => {
    for (const f of (await readdir(DIRECTORIO_MIGRACIONES)).filter((f) => f < "0066")) {
      await copyFile(path.join(DIRECTORIO_MIGRACIONES, f), path.join(dir, f));
    }
    await aplicarMigraciones(base, { directorio: dir });
    // Como estaban antes de esta migración: orden distinto al alfabético, para comprobar que se respeta el orden.
    for (const c of CATEGORIAS_PRUEBA) {
      await base`insert into categoria_gasto (clave, nombre, de_prueba, orden) values (${c.clave}, ${c.nombre}, true, ${c.orden})`;
    }
    await aplicarMigraciones(base);
    const filas = await base<{ clave: string; nombre: string; codigo: string; cuenta: string; activa: boolean }[]>`
      select c.clave, c.nombre, c.codigo, cu.codigo as cuenta, c.activa from categoria_gasto c join catalogo_cuenta cu on cu.id = c.cuenta_id order by c.codigo`;
    expect(filas).toEqual(CATEGORIAS_PRUEBA.map((c) => ({ clave: c.clave, nombre: c.nombre, codigo: c.codigo, cuenta: "00.01", activa: true })));
  });

  it("si hubiera una categoría que no es de prueba, la migración se detiene en lugar de clasificarla por suposición", async () => {
    const otra = `${nombre}_b`;
    await admin.unsafe(`create database ${otra}`);
    const url = new URL(URL_ADMIN!);
    url.pathname = `/${otra}`;
    const b = postgres(url.toString(), { max: 1, prepare: false, onnotice: () => {} });
    try {
      await aplicarMigraciones(b, { directorio: dir });
      await b`insert into categoria_gasto (clave, nombre, de_prueba) values ('real_ficticia', 'Real ficticia', false)`;
      await expect(aplicarMigraciones(b)).rejects.toThrow("no son de prueba");
    } finally {
      await b.end({ timeout: 5 });
      await admin.unsafe(`drop database if exists ${otra} with (force)`);
    }
  });
});

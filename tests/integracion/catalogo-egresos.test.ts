import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { corregirGasto, pantallaGastos, solicitarGasto } from "@/lib/gastos";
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
const campos = (categoria: string) => ({ concepto: "Compra ficticia de catálogo", categoria, importe: "100", proveedor: "PRUEBA · Catálogo", nota: "" });

describe.skipIf(!URL_ADMIN)("catálogo operativo de egresos: estructura", () => {
  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 2 }));
    await cargarDatosPrueba(sql, PRUEBAS);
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
        await tx`insert into catalogo_grupo (codigo, nombre, tipo, de_prueba) values (${codigo}, ${"Grupo ficticio " + codigo}, ${tipo}::tipo_egreso, false)`;
      }
    });
    await rechaza("grupo_tipo_por_bloque", (tx) => tx`insert into catalogo_grupo (codigo, nombre, tipo, de_prueba) values ('10', 'Ficticio', 'mercancia', false)`);
    await rechaza("grupo_tipo_por_bloque", (tx) => tx`insert into catalogo_grupo (codigo, nombre, tipo, de_prueba) values ('95', 'Ficticio', 'por_clasificar', false)`);
    await rechaza("grupo_de_prueba", (tx) => tx`insert into catalogo_grupo (codigo, nombre, tipo, de_prueba) values ('11', 'Ficticio', 'operativo', true)`);
    await rechaza("solo cambia si está activo", (tx) => tx`update catalogo_grupo set tipo = 'operativo' where codigo = '00'`);
  });

  it("los códigos siguen la jerarquía, no cambian, no se borran y no se reutilizan", async () => {
    await yDeshacer(async (tx) => {
      const [g] = await tx<{ id: string }[]>`insert into catalogo_grupo (codigo, nombre, tipo, de_prueba) values ('10', 'Operación ficticia', 'operativo', false) returning id`;
      const [cu] = await tx<{ id: string }[]>`insert into catalogo_cuenta (grupo_id, codigo, nombre) values (${g.id}, '10.01', 'Limpieza ficticia') returning id`;
      await tx`insert into categoria_gasto (clave, nombre, de_prueba, cuenta_id, codigo) values ('ficticia_limpieza', 'Productos ficticios', false, ${cu.id}, '10.01.01')`;
      // Cuenta y subcuenta deben empezar con el código de su nivel superior.
      await expect(tx.savepoint((s) => s`insert into catalogo_cuenta (grupo_id, codigo, nombre) values (${g.id}, '11.01', 'Otra')`)).rejects.toThrow("debe empezar con el de su grupo");
      await expect(tx.savepoint((s) => s`insert into categoria_gasto (clave, nombre, de_prueba, cuenta_id, codigo) values ('ficticia_b', 'Otra', false, ${cu.id}, '10.02.01')`)).rejects.toThrow("debe empezar con el de su cuenta");
      // Una subcuenta real no va en el grupo de pruebas ni una de prueba fuera de él.
      await expect(tx.savepoint((s) => s`insert into categoria_gasto (clave, nombre, de_prueba, cuenta_id, codigo) values ('ficticia_c', 'Otra', true, ${cu.id}, '10.01.02')`)).rejects.toThrow("Las categorías de prueba solo van");
      // Un código desactivado no se reutiliza.
      await tx`update categoria_gasto set activa = false where codigo = '10.01.01'`;
      await expect(tx.savepoint((s) => s`insert into categoria_gasto (clave, nombre, de_prueba, cuenta_id, codigo) values ('ficticia_d', 'Nueva', false, ${cu.id}, '10.01.01')`)).rejects.toThrow("categoria_gasto_codigo_key");
      // Toda subcuenta necesita cuenta y código.
      await expect(tx.savepoint((s) => s`insert into categoria_gasto (clave, nombre, de_prueba) values ('ficticia_e', 'Sin cuenta', false)`)).rejects.toThrow();
      // No se mueven: ni la subcuenta de cuenta ni la cuenta de grupo.
      const [g2] = await tx<{ id: string }[]>`insert into catalogo_grupo (codigo, nombre, tipo, de_prueba) values ('11', 'Administración ficticia', 'operativo', false) returning id`;
      const [cu2] = await tx<{ id: string }[]>`insert into catalogo_cuenta (grupo_id, codigo, nombre) values (${g2.id}, '11.01', 'Papelería ficticia') returning id`;
      await expect(tx.savepoint((s) => s`update categoria_gasto set cuenta_id = ${cu2.id} where clave = 'ficticia_limpieza'`)).rejects.toThrow("no se mueve de cuenta");
      await expect(tx.savepoint((s) => s`update catalogo_cuenta set grupo_id = ${g2.id} where id = ${cu.id}`)).rejects.toThrow("no se mueve de grupo");
    });
    for (const [tabla, donde] of [["catalogo_grupo", "codigo = '00'"], ["catalogo_cuenta", "codigo = '00.01'"], ["categoria_gasto", "clave = 'prueba_agua'"]]) {
      await rechaza("no se borra", (tx) => tx.unsafe(`delete from ${tabla} where ${donde}`));
      await rechaza("solo cambia si", (tx) => tx.unsafe(`update ${tabla} set codigo = codigo || '9' where ${donde}`));
      await rechaza("solo cambia si", (tx) => tx.unsafe(`update ${tabla} set nombre = nombre || ' renombrada' where ${donde}`));
      await rechaza("no se permite truncate", (tx) => tx.unsafe(`truncate ${tabla} cascade`));
    }
    await rechaza("solo cambia si", (tx) => tx`update categoria_gasto set de_prueba = false where clave = 'prueba_agua'`);
  });

  it("desactivar la cuenta o el grupo impide elegir sus subcuentas; lo ya registrado se conserva y corregir pide una activa", async () => {
    const r = await solicitarGasto(sql, rec, "TEN", { ...campos("prueba_limpieza"), pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    for (const [tabla, columna, codigo] of [["catalogo_cuenta", "activa", "00.01"], ["catalogo_grupo", "activo", "00"]]) {
      await sql.unsafe(`update ${tabla} set ${columna} = false where codigo = '${codigo}'`);
      try {
        expect((await pantallaGastos(sql, rec, "TEN"))!.categorias).toEqual([]);
        const nueva = await solicitarGasto(sql, rec, "TEN", { ...campos("prueba_agua"), pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
        expect(nueva).toEqual({ ok: false, error: "categoria" });
        // La base lo impide aunque se salte la pantalla.
        await rechaza("La subcuenta no está disponible", (tx) => tx`
          insert into gasto_version (gasto_id, version, concepto, categoria, importe, registrada_por, motivo)
          select g.id, 2, 'Corrección directa', 'prueba_agua', 100, ${rec}, 'Prueba ficticia'
          from gasto g where g.clave = ${r.clave}`);
        const correccion = await corregirGasto(sql, rec, "TEN", { ...campos("prueba_limpieza"), concepto: "Corregida", clave: r.clave, version: 1, motivo: "Prueba ficticia" }, PRUEBAS);
        expect(correccion).toEqual({ ok: false, error: "categoria" });
        // La solicitud pendiente conserva su subcuenta, sin versiones nuevas.
        expect(await sql`select version, categoria from gasto_version v join gasto g on g.id = v.gasto_id where g.clave = ${r.clave}`)
          .toEqual([{ version: 1, categoria: "prueba_limpieza" }]);
      } finally {
        await sql.unsafe(`update ${tabla} set ${columna} = true where codigo = '${codigo}'`);
      }
    }
    const ok = await corregirGasto(sql, rec, "TEN", { ...campos("prueba_agua"), concepto: "Corregida", clave: r.clave, version: 1, motivo: "Prueba ficticia" }, PRUEBAS);
    expect(ok).toEqual({ ok: true });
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

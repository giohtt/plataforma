import type postgres from "postgres";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resumenPermisos } from "@/lib/usuarios";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";

/**
 * Rendimiento del resumen de permisos (opción B del PR #100, aprobada el 7 dic 2026; solo datos ficticios):
 * permisos_por_sucursal debe dar exactamente los mismos pares que tiene_permiso, la regla que no cambia. Se comparan
 * combinación por combinación (cada cuenta × cada permiso de sucursal × cada sucursal) en escenarios armados a propósito.
 */
let sql: postgres.Sql;
let cerrar: () => Promise<void>;
const D = "@prueba.fitnessland.invalid";
let general: string;
const s: Record<string, string> = {};

async function cuenta(nombre: string, activo = true) {
  const [u] = await sql<{ id: string }[]>`
    insert into usuario (nombre, correo, es_prueba, activo) values (${nombre}, ${`pps-${randomUUID().slice(0, 8)}${D}`}, true, ${activo}) returning id`;
  return u.id;
}
const asignar = (u: string, rol: string, codigo: string, extra: { desde?: string; hasta?: string; revocada?: boolean } = {}) => sql`
  insert into asignacion (usuario_id, rol, sucursal_id, motivo, vigente_desde, vigente_hasta, revocada_en)
  values (${u}, ${rol}, ${s[codigo]}, 'Prueba', ${extra.desde ?? (extra.hasta ? "2019-01-01" : sql`now() - interval '1 day'`)}, ${extra.hasta ?? null},
          ${extra.revocada ? sql`now() - interval '1 hour'` : null})`;
const facultad = (u: string, permiso: string, codigo: string | null, extra: { hasta?: string } = {}) => sql`
  insert into facultad_otorgada (usuario_id, permiso, sucursal_id, todas_las_sucursales, motivo, vigente_desde, vigente_hasta)
  values (${u}, ${permiso}, ${codigo ? s[codigo] : null}, ${codigo === null}, 'Prueba', ${extra.hasta ? "2019-01-01" : sql`now() - interval '2 days'`}, ${extra.hasta ?? null})`;
const restringir = (u: string, permiso: string, codigo: string | null, extra: { desde?: string; hasta?: string } = {}) => sql`
  insert into restriccion_permiso (usuario_id, permiso, sucursal_id, todas_las_sucursales, otorgada_por, motivo, vigente_desde, vigente_hasta)
  values (${u}, ${permiso}, ${codigo ? s[codigo] : null}, ${codigo === null}, ${general}, 'Prueba',
          ${extra.desde ?? sql`now() - interval '1 day'`}, ${extra.hasta ?? null})`;

/** Diferencias entre la regla (tiene_permiso) y la función nueva para todas las cuentas, permisos de sucursal y sucursales. */
async function diferencias() {
  const [r] = await sql<{ pares: number; solo_regla: number; solo_nueva: number }[]>`
    with regla as (select u.id as u, p.clave, su.id as s from usuario u cross join permiso p cross join sucursal su
                   where p.ambito = 'sucursal' and tiene_permiso(u.id, p.clave, su.id)),
         nueva as (select u.id as u, x.permiso as clave, x.sucursal_id as s from usuario u cross join lateral permisos_por_sucursal(u.id) x)
    select (select count(*) from regla)::int as pares,
           (select count(*) from (select * from regla except select * from nueva) a)::int as solo_regla,
           (select count(*) from (select * from nueva except select * from regla) b)::int as solo_nueva`;
  return r;
}

describe.skipIf(!URL_ADMIN)("resumen de permisos: el cálculo de una sola vez es igual a la regla", () => {
  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 2 }));
    await cargarDatosPrueba(sql, { entorno: "pruebas" });
    for (const x of await sql<{ id: string; codigo: string }[]>`select id, codigo from sucursal`) s[x.codigo] = x.id;
    [{ id: general }] = await sql<{ id: string }[]>`select id from usuario where correo = ${`direccion.general${D}`}`;
    // Escenarios: perfiles vigentes, vencidos, futuros y revocados; alcance general; facultades por sucursal, en todas
    // y vencidas; restricciones por sucursal, en todas, futuras y vencidas; una cuenta inactiva; varios perfiles juntos.
    const a = await cuenta("Recepción y Encargado");
    await asignar(a, "recepcion", "TEN");
    await asignar(a, "encargado", "STG");
    await asignar(a, "administracion", "ATL", { hasta: "2020-01-01" });
    await asignar(a, "direccion", "RAY", { desde: "2999-01-01" });
    await asignar(a, "gestion_administrativa", "SAD", { revocada: true });
    const b = await cuenta("Alcance general con restricciones");
    await sql`insert into alcance_general (usuario_id, rol, motivo) values (${b}, 'administracion', 'Prueba')`;
    await restringir(b, "caja.retirar", "TEN");
    await restringir(b, "reporte.caja", null);
    await restringir(b, "gasto.consultar", "STG", { desde: "2999-01-01" });
    await restringir(b, "visita.registrar", null, { desde: "2019-01-01", hasta: "2020-01-01" });
    const c = await cuenta("Solo facultades");
    await facultad(c, "reporte.caja", "TEN");
    await facultad(c, "reporte.caja_descargar", null);
    await facultad(c, "gasto.consultar", "ATL", { hasta: "2020-01-01" });
    const d = await cuenta("Inactiva con todo", false);
    await sql`insert into alcance_general (usuario_id, rol, motivo) values (${d}, 'direccion', 'Prueba')`;
    await facultad(d, "reporte.caja", null);
    const e = await cuenta("Facultad restringida en una sucursal");
    await facultad(e, "reporte.gastos_descargar", null);
    await asignar(e, "encargado", "TEN");
    await restringir(e, "reporte.gastos_descargar", "TEN");
    await restringir(e, "gasto.consultar", "RAY");
    await sql`insert into alcance_general (usuario_id, rol, motivo, revocado_en) values (${e}, 'direccion', 'Prueba', now())`;
  });
  afterAll(async () => cerrar?.());

  it("da exactamente los mismos pares que tiene_permiso para cada cuenta, permiso y sucursal", async () => {
    const r = await diferencias();
    expect(r.pares).toBeGreaterThan(100);
    expect({ soloRegla: r.solo_regla, soloNueva: r.solo_nueva }).toEqual({ soloRegla: 0, soloNueva: 0 });
  });

  it("sigue igual al cambiar perfiles, restricciones, sucursales y la cuenta", async () => {
    const [{ id: u }] = await sql<{ id: string }[]>`select id from usuario where nombre = 'Recepción y Encargado'`;
    await restringir(u, "visita.registrar", "TEN");
    await sql`insert into sucursal (nombre, codigo) values ('Sucursal ficticia nueva PPS', 'PPSN')`;
    await sql`update usuario set activo = false where nombre = 'Solo facultades'`;
    expect(await diferencias()).toMatchObject({ solo_regla: 0, solo_nueva: 0 });
  });

  it("la pantalla «Tus accesos vigentes» y la ficha de la persona dicen lo mismo que la regla", async () => {
    // Lo que muestra el resumen debe coincidir con tiene_permiso en cada sucursal.
    for (const nombre of ["Recepción y Encargado", "Alcance general con restricciones", "Facultad restringida en una sucursal"]) {
      const [{ id: u }] = await sql<{ id: string }[]>`select id from usuario where nombre = ${nombre}`;
      const r = await resumenPermisos(sql, u);
      const esperado = await sql<{ clave: string; sucursal: string }[]>`
        select p.clave, su.nombre as sucursal from permiso p cross join sucursal su
        where p.ambito = 'sucursal' and tiene_permiso(${u}, p.clave, su.id)
          and (p.clave <> 'reporte.caja_descargar' or tiene_permiso(${u}, 'reporte.caja', su.id))
          and (p.clave <> 'reporte.gastos_descargar' or tiene_permiso(${u}, 'gasto.consultar', su.id))
        order by 1, 2`;
      const orden = (x: { clave: string; sucursal: string }, y: { clave: string; sucursal: string }) => (x.clave + "|" + x.sucursal).localeCompare(y.clave + "|" + y.sucursal);
      const mostrado = r.permisos.flatMap((p) => p.sucursales.map((suc) => ({ clave: p.clave, sucursal: suc }))).sort(orden);
      const soloSucursal = new Set((await sql<{ clave: string }[]>`select clave from permiso where ambito = 'sucursal'`).map((p) => p.clave));
      expect(mostrado.filter((x) => soloSucursal.has(x.clave)), nombre)
        .toEqual(esperado.map((e) => ({ clave: e.clave, sucursal: e.sucursal })).sort(orden));
      const consulta = await sql<{ nombre: string }[]>`select nombre from sucursal su where tiene_permiso(${u}, 'sucursal.consultar', su.id) order by nombre`;
      expect(r.sucursales, nombre).toEqual(consulta.map((c) => c.nombre));
    }
  });
});

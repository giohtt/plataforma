import type postgres from "postgres";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cambiarCatalogo } from "@/lib/catalogo-egresos";
import { resumenAccesos } from "@/lib/permisos";
import {
  aplicarCambio, CLAVE_RESTRINGIDOS, historialAccesos, pantallaPersona, previsualizarCambio, resumenPermisos, type CambioAcceso,
} from "@/lib/usuarios";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";

/**
 * Catálogo de egresos, PR 4a (acordado el 7 dic 2026, 12:20–13:49, y el 8 dic, 13:27; solo datos ficticios): permiso
 * «Consultar egresos restringidos». Ningún perfil lo da; solo Dirección general lo otorga y lo quita, también a sí
 * misma, por cuentas, sucursales y vigencia; consultar no concede otras acciones; y ninguna cuenta puede quedar
 * restringida sin la vista previa, el motivo y el historial de Dirección general (0073).
 */
let sql: postgres.Sql;
let cerrar: () => Promise<void>;
const PRUEBAS = { entorno: "pruebas" as const };
const D = "@prueba.fitnessland.invalid";
const s: Record<string, string> = {};
let general: string, dirTen: string, adminGeneral: string, encargado: string, asignador: string;
const cuentas: Record<string, string> = {};
const MOTIVO = "Prueba ficticia de acceso restringido";

async function cuenta(nombre: string, asignaciones: [string, string][], generales: string[] = []) {
  const [x] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values (${nombre}, ${`ar-${randomUUID().slice(0, 8)}${D}`}, true) returning id`;
  for (const [rol, codigo] of asignaciones) await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${x.id}, ${rol}, ${s[codigo]}, 'Prueba')`;
  for (const rol of generales) await sql`insert into alcance_general (usuario_id, rol, motivo) values (${x.id}, ${rol}, 'Prueba')`;
  return x.id;
}
const dar = (extra: Partial<Extract<CambioAcceso, { tipo: "acceso_restringido" }>> = {}): CambioAcceso =>
  ({ tipo: "acceso_restringido", cuentas: { todas: true }, alcance: { todas: true }, hasta: "", motivo: MOTIVO, ...extra });
const acceso = async (u: string, cuenta: string, sucursal: string) =>
  (await sql<{ ok: boolean }[]>`select acceso_restringido_en(${u}, ${cuenta}, ${sucursal}) as ok`)[0].ok;
async function catalogoReal(nombre: string, tipo = "operativo") {
  const paso = async (d: { accion: string; destino?: string; nombre: string; tipo?: string }) => {
    const base = { destino: "", tipo: "", motivo: MOTIVO, ...d };
    const v = await cambiarCatalogo(sql, general, { ...base, codigoEsperado: "", confirmar: false }, PRUEBAS);
    if (!v.ok) throw new Error(v.error);
    const r = await cambiarCatalogo(sql, general, { ...base, codigoEsperado: v.previa.codigo, nombreEsperado: v.previa.nombreNuevo ?? "", confirmar: true }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    return r.previa.codigo;
  };
  const g = await paso({ accion: "crear_grupo", tipo, nombre: `Grupo ${nombre}` });
  const c = await paso({ accion: "crear_cuenta", destino: g, nombre });
  return (await sql<{ id: string }[]>`select id from catalogo_cuenta where codigo = ${c}`)[0].id;
}

describe.skipIf(!URL_ADMIN)("acceso a egresos restringidos: permiso (PR 4a)", () => {
  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 3 }));
    await cargarDatosPrueba(sql, PRUEBAS);
    for (const x of await sql<{ id: string; codigo: string }[]>`select id, codigo from sucursal`) s[x.codigo] = x.id;
    general = await cuenta("Dirección general AR", [["direccion", "TEN"]], ["direccion"]);
    dirTen = await cuenta("Dirección Tenango AR", [["direccion", "TEN"]]);
    adminGeneral = await cuenta("Administración general AR", [["administracion", "TEN"]], ["administracion"]);
    encargado = await cuenta("Encargado Tenango AR", [["encargado", "TEN"]]);
    // Puede asignar roles (permiso general sumado), pero no es Dirección general.
    asignador = await cuenta("Asigna roles AR", [["administracion", "TEN"]]);
    await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, motivo) values (${asignador}, 'usuario.asignar', true, 'Prueba')`;
    cuentas.sueldos = await catalogoReal("Sueldos ficticios");
    cuentas.legal = await catalogoReal("Asesoría ficticia", "operativo");
  });
  afterAll(async () => cerrar?.());

  it("ningún perfil lo da, tampoco Dirección general: nadie lo tiene sin otorgamiento expreso", async () => {
    expect(await sql`select 1 from acceso_restringido`).toHaveLength(0);
    for (const u of [general, dirTen, adminGeneral, encargado]) {
      expect(await acceso(u, cuentas.sueldos, s.TEN)).toBe(false);
      expect((await resumenPermisos(sql, u)).permisos.map((p) => p.clave)).not.toContain(CLAVE_RESTRINGIDOS);
      expect((await resumenAccesos(sql, u)).restringidos).toEqual([]);
    }
  });

  it("solo Dirección general lo otorga; asignar roles no basta y la base lo exige aunque se salte la pantalla", async () => {
    expect((await sql<{ ok: boolean }[]>`select tiene_permiso(${asignador}, 'usuario.asignar', null) as ok`)[0].ok).toBe(true);
    for (const actor of [asignador, dirTen, adminGeneral]) {
      // Quien puede asignar roles recibe «solo Dirección general»; quien ni siquiera puede, «sin permiso».
      const esperado = (await sql<{ ok: boolean }[]>`select tiene_permiso(${actor}, 'usuario.asignar', null) as ok`)[0].ok ? "solo_direccion_general" : "sin_permiso";
      expect(await previsualizarCambio(sql, actor, encargado, dar(), PRUEBAS)).toEqual({ ok: false, error: esperado });
      expect(await aplicarCambio(sql, actor, encargado, dar(), PRUEBAS)).toEqual({ ok: false, error: esperado });
      // Tampoco puede dárselo a sí misma quien no es Dirección general.
      expect(await aplicarCambio(sql, actor, actor, dar(), PRUEBAS)).toEqual({ ok: false, error: esperado });
      await expect(sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, todas_las_sucursales, otorgado_por, motivo)
                       values (${encargado}, true, true, ${actor}, ${MOTIVO})`).rejects.toThrow("Solo Dirección con alcance general vigente otorga");
    }
    expect(await sql`select 1 from acceso_restringido`).toHaveLength(0);
    // La ficha de la persona no ofrece el formulario a quien no es Dirección general.
    expect((await pantallaPersona(sql, asignador, encargado))!.puedeOtorgarRestringidos).toBe(false);
    expect((await pantallaPersona(sql, general, encargado))!.puedeOtorgarRestringidos).toBe(true);
  });

  it("Dirección general se lo otorga a sí misma, con vista previa, motivo e historial; queda a la vista", async () => {
    const v = await previsualizarCambio(sql, general, general, dar(), PRUEBAS);
    if (!v.ok) throw new Error(v.error);
    // Gana solo «Consultar egresos restringidos»: ningún otro permiso cambia.
    expect(v.vista.gana.map((g) => g.clave)).toEqual([CLAVE_RESTRINGIDOS]);
    expect(v.vista.pierde).toEqual([]);
    expect(v.vista.cambia).toEqual([]);
    expect(v.detalle).toContain("Solo consultar: no permite solicitar, autorizar, pagar ni descargar");
    expect(await sql`select 1 from acceso_restringido`).toHaveLength(0);
    expect(await aplicarCambio(sql, general, general, dar(), PRUEBAS)).toEqual({ ok: true });
    expect(await acceso(general, cuentas.sueldos, s.TEN)).toBe(true);
    expect(await acceso(general, cuentas.legal, s.STG)).toBe(true);
    expect((await resumenAccesos(sql, general)).restringidos).toEqual(["Todas las cuentas restringidas (incluidas las que se marquen después) en todas las sucursales (incluidas las futuras)"]);
    const h = await historialAccesos(sql, general);
    expect(h[0]).toMatchObject({ accion: "Dio acceso a egresos restringidos", motivo: MOTIVO, por: "Dirección general AR" });
  });

  it("consultar no concede ninguna otra acción", async () => {
    const antes = await resumenPermisos(sql, encargado);
    expect(await aplicarCambio(sql, general, encargado, dar(), PRUEBAS)).toEqual({ ok: true });
    const despues = await resumenPermisos(sql, encargado);
    expect(despues.permisos.filter((p) => p.clave !== CLAVE_RESTRINGIDOS)).toEqual(antes.permisos);
    for (const p of ["gasto.autorizar", "autorizacion.gasto", "gasto.pagar", "reporte.gastos_descargar", "reporte.caja_descargar", "gasto.solicitar"]) {
      const [a] = await sql<{ ok: boolean }[]>`select tiene_permiso(${encargado}, ${p}, ${s.TEN}) as ok`;
      expect(a.ok, p).toBe(antes.permisos.some((x) => x.clave === p && x.sucursales.includes("Tenango")));
    }
  });

  it("acceso parcial: solo las cuentas y sucursales otorgadas", async () => {
    const r = await cuenta("Recepción parcial AR", [["recepcion", "TEN"]]);
    expect(await aplicarCambio(sql, general, r, dar({ cuentas: { todas: false, ids: [cuentas.sueldos] }, alcance: { todas: false, sucursales: [s.TEN] } }), PRUEBAS)).toEqual({ ok: true });
    expect(await acceso(r, cuentas.sueldos, s.TEN)).toBe(true);
    expect(await acceso(r, cuentas.legal, s.TEN)).toBe(false);
    expect(await acceso(r, cuentas.sueldos, s.STG)).toBe(false);
    // Cuentas de prueba o inexistentes no se aceptan.
    const [{ id: prueba }] = await sql<{ id: string }[]>`select id from catalogo_cuenta where codigo = '00.01'`;
    expect(await aplicarCambio(sql, general, r, dar({ cuentas: { todas: false, ids: [prueba] } }), PRUEBAS)).toEqual({ ok: false, error: "cuentas" });
    expect(await aplicarCambio(sql, general, r, dar({ cuentas: { todas: false, ids: [randomUUID()] } }), PRUEBAS)).toEqual({ ok: false, error: "cuentas" });
    expect(await aplicarCambio(sql, general, r, dar({ cuentas: { todas: false, ids: [] } }), PRUEBAS)).toEqual({ ok: false, error: "cuentas" });
  });

  it("se revoca con efecto inmediato, una sola vez, solo por Dirección general; no se edita ni se borra", async () => {
    const [a] = await sql<{ id: string }[]>`select id from acceso_restringido where usuario_id = ${encargado} and revocado_en is null`;
    const quitar: CambioAcceso = { tipo: "quitar_acceso_restringido", id: a.id, motivo: "Ya no lo necesita (ficticio)" };
    expect(await aplicarCambio(sql, asignador, encargado, quitar, PRUEBAS)).toEqual({ ok: false, error: "solo_direccion_general" });
    await expect(sql`update acceso_restringido set revocado_en = now(), revocado_por = ${dirTen}, motivo_revocacion = 'Intento' where id = ${a.id}`)
      .rejects.toThrow("Solo Dirección con alcance general vigente revoca");
    const v = await previsualizarCambio(sql, general, encargado, quitar, PRUEBAS);
    if (!v.ok) throw new Error(v.error);
    expect(v.vista.pierde.map((p) => p.clave)).toEqual([CLAVE_RESTRINGIDOS]);
    expect(v.detalle).toContain("lo que haya descargado antes no se puede recuperar");
    expect(await aplicarCambio(sql, general, encargado, quitar, PRUEBAS)).toEqual({ ok: true });
    expect(await acceso(encargado, cuentas.sueldos, s.TEN)).toBe(false);
    expect(await aplicarCambio(sql, general, encargado, quitar, PRUEBAS)).toEqual({ ok: false, error: "no_vigente" });
    expect((await historialAccesos(sql, encargado))[0]).toMatchObject({ accion: "Quitó el acceso a egresos restringidos" });
    await expect(sql`update acceso_restringido set motivo = 'Otro motivo' where id = ${a.id}`).rejects.toThrow("solo se revoca");
    await expect(sql`update acceso_restringido set todas_las_cuentas = true where usuario_id = ${general}`).rejects.toThrow("solo se revoca");
    await expect(sql`delete from acceso_restringido`).rejects.toThrow("no se borra");
    await expect(sql`truncate acceso_restringido`).rejects.toThrow("no se permite truncate");
  });

  it("vale solo mientras la cuenta está activa y dentro de su vigencia", async () => {
    const x = await cuenta("Cuenta que se desactiva AR", [["recepcion", "TEN"]]);
    expect(await aplicarCambio(sql, general, x, dar(), PRUEBAS)).toEqual({ ok: true });
    expect(await acceso(x, cuentas.sueldos, s.TEN)).toBe(true);
    await sql`update usuario set activo = false where id = ${x}`;
    expect(await acceso(x, cuentas.sueldos, s.TEN)).toBe(false);
    expect((await resumenAccesos(sql, x)).restringidos).toEqual([]);
    // A una cuenta inactiva no se le otorga.
    expect(await aplicarCambio(sql, general, x, dar(), PRUEBAS)).toEqual({ ok: false, error: "no_vigente" });
    // Un otorgamiento vencido no vale (se inserta sin reglas solo para simular el paso del tiempo).
    const y = await cuenta("Cuenta con acceso vencido AR", [["recepcion", "TEN"]]);
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`insert into acceso_restringido (usuario_id, todas_las_cuentas, todas_las_sucursales, vigente_desde, vigente_hasta, otorgado_por, motivo)
               values (${y}, true, true, now() - interval '10 days', now() - interval '1 day', ${general}, ${MOTIVO})`;
    });
    expect(await acceso(y, cuentas.sueldos, s.TEN)).toBe(false);
    // Con fecha de fin, vale hasta terminar ese día.
    const z = await cuenta("Cuenta con fin AR", [["recepcion", "TEN"]]);
    const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
    expect(await aplicarCambio(sql, general, z, dar({ hasta: hoy }), PRUEBAS)).toEqual({ ok: true });
    expect(await acceso(z, cuentas.sueldos, s.TEN)).toBe(true);
  });

  it("marcar una cuenta solo con Dirección general, su renglón de historial y como cambio aparte (0073); sin eso, la base lo rechaza", async () => {
    await expect(sql`update catalogo_cuenta set restringida = true where id = ${cuentas.sueldos}`).rejects.toThrow("requiere a Dirección general");
    // Ni con un renglón de otro cambio, ni junto con otro cambio.
    await expect(sql.begin(async (tx) => {
      await tx`insert into catalogo_cambio (nivel, objeto, accion, codigo, nombre_anterior, nombre_nuevo, motivo, por)
               select 'cuenta', id::text, 'renombrar', codigo, nombre, nombre || ' (r)', ${MOTIVO}, ${general} from catalogo_cuenta where id = ${cuentas.sueldos}`;
      await tx`update catalogo_cuenta set restringida = true, nombre = nombre || ' (r)' where id = ${cuentas.sueldos}`;
    })).rejects.toThrow("cambio aparte");
    // Quien no es Dirección general no puede registrar el renglón.
    await expect(sql`insert into catalogo_cambio (nivel, objeto, accion, codigo, motivo, por)
                     select 'cuenta', id::text, 'restringir', codigo, ${MOTIVO}, ${dirTen} from catalogo_cuenta where id = ${cuentas.sueldos}`).rejects.toThrow("Solo Dirección");
    // Las de prueba no se marcan.
    await expect(sql`update catalogo_cuenta set restringida = true where codigo = '00.01'`).rejects.toThrow();
    expect(await sql`select 1 from catalogo_cuenta where restringida`).toHaveLength(0);
  });

});

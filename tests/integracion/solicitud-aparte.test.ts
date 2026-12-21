import type postgres from "postgres";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cambiarCatalogo, pantallaCatalogo } from "@/lib/catalogo-egresos";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";

/**
 * «Va en solicitud aparte» (acordado el 20 dic 2026, 21:41; solo datos ficticios). Varias partidas siguen bloqueadas en
 * la base; aquí el bloqueo se apaga solo dentro de la prueba para revisar la regla.
 */
const PRUEBAS = { entorno: "pruebas" as const };
const MOTIVO = "Prueba ficticia de solicitud aparte";

describe.skipIf(!URL_ADMIN)("«Va en solicitud aparte»", () => {
  let sql: postgres.Sql;
  let cerrar: () => Promise<void>;
  const e: Record<string, string> = {};
  type Pedido = { accion: string; destino?: string; nombre?: string; tipo?: string };
  const previa = (u: string, p: Pedido) => cambiarCatalogo(sql, u, { destino: "", nombre: "", tipo: "", motivo: MOTIVO, ...p, codigoEsperado: "", confirmar: false }, PRUEBAS);
  const hacer = async (u: string, p: Pedido) => {
    const v = await previa(u, p);
    if (!v.ok) return v;
    return cambiarCatalogo(sql, u, { destino: "", nombre: "", tipo: "", motivo: MOTIVO, ...p, codigoEsperado: v.previa.codigo, nombreEsperado: v.previa.nombreNuevo ?? "", confirmar: true }, PRUEBAS);
  };
  const codigo = async (p: Pedido) => { const r = await hacer(e.dg, p); if (!r.ok) throw new Error(r.error); return r.previa.codigo; };
  const clave = async (c: string) => (await sql<{ clave: string }[]>`select clave from categoria_gasto where codigo = ${c}`)[0].clave;
  /** Una versión con varias partidas, con el bloqueo de una sola partida apagado solo en esta transacción. */
  const conPartidas = (partidas: [string, number][]) => sql.begin(async (tx) => {
    await tx`alter table gasto_partida disable trigger una_partida_por_ahora`;
    const [g] = await tx<{ id: string }[]>`insert into gasto (sucursal_id, sucursal_paga_id, solicitado_por, clave_envio, numero, clave)
                                            values (${e.s}, ${e.s}, ${e.dg}, ${randomUUID()}, 0, '') returning id`;
    const total = partidas.reduce((n, [, i]) => n + i, 0);
    await tx`insert into gasto_version (gasto_id, version, concepto, categoria, importe, registrada_por) values (${g.id}, 1, 'Compra ficticia', ${partidas[0][0]}, ${total}, ${e.dg})`;
    for (const [i, [cat, imp]] of partidas.entries()) {
      await tx`insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta) values (${g.id}, 1, ${i + 1}, ${cat}, ${imp}, '', '', '')`;
    }
    await tx`alter table gasto_partida enable trigger una_partida_por_ahora`;
    return g.id;
  });

  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 2 }));
    await cargarDatosPrueba(sql, PRUEBAS);
    [{ id: e.s }] = await sql<{ id: string }[]>`select id from sucursal where codigo = 'TEN'`;
    [{ id: e.dg }] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values ('Dirección general SA', ${`sa-${randomUUID().slice(0, 8)}@prueba.fitnessland.invalid`}, true) returning id`;
    await sql`insert into alcance_general (usuario_id, rol, motivo) values (${e.dg}, 'direccion', 'Prueba')`;
    [{ id: e.dir }] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values ('Dirección TEN SA', ${`sa-${randomUUID().slice(0, 8)}@prueba.fitnessland.invalid`}, true) returning id`;
    await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${e.dir}, 'direccion', ${e.s}, 'Prueba')`;
    await sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, todas_las_sucursales, otorgado_por, motivo) values (${e.dg}, true, true, ${e.dg}, ${MOTIVO})`;
    const g = await codigo({ accion: "crear_grupo", tipo: "operativo", nombre: "Personal ficticio" });
    e.rem = await codigo({ accion: "crear_cuenta", destino: g, nombre: "Remuneraciones ficticias" });
    e.legal = await codigo({ accion: "crear_cuenta", destino: g, nombre: "Asesoría ficticia" });
    e.sueldos = await clave(await codigo({ accion: "crear_subcuenta", destino: e.rem, nombre: "Sueldos ficticios" }));
    e.bonos = await clave(await codigo({ accion: "crear_subcuenta", destino: e.rem, nombre: "Bonos ficticios" }));
    e.abogado = await clave(await codigo({ accion: "crear_subcuenta", destino: e.legal, nombre: "Abogado ficticio" }));
    e.pape = await codigo({ accion: "crear_cuenta", destino: g, nombre: "Papelería ficticia" });
    e.hojas = await clave(await codigo({ accion: "crear_subcuenta", destino: e.pape, nombre: "Hojas ficticias" }));
    e.plumas = await clave(await codigo({ accion: "crear_subcuenta", destino: e.pape, nombre: "Plumas ficticias" }));
  });
  afterAll(async () => cerrar?.());

  it("solo Dirección general la pone, con vista previa, motivo e historial; es independiente de la restricción", async () => {
    expect(await previa(e.dir, { accion: "marcar_aparte", destino: e.rem })).toEqual({ ok: false, error: "sin_permiso" });
    expect(await previa(e.dg, { accion: "marcar_aparte", destino: "00.01" })).toEqual({ ok: false, error: "prueba" });
    expect(await previa(e.dg, { accion: "marcar_aparte", destino: `${e.rem}.01` })).toEqual({ ok: false, error: "destino" });
    await expect(sql`update catalogo_cuenta set solicitud_aparte = true where codigo = ${e.rem}`).rejects.toThrow(/requiere a Dirección general/);
    const v = await previa(e.dg, { accion: "marcar_aparte", destino: e.rem });
    expect(v).toMatchObject({ ok: true, previa: { aparte: { subcuentas: 2, sinPagar: 0 } } });
    expect(await hacer(e.dg, { accion: "marcar_aparte", destino: e.rem })).toMatchObject({ ok: true, guardado: true });
    const p = (await pantallaCatalogo(sql, e.dg))!;
    const c = p.grupos.flatMap((x) => x.cuentas).find((x) => x.codigo === e.rem)!;
    expect({ aparte: c.solicitudAparte, restringida: c.restringida }).toEqual({ aparte: true, restringida: false });
    expect(p.historial[0]).toMatchObject({ accion: "marcar_aparte", codigo: e.rem, nivel: "cuenta", motivo: MOTIVO });
    expect(await previa(e.dg, { accion: "marcar_aparte", destino: e.rem })).toEqual({ ok: false, error: "ya_aparte" });
    // Restringir otra cuenta no la marca como aparte.
    expect(await hacer(e.dg, { accion: "restringir", destino: e.legal })).toMatchObject({ ok: true });
    expect((await pantallaCatalogo(sql, e.dg))!.grupos.flatMap((x) => x.cuentas).find((x) => x.codigo === e.legal)!.solicitudAparte).toBe(false);
  });

  it("varias partidas de la misma cuenta, sí; de otra cuenta, no, aunque también sea restringida", async () => {
    expect(await conPartidas([[e.sueldos, 700], [e.bonos, 300]])).toBeTruthy();
    await expect(conPartidas([[e.sueldos, 700], [e.hojas, 300]])).rejects.toThrow(/va en una solicitud aparte/);
    await expect(conPartidas([[e.hojas, 300], [e.sueldos, 700]])).rejects.toThrow(/va en una solicitud aparte/);
    // Sin la marca, dos cuentas no restringidas sí van juntas.
    expect(await conPartidas([[e.hojas, 300], [e.plumas, 200]])).toBeTruthy();
    // Con las dos cuentas restringidas (y acceso a ambas), tampoco: la separación no depende de la restricción.
    expect(await hacer(e.dg, { accion: "restringir", destino: e.rem })).toMatchObject({ ok: true });
    expect(await conPartidas([[e.sueldos, 700], [e.bonos, 300]])).toBeTruthy();
    await expect(conPartidas([[e.sueldos, 700], [e.abogado, 300]])).rejects.toThrow(/va en una solicitud aparte/);
    // Una cuenta restringida sin la marca sí acepta otra restringida.
    const [{ clave: otra }] = await sql<{ clave: string }[]>`select clave from categoria_gasto where codigo = ${await codigo({ accion: "crear_subcuenta", destino: e.legal, nombre: "Notario ficticio" })}`;
    expect(await conPartidas([[e.abogado, 300], [otra, 100]])).toBeTruthy();
  });

  it("quitarla no reescribe lo registrado; la regla se revisa al registrar una versión nueva", async () => {
    expect(await hacer(e.dg, { accion: "quitar_aparte", destino: e.rem })).toMatchObject({ ok: true });
    const mixto = await conPartidas([[e.sueldos, 700], [e.bonos, 100], [e.abogado, 200]]);
    expect(await hacer(e.dg, { accion: "marcar_aparte", destino: e.rem })).toMatchObject({ ok: true });
    // Lo registrado sigue igual.
    expect(await sql`select orden from gasto_partida where gasto_id = ${mixto} order by orden`).toHaveLength(3);
    // Una versión nueva con la misma mezcla ya no se acepta.
    await expect(sql.begin(async (tx) => {
      await tx`alter table gasto_partida disable trigger una_partida_por_ahora`;
      await tx`insert into gasto_version (gasto_id, version, concepto, categoria, importe, motivo, registrada_por) values (${mixto}, 2, 'Compra ficticia', ${e.sueldos}, 1000, ${MOTIVO}, ${e.dg})`;
      await tx`insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta) values (${mixto}, 2, 1, ${e.sueldos}, 700, '', '', '')`;
      await tx`insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta) values (${mixto}, 2, 2, ${e.abogado}, 300, '', '', '')`;
      await tx`alter table gasto_partida enable trigger una_partida_por_ahora`;
    })).rejects.toThrow(/va en una solicitud aparte/);
    expect((await pantallaCatalogo(sql, e.dg))!.historial.filter((h) => h.codigo === e.rem).map((h) => h.accion))
      .toEqual(["marcar_aparte", "quitar_aparte", "restringir", "marcar_aparte", "crear"]);
  });
});

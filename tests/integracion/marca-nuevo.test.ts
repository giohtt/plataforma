import type postgres from "postgres";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bandejaGastos, decidirGasto, marcarVisto, nuevosParaTi, registrarComprobante, registrarPago, solicitarGasto } from "@/lib/gastos";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";

/**
 * Bloque 6 (decidido el 1 dic 2026, 15:59; solo datos ficticios; facultades ficticias solo dentro de la prueba): marca
 * «Nuevo para ti» en la bandeja. Dirección, Gestión administrativa y Encargados, cada quien en su alcance; se quita al
 * abrir el gasto; vuelve como «Actualizado» cuando otra persona registra algo nuevo; lo propio no marca.
 */
let sql: postgres.Sql;
let cerrar: () => Promise<void>;
const PRUEBAS = { entorno: "pruebas" as const };
const D = "@prueba.fitnessland.invalid";
const s: Record<string, { id: string; codigo: string }> = {};
const u: Record<string, string> = {};

async function sucursal(nombre: string) {
  const codigo = `${nombre[0]}${randomUUID().replace(/[^0-9]/g, "").slice(0, 3)}`;
  const [{ id }] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${`${nombre} ${codigo}`}, ${codigo}) returning id`;
  return { id, codigo };
}
async function cuenta(nombre: string, rol: string, sucursalId: string | null) {
  const [x] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values (${nombre}, ${`n-${randomUUID().slice(0, 8)}${D}`}, true) returning id`;
  if (sucursalId) await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${x.id}, ${rol}, ${sucursalId}, 'Prueba')`;
  else await sql`insert into alcance_general (usuario_id, rol, motivo) values (${x.id}, ${rol}, 'Prueba')`;
  return x.id;
}
async function solicitar(quien: string, concepto: string, importe: string) {
  const r = await solicitarGasto(sql, quien, s.a.codigo, { concepto, categoria: "prueba_otros", importe, proveedor: "", nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
  if (!r.ok) throw new Error(r.error);
  const [{ id }] = await sql<{ id: string }[]>`select id from gasto where clave = ${r.clave}`;
  return { clave: r.clave, id };
}
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
const marca = async (quien: string, gasto: string) => (await sql<{ m: string | null }[]>`select marca_gasto(${quien}, ${gasto}) as m`)[0].m;

describe.skipIf(!URL_ADMIN)("marca «Nuevo para ti» en la bandeja de gastos", () => {
  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 3 }));
    await cargarDatosPrueba(sql, { entorno: "pruebas" });
    s.a = await sucursal("Alfa");
    s.b = await sucursal("Beta");
    u.dir = await cuenta("Dirección NP", "direccion", null);
    u.ges = await cuenta("Gestión NP", "gestion_administrativa", s.a.id);
    u.enc = await cuenta("Encargado NP", "encargado", s.a.id);
    u.adm = await cuenta("Administración NP", "administracion", s.a.id);
    u.adm2 = await cuenta("Administración 2 NP", "administracion", s.a.id);
    u.encB = await cuenta("Encargado Beta NP", "encargado", s.b.id);
    await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, limite_monto, limite_diario, motivo)
              values (${u.enc}, 'autorizacion.gasto', ${s.a.id}, 1000, 5000, 'Límite ficticio de prueba')`;
  });
  afterAll(async () => cerrar?.());

  it("quién la tiene: Dirección, Gestión administrativa y Encargado en su alcance; no Administración ni otra sucursal; lo propio no marca", async () => {
    const g = await solicitar(u.adm, "Escoba ficticia", "100");
    expect(await marca(u.dir, g.id)).toBe("nuevo");
    expect(await marca(u.ges, g.id)).toBe("nuevo");
    expect(await marca(u.enc, g.id)).toBe("nuevo");
    expect(await marca(u.adm, g.id)).toBeNull();
    expect(await marca(u.adm2, g.id)).toBeNull();
    expect(await marca(u.encB, g.id)).toBeNull();
    // Lo que registra la propia persona no la marca.
    const propio = await solicitar(u.enc, "Trapeador ficticio", "80");
    expect(await marca(u.enc, propio.id)).toBeNull();
    expect(await marca(u.dir, propio.id)).toBe("nuevo");
    const b = (await bandejaGastos(sql, u.dir, "nuevos"))!;
    expect(b.gastos.map((x) => x.clave).sort()).toEqual([g.clave, propio.clave].sort());
    expect(b.gastos.find((x) => x.clave === g.clave)?.ultimoPasoAjeno).toBe("Solicitud · Administración NP");
    expect(await nuevosParaTi(sql, u.dir)).toBe(2);
    expect(await nuevosParaTi(sql, u.adm)).toBe(0);
  });

  it("abrir el gasto la quita; vuelve como «Actualizado» cuando otra persona registra algo; abrirlo de nuevo la quita", async () => {
    const g = await solicitar(u.adm, "Cubeta ficticia", "60");
    await marcarVisto(sql, u.dir, g.id);
    expect(await marca(u.dir, g.id)).toBeNull();
    expect(await marca(u.ges, g.id)).toBe("nuevo");
    // Ver la bandeja no la quita.
    await bandejaGastos(sql, u.ges, "todos");
    expect(await marca(u.ges, g.id)).toBe("nuevo");
    // Otra persona autoriza: vuelve para Dirección como «Actualizado», con el paso.
    await new Promise((r) => setTimeout(r, 20));
    expect(await decidirGasto(sql, u.enc, s.a.codigo, { clave: g.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
    expect(await marca(u.dir, g.id)).toBe("actualizado");
    const fila = (await bandejaGastos(sql, u.dir, "nuevos"))!.gastos.find((x) => x.clave === g.clave);
    expect(fila).toMatchObject({ marca: "actualizado", ultimoPasoAjeno: "Autorizó · Encargado NP" });
    await marcarVisto(sql, u.dir, g.id);
    expect(await marca(u.dir, g.id)).toBeNull();
    // Lo que hace Dirección misma (pagar y comprobar) no se la marca a ella; a Gestión, sí.
    await marcarVisto(sql, u.ges, g.id);
    await new Promise((r) => setTimeout(r, 20));
    expect(await registrarPago(sql, u.dir, s.a.codigo, { clave: g.clave, version: 1, origen: "tarjeta", importe: "60", aQuien: "", pagadoEl: hoy(), cuenta: "Tarjeta ficticia", referencia: "",
      tipo: "", folio: "", motivoSin: "" }, PRUEBAS)).toEqual({ ok: true });
    expect(await registrarComprobante(sql, u.dir, s.a.codigo, { clave: g.clave, tipo: "ticket", folio: "", motivoSin: "" }, PRUEBAS)).toEqual({ ok: true });
    expect(await marca(u.dir, g.id)).toBeNull();
    expect(await marca(u.ges, g.id)).toBe("actualizado");
    // La marca no cambia el gasto: sigue autorizado y pagado una vez.
    const [{ pagos }] = await sql<{ pagos: number }[]>`select count(*)::int as pagos from pago_gasto where gasto_id = ${g.id}`;
    expect(pagos).toBe(1);
  });

  it("solo avanza: no se borra ni retrocede, y a quien no le aplica no se le guarda", async () => {
    const g = await solicitar(u.adm, "Jabón ficticio", "40");
    await marcarVisto(sql, u.adm2, g.id);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from gasto_visto where usuario_id = ${u.adm2}`;
    expect(n).toBe(0);
    await marcarVisto(sql, u.dir, g.id);
    await expect(sql`delete from gasto_visto where usuario_id = ${u.dir} and gasto_id = ${g.id}`).rejects.toThrow(/no se borra/);
    await expect(sql`update gasto_visto set visto_en = visto_en - interval '1 hour' where usuario_id = ${u.dir} and gasto_id = ${g.id}`).rejects.toThrow(/solo avanza/);
  });
});

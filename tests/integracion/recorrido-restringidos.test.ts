import type postgres from "postgres";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cambiarCatalogo, pantallaCatalogo } from "@/lib/catalogo-egresos";
import { decidirGasto, detalleGasto, entregarAnticipo, pantallaGastos, registrarGastoPagado, solicitarGasto } from "@/lib/gastos";
import { comprobarObligacion, confirmarRecepcionObligacion, misObligaciones, registrarExcedenteObligacion } from "@/lib/obligaciones";
import { reporteGastos } from "@/lib/reporte-gastos";
import { abrirTurno } from "@/lib/turnos";
import { accesosRestringidosDe, aplicarCambio, type CambioAcceso } from "@/lib/usuarios";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";
import { plazosDePrueba } from "./plazos-prueba";
import { textoSinIdentificadores } from "./texto";

/**
 * Recorrido completo antes de habilitar la marca (8 dic 2026, 16:48; solo datos ficticios), sin saltarse ningún
 * disparador: otorgamiento expreso → restricción con vista previa, motivo e historial → ocultamiento → acceso parcial →
 * revocación → obligaciones existentes (con excedente) → retiro de la restricción con confirmación expresa.
 */
let sql: postgres.Sql;
let cerrar: () => Promise<void>;
const PRUEBAS = { entorno: "pruebas" as const };
const D = "@prueba.fitnessland.invalid";
const MOTIVO = "Prueba ficticia del recorrido de restringidos";
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
const e: Record<string, string> = {};
const c: Record<string, string> = {};

async function cuenta(nombre: string, rol: string, sucursal: string, general = false) {
  const [x] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values (${nombre}, ${`rr-${randomUUID().slice(0, 8)}${D}`}, true) returning id`;
  await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${x.id}, ${rol}, ${sucursal}, 'Prueba')`;
  if (general) {
    await sql`insert into alcance_general (usuario_id, rol, motivo) values (${x.id}, 'direccion', 'Prueba')`;
    await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, sin_limite, motivo) values (${x.id}, 'autorizacion.gasto', true, true, 'Prueba')`;
  }
  return x.id;
}
type Pedido = { accion: string; destino?: string; nombre?: string; tipo?: string; motivo?: string; confirmarQuitar?: boolean };
const previa = (u: string, p: Pedido) => cambiarCatalogo(sql, u, { destino: "", nombre: "", tipo: "", motivo: MOTIVO, codigoEsperado: "", ...p, confirmar: false }, PRUEBAS);
const confirmar = (u: string, p: Pedido, codigo: string) =>
  cambiarCatalogo(sql, u, { destino: "", nombre: "", tipo: "", motivo: MOTIVO, ...p, codigoEsperado: codigo, nombreEsperado: "", confirmar: true }, PRUEBAS);
async function hacer(p: Pedido) {
  const v = await previa(e.dg, p);
  if (!v.ok) throw new Error(v.error);
  const r = await cambiarCatalogo(sql, e.dg, { destino: "", nombre: "", tipo: "", motivo: MOTIVO, ...p, codigoEsperado: v.previa.codigo, nombreEsperado: v.previa.nombreNuevo ?? "", confirmar: true }, PRUEBAS);
  if (!r.ok) throw new Error(r.error);
  return r.previa.codigo;
}
const lista = async (u: string) => (await pantallaGastos(sql, u, e.X))!.gastos.map((g) => g.clave);
const reporte = (u: string) => reporteGastos(sql, u, { codigo: e.X, desde: hoy(), hasta: hoy() });

describe.skipIf(!URL_ADMIN)("recorrido completo de egresos restringidos (sin simulaciones)", () => {
  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 3 }));
    await cargarDatosPrueba(sql, PRUEBAS);
    for (const k of ["X", "Y"]) {
      e[k] = `${k}${randomUUID().replace(/[^0-9]/g, "").slice(0, 3)}`;
      [{ id: e[`s${k}`] }] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${"Recorrido " + e[k]}, ${e[k]}) returning id`;
      await plazosDePrueba(sql, e[`s${k}`]);
    }
    e.dg = await cuenta("Dirección general RR", "direccion", e.sX, true);
    e.otro = await cuenta("Dirección general sin acceso RR", "direccion", e.sX, true);
    e.parcial = await cuenta("Dirección general parcial RR", "direccion", e.sX, true);
    e.dirX = await cuenta("Dirección de la sucursal RR", "direccion", e.sX);
    e.enc = await cuenta("Encargado RR", "encargado", e.sX);
    e.caja = await cuenta("Recepción caja RR", "recepcion", e.sX);
    e.rec = await cuenta("Recepción anticipo RR", "recepcion", e.sX);
    const g = await hacer({ accion: "crear_grupo", tipo: "operativo", nombre: "Remuneraciones ficticias" });
    c.cuenta = await hacer({ accion: "crear_cuenta", destino: g, nombre: "Sueldos ficticios" });
    const sub = await hacer({ accion: "crear_subcuenta", destino: c.cuenta, nombre: "Nómina ficticia" });
    [{ id: e.cuenta }] = await sql<{ id: string }[]>`select id from catalogo_cuenta where codigo = ${c.cuenta}`;
    [{ clave: e.cat }] = await sql<{ clave: string }[]>`select clave from categoria_gasto where codigo = ${sub}`;
    // Egresos registrados antes de la restricción.
    const pagado = async (concepto: string, pagaId = "") => {
      const r = await registrarGastoPagado(sql, e.dg, e.X, {
        concepto, categoria: e.cat, importe: "80", proveedor: "", nota: "", pagaId, origen: "dinero_personal", pagadoPor: e.dg, pagadoEl: hoy(), turno: "",
        aQuien: "", cuenta: "", referencia: "", motivoPagado: "Prueba ficticia: urgente", tipo: "ticket", folio: "", motivoSin: "", envio: randomUUID(),
      }, PRUEBAS);
      if (!r.ok) throw new Error(r.error);
      return r.clave;
    };
    c.propio = await pagado("Nómina ficticia de la sucursal");
    c.otraPaga = await pagado("Nómina ficticia que paga otra sucursal", e.sY);
    const t = await abrirTurno(sql, e.caja, e.X, { bolsa: "1000.00", cajon: "0.00" }, PRUEBAS);
    if (!t.ok) throw new Error(t.error);
    const s = await solicitarGasto(sql, e.enc, e.X, { concepto: "Nómina ficticia en anticipo", categoria: e.cat, importe: "100", proveedor: "Proveedor secreto", nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
    if (!s.ok) throw new Error(s.error);
    c.anticipo = s.clave;
    expect(await decidirGasto(sql, e.dg, e.X, { clave: c.anticipo, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
    expect(await entregarAnticipo(sql, e.caja, e.X, { clave: c.anticipo, version: 1, lugar: "bolsa_visitas", recibe: e.rec }, PRUEBAS)).toEqual({ ok: true });
  });
  afterAll(async () => cerrar?.());

  it("1. otorgamiento expreso: nadie lo tiene por perfil; Dirección general lo da eligiendo cuenta y sucursales; sin marca no cambia nada", async () => {
    for (const u of [e.dg, e.otro, e.parcial]) expect(await accesosRestringidosDe(sql, u, true)).toEqual([]);
    const dar = (sucursales: string[] | null): CambioAcceso => ({
      tipo: "acceso_restringido", cuentas: { todas: false, ids: [e.cuenta] }, alcance: sucursales ? { todas: false, sucursales } : { todas: true }, hasta: "", motivo: MOTIVO,
    });
    expect(await aplicarCambio(sql, e.dirX, e.dirX, dar(null), PRUEBAS)).toMatchObject({ ok: false });
    expect(await aplicarCambio(sql, e.dg, e.dg, dar(null), PRUEBAS)).toEqual({ ok: true });
    expect(await aplicarCambio(sql, e.dg, e.parcial, dar([e.sX]), PRUEBAS)).toEqual({ ok: true });
    // Sin marca, todos ven lo mismo.
    expect((await lista(e.otro)).sort()).toEqual((await lista(e.dg)).sort());
  });

  it("2. restricción: solo Dirección general, con vista previa (gastos, personas con acceso, obligaciones), motivo e historial", async () => {
    expect(await previa(e.dirX, { accion: "restringir", destino: c.cuenta })).toEqual({ ok: false, error: "sin_permiso" });
    expect(await previa(e.dg, { accion: "restringir", destino: "00.01" })).toEqual({ ok: false, error: "prueba" });
    expect(await previa(e.dg, { accion: "restringir", destino: `${c.cuenta}.01` })).toEqual({ ok: false, error: "destino" });
    expect(await previa(e.dg, { accion: "restringir", destino: c.cuenta, motivo: "x" })).toEqual({ ok: false, error: "motivo" });
    const v = await previa(e.dg, { accion: "restringir", destino: c.cuenta });
    if (!v.ok) throw new Error(v.error);
    expect(v.previa.restriccion).toMatchObject({ gastos: 3, obligaciones: 1, sinAccesoQuienMarca: false });
    // El orden alfabético depende de la intercalación de la base (en CI difiere de la local): se comparan como conjuntos.
    expect([...v.previa.restriccion!.conAcceso].sort()).toEqual(["Dirección general parcial RR · Recorrido " + e.X, "Dirección general RR · todas las sucursales"].sort());
    expect([...v.previa.restriccion!.sucursales].sort()).toEqual([`Recorrido ${e.X} (3)`, `Recorrido ${e.Y} (1)`].sort());
    // Dejan de verlos quienes hoy los consultan sin acceso (el parcial, en la sucursal que paga sin acceso); no quien lo tiene.
    expect(v.previa.restriccion!.cambianDeVista).toEqual(expect.arrayContaining(["Dirección general sin acceso RR", "Dirección de la sucursal RR", "Dirección general parcial RR"]));
    expect(v.previa.restriccion!.cambianDeVista).not.toContain("Dirección general RR");
    // A quien marca sin tener acceso, la vista previa le avisa que también dejará de verlos.
    const otroPrevia = await previa(e.otro, { accion: "restringir", destino: c.cuenta });
    expect(otroPrevia.ok && otroPrevia.previa.restriccion!.sinAccesoQuienMarca).toBe(true);
    expect(await sql`select 1 from catalogo_cuenta where restringida`).toHaveLength(0);
    expect(await confirmar(e.dg, { accion: "restringir", destino: c.cuenta }, c.cuenta)).toMatchObject({ ok: true, guardado: true });
    expect(await previa(e.dg, { accion: "restringir", destino: c.cuenta })).toEqual({ ok: false, error: "ya_restringida" });
    const p = (await pantallaCatalogo(sql, e.dg))!;
    expect(p.historial[0]).toMatchObject({ nivel: "cuenta", accion: "restringir", codigo: c.cuenta, motivo: MOTIVO, por: "Dirección general RR" });
    expect(p.grupos.flatMap((g) => g.cuentas).find((x) => x.codigo === c.cuenta)!.restringida).toBe(true);
  });

  it("3. ocultamiento: sin acceso no aparece en listas, detalle ni reporte; con acceso, sí", async () => {
    for (const k of [c.propio, c.otraPaga, c.anticipo]) {
      expect(await lista(e.otro)).not.toContain(k);
      expect(await detalleGasto(sql, e.otro, e.X, k)).toBeNull();
      expect(await lista(e.dg)).toContain(k);
    }
    const t = textoSinIdentificadores(await reporte(e.otro));
    expect(t).not.toMatch(/Nómina ficticia/);
    expect(textoSinIdentificadores(await reporte(e.dg))).toContain(c.propio);
  });

  it("4. acceso parcial: con acceso solo en la sucursal beneficiada no ve lo que paga otra", async () => {
    expect(await lista(e.parcial)).toEqual(expect.arrayContaining([c.propio, c.anticipo]));
    expect(await lista(e.parcial)).not.toContain(c.otraPaga);
    expect(await detalleGasto(sql, e.parcial, e.X, c.otraPaga)).toBeNull();
  });

  it("5. revocación: lo abierto antes ya no se consulta después", async () => {
    expect(await detalleGasto(sql, e.parcial, e.X, c.propio)).not.toBeNull();
    const [a] = await accesosRestringidosDe(sql, e.parcial, true);
    expect(await aplicarCambio(sql, e.dg, e.parcial, { tipo: "quitar_acceso_restringido", id: a.id, motivo: MOTIVO }, PRUEBAS)).toEqual({ ok: true });
    expect(await detalleGasto(sql, e.parcial, e.X, c.propio)).toBeNull();
    expect(await lista(e.parcial)).not.toContain(c.propio);
  });

  it("6. obligaciones existentes y excedente: quien tiene acceso ve desde la declaración que se pagaron $170; nada se cuenta dos veces", async () => {
    const [o] = await misObligaciones(sql, e.rec);
    expect(o).toMatchObject({ paso: "confirmar_recepcion", importe: "100.00" });
    expect(await confirmarRecepcionObligacion(sql, e.rec, o.referencia, PRUEBAS)).toEqual({ ok: true });
    expect(await comprobarObligacion(sql, e.rec, o.referencia,
      { gastado: "170", pagadoEl: hoy(), aQuien: "", envio: randomUUID(), cubrio: "70.00", tipo: "nota", folio: "", motivoSin: "" }, PRUEBAS))
      .toEqual({ ok: true, cambio: "0.00", excedente: "70.00" });
    const [{ clave: ex }] = await sql<{ clave: string }[]>`select g.clave from gasto g join gasto r on r.id = g.compra_de where r.clave = ${c.anticipo}`;
    // Quien tiene acceso: el detalle y el reporte muestran $170 pagados al proveedor (100 con el anticipo y 70 declarados
    // con dinero personal), aunque los 70 sigan por autorizar.
    const d = (await detalleGasto(sql, e.dg, e.X, c.anticipo))!;
    expect(d.anticipo!.comprobado).toMatchObject({ gastado: "170.00", excedente: "70.00", excedenteClave: ex });
    const total = async () => {
      const r = (await reporte(e.dg))!;
      const a = r.anticipos.find((x) => x.clave === c.anticipo)!;
      const filas = r.filas.filter((f) => f.clave === c.anticipo || f.clave === ex);
      return { a, gastos: filas.map((f) => [f.clave, f.importe]), porAutorizar: r.aparteDetalle.filter((x) => x.clave === ex).map((x) => [x.tipo, x.importe]) };
    };
    const t1 = await total();
    expect(t1.a.comprobado).toMatchObject({ gastado: "170.00", pagadoConAnticipo: "100.00" });
    expect(t1.a.excedente).toMatchObject({ clave: ex, importe: "70.00", estado: "Por autorizar · declarado: lo cubrió con dinero personal quien recibió el anticipo" });
    // El total gastado ya incluye los $170 una vez: $100 del anticipo y $70 declarados (no se repiten «aparte»).
    expect(t1.gastos.sort()).toEqual([[c.anticipo, "100.00"], [ex, "70.00"]].sort());
    expect(t1.porAutorizar).toEqual([]);
    expect((await detalleGasto(sql, e.dg, e.X, ex))!.gasto.autorizacionPrevia).toBe("pendiente");
    // La autorización posterior nunca se presenta como previa.
    expect(await decidirGasto(sql, e.dg, e.X, { clave: ex, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS)).toEqual({ ok: true });
    expect((await detalleGasto(sql, e.dg, e.X, ex))!.gasto.autorizacionPrevia).toBe("sin_autorizacion_previa");
    const t2 = await total();
    expect(t2.a.excedente!.estado).toBe("Autorizado después del pago (no es autorización previa) · falta que registre el pago con dinero personal");
    expect(t2.gastos.sort()).toEqual([[c.anticipo, "100.00"], [ex, "70.00"]].sort());
    expect(await registrarExcedenteObligacion(sql, e.rec, o.referencia, PRUEBAS)).toEqual({ ok: true });
    const t3 = await total();
    expect(t3.gastos.sort()).toEqual([[c.anticipo, "100.00"], [ex, "70.00"]].sort());
    expect(t3.porAutorizar).toEqual([]);
    expect(t3.a.excedente!.estado).toBe("Autorizado después del pago (no es autorización previa)");
    expect((await detalleGasto(sql, e.dg, e.X, ex))!.gasto.autorizacionPrevia).toBe("sin_autorizacion_previa");
  });

  it("7. retiro de la restricción: vista previa, confirmación expresa, motivo e historial; todo vuelve a verse sin cambiar registros", async () => {
    expect(await previa(e.dg, { accion: "quitar_restriccion", destino: "00.01" })).toEqual({ ok: false, error: "prueba" });
    const v = await previa(e.dg, { accion: "quitar_restriccion", destino: c.cuenta });
    if (!v.ok) throw new Error(v.error);
    expect(v.previa.restriccion).toMatchObject({ gastos: 4, conAcceso: ["Dirección general RR · todas las sucursales"] });
    expect(v.previa.restriccion!.cambianDeVista).toEqual(expect.arrayContaining(["Dirección general sin acceso RR", "Dirección general parcial RR"]));
    expect(await confirmar(e.dirX, { accion: "quitar_restriccion", destino: c.cuenta, confirmarQuitar: true }, c.cuenta)).toEqual({ ok: false, error: "sin_permiso" });
    expect(await confirmar(e.dg, { accion: "quitar_restriccion", destino: c.cuenta }, c.cuenta)).toMatchObject({ ok: false, error: "confirmar_quitar" });
    expect(await sql`select 1 from catalogo_cuenta where restringida`).toHaveLength(1);
    const antes = await sql`select id, version, categoria, importe from gasto_version order by gasto_id, version`;
    expect(await confirmar(e.dg, { accion: "quitar_restriccion", destino: c.cuenta, confirmarQuitar: true }, c.cuenta)).toMatchObject({ ok: true, guardado: true });
    expect(await sql`select id, version, categoria, importe from gasto_version order by gasto_id, version`).toEqual(antes);
    for (const k of [c.propio, c.otraPaga, c.anticipo]) expect(await lista(e.otro)).toContain(k);
    expect(await misObligaciones(sql, e.rec)).toEqual([]);
    const h = (await pantallaCatalogo(sql, e.dg))!.historial.filter((x) => x.codigo === c.cuenta).map((x) => x.accion);
    expect(h).toEqual(["quitar_restriccion", "restringir", "crear"]);
  });
});

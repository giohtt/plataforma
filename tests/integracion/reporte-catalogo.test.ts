import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { inflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bloquesDeSucursales, excelCatalogo, pdfCatalogo } from "@/lib/archivo-catalogo";
import { cambiarCatalogo } from "@/lib/catalogo-egresos";
import { decidirGasto, registrarPago, solicitarGasto } from "@/lib/gastos";
import { prepararDescargaCatalogo, reporteCatalogo, NOTA_CONTEO_CATALOGO, NOTA_SUBTOTALES, type Nodo, type ReporteCatalogo } from "@/lib/reporte-catalogo";
import { reporteGastos } from "@/lib/reporte-gastos";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";
import { plazosDePrueba } from "./plazos-prueba";

/**
 * Reporte por tipo, grupo, cuenta y subcuenta (PR 7; acordado el 21 dic 2026, 18:23; solo datos ficticios).
 */
const PRUEBAS = { entorno: "pruebas" as const };
const D = "@prueba.fitnessland.invalid";
const MOTIVO = "Prueba ficticia del reporte por catálogo";
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
const espera = () => new Promise((r) => setTimeout(r, 25));
function textoPdf(b: Buffer) {
  const crudo = b.toString("latin1");
  const partes: string[] = [];
  for (const m of crudo.matchAll(/\/Length (\d+)[^>]*>>\s*stream\r?\n/g)) {
    const datos = crudo.slice(m.index! + m[0].length, m.index! + m[0].length + Number(m[1]));
    let flujo: string;
    try { flujo = inflateSync(Buffer.from(datos, "latin1")).toString("latin1"); } catch { flujo = datos; }
    for (const t of flujo.matchAll(/<([0-9A-Fa-f]+)> Tj/g)) partes.push(new TextDecoder("windows-1252").decode(Buffer.from(t[1], "hex")));
  }
  return partes.join(" ").replace(/\s+/g, " ");
}
const buscar = (r: ReporteCatalogo, codigo: string): Nodo | undefined => {
  const v = (n: Nodo): Nodo | undefined => n.codigo === codigo ? n : n.hijos.map(v).find(Boolean);
  return r.tipos.map(v).find(Boolean);
};

describe.skipIf(!URL_ADMIN)("reporte por catálogo", () => {
  let sql: postgres.Sql;
  let cerrar: () => Promise<void>;
  const e: Record<string, string> = {};
  const suc: { id: string; codigo: string }[] = [];
  const usuario = async (nombre: string, asignaciones: [string, string][], general = false) => {
    const [x] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values (${nombre}, ${`rc-${randomUUID().slice(0, 8)}${D}`}, true) returning id`;
    for (const [rol, s] of asignaciones) await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${x.id}, ${rol}, ${s}, 'Prueba')`;
    if (general) {
      await sql`insert into alcance_general (usuario_id, rol, motivo) values (${x.id}, 'direccion', 'Prueba')`;
      await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, sin_limite, motivo) values (${x.id}, 'autorizacion.gasto', true, true, 'Prueba')`;
      await sql`insert into facultad_otorgada (usuario_id, permiso, todas_las_sucursales, motivo) values (${x.id}, 'reporte.gastos_descargar', true, 'Prueba')`;
    }
    return x.id;
  };
  const catalogo = async (p: { accion: string; destino?: string; nombre?: string; tipo?: string }) => {
    const base = { destino: "", nombre: "", tipo: "", motivo: MOTIVO, ...p };
    const v = await cambiarCatalogo(sql, e.dg, { ...base, codigoEsperado: "", confirmar: false }, PRUEBAS);
    if (!v.ok) throw new Error(v.error);
    const r = await cambiarCatalogo(sql, e.dg, { ...base, codigoEsperado: v.previa.codigo, nombreEsperado: v.previa.nombreNuevo ?? "", confirmar: true }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    return r.previa.codigo;
  };
  const clave = async (codigo: string) => (await sql<{ clave: string }[]>`select clave from categoria_gasto where codigo = ${codigo}`)[0].clave;
  /** Solicita, autoriza y paga por transferencia (Administración de esa sucursal). */
  const gasto = async (s: { codigo: string }, partidas: [string, string][], quien = e.dg) => {
    const r = await solicitarGasto(sql, quien, s.codigo, { concepto: "Compra ficticia del reporte", categoria: partidas[0][0], importe: partidas[0][1],
      proveedor: `Proveedor ${randomUUID().slice(0, 6)}`, nota: "", pagaId: "", compraDe: "", envio: randomUUID(),
      partidas: partidas.length > 1 ? partidas.map(([categoria, importe]) => ({ categoria, importe })) : undefined }, PRUEBAS);
    if (!r.ok) throw new Error(r.error);
    const d = await decidirGasto(sql, e.dg, s.codigo, { clave: r.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS);
    if (!d.ok) throw new Error(d.error);
    const total = partidas.reduce((n, [, i]) => n + Number(i), 0).toFixed(2);
    const p = await registrarPago(sql, e.dg, s.codigo, { clave: r.clave, version: 1, origen: "transferencia", importe: total, aQuien: "", pagadoEl: hoy(), cuenta: "Cuenta ficticia",
      referencia: `TRF-${randomUUID().slice(0, 6)}`, tipo: "ticket", folio: "", motivoSin: "",
      desglose: partidas.length > 1 ? { lineas: partidas.map(([, importe], i) => ({ partida: i + 1, importe })), confirmo: true } : undefined }, PRUEBAS);
    if (!p.ok) throw new Error(p.error);
    return r.clave;
  };
  const reporte = (u: string, sucursales: string[] | "todas", x: { corte?: string; vista?: string; sinMovimiento?: boolean } = {}) =>
    reporteCatalogo(sql, u, { sucursales, desde: hoy(), hasta: hoy(), ...x });

  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 3 }));
    await cargarDatosPrueba(sql, PRUEBAS);
    for (let i = 0; i < 7; i++) {
      const codigo = `R${i}${randomUUID().replace(/[^0-9]/g, "").slice(0, 2)}`;
      const [{ id }] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${`Catálogo ${i + 1}`}, ${codigo}) returning id`;
      await plazosDePrueba(sql, id);
      suc.push({ id, codigo });
    }
    e.dg = await usuario("Dirección general RC", [["direccion", suc[0].id]], true);
    // Administración consulta las sucursales 1 y 2, pero solo descarga en la 1; no tiene acceso a lo restringido.
    e.adm = await usuario("Administración RC", [["administracion", suc[0].id], ["administracion", suc[1].id]]);
    await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, otorgada_por, motivo) values (${e.adm}, 'reporte.gastos_descargar', ${suc[0].id}, ${e.dg}, 'Prueba')`;
    await sql`insert into acceso_restringido (usuario_id, todas_las_cuentas, todas_las_sucursales, otorgado_por, motivo) values (${e.dg}, true, true, ${e.dg}, ${MOTIVO})`;
    const g = await catalogo({ accion: "crear_grupo", tipo: "operativo", nombre: "Operación ficticia" });
    e.limpieza = await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Limpieza ficticia" });
    e.utensilios = await catalogo({ accion: "crear_subcuenta", destino: e.limpieza, nombre: "Utensilios" });
    e.jabon = await catalogo({ accion: "crear_subcuenta", destino: e.limpieza, nombre: "Jabón ficticio" });
    e.sinUso = await catalogo({ accion: "crear_subcuenta", destino: e.limpieza, nombre: "Escobas ficticias" });
    const pap = await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Papelería ficticia" });
    e.hojas = await catalogo({ accion: "crear_subcuenta", destino: pap, nombre: "Hojas ficticias" });
    const eq = await catalogo({ accion: "crear_grupo", tipo: "equipo_obras", nombre: "Equipo ficticio" });
    e.aparatos = await catalogo({ accion: "crear_subcuenta", destino: await catalogo({ accion: "crear_cuenta", destino: eq, nombre: "Aparatos ficticios" }), nombre: "Caminadoras ficticias" });
    e.rem = await catalogo({ accion: "crear_cuenta", destino: g, nombre: "Remuneraciones ficticias" });
    e.sueldos = await catalogo({ accion: "crear_subcuenta", destino: e.rem, nombre: "Sueldos ficticios" });
    e.bonos = await catalogo({ accion: "crear_subcuenta", destino: e.rem, nombre: "Bonos ficticios" });
    await catalogo({ accion: "restringir", destino: e.rem });
    for (const k of ["utensilios", "jabon", "hojas", "aparatos", "sueldos", "bonos"]) e[`c_${k}`] = await clave(e[k]);
  });
  afterAll(async () => cerrar?.());

  it("niveles por código con subtotales que agrupan; el total sale una vez de las partidas y coincide con el reporte de gastos", async () => {
    await gasto(suc[0], [[e.c_utensilios, "500"], [e.c_hojas, "300"]]);
    await gasto(suc[0], [[e.c_jabon, "120"]]);
    await gasto(suc[1], [[e.c_utensilios, "200"]]);
    await gasto(suc[1], [[e.c_aparatos, "1500"]]);
    await gasto(suc[0], [[e.c_sueldos, "700"], [e.c_bonos, "300"]]);
    const r = (await reporte(e.dg, [suc[0].codigo, suc[1].codigo]))!;
    expect(r.sucursales.map((s) => s.codigo)).toEqual([suc[0].codigo, suc[1].codigo]);
    expect(r.total).toEqual({ porSucursal: { [suc[0].codigo]: "1920.00", [suc[1].codigo]: "1700.00" }, total: "3620.00", gastos: 5 });
    expect(r.tipos.map((t) => t.codigo)).toEqual(["operativo", "equipo_obras"]);
    expect(buscar(r, e.limpieza)).toMatchObject({ nivel: "cuenta", total: "820.00", gastos: 3, porSucursal: { [suc[0].codigo]: "620.00", [suc[1].codigo]: "200.00" } });
    expect(buscar(r, e.utensilios)).toMatchObject({ nombres: ["Utensilios"], total: "700.00", gastos: 2 });
    expect(r.tipos[1]).toMatchObject({ nombres: ["Compras de equipo y obras"], total: "1500.00" });
    // Un gasto con dos partidas cuenta en cada subcuenta, pero una sola vez en su cuenta, su grupo y el total.
    expect(buscar(r, e.utensilios.slice(0, 2))!.gastos).toBe(5 - 1);
    // Los subtotales no se suman para el total: el total viene de las filas del reporte de gastos.
    const g0 = (await reporteGastos(sql, e.dg, { codigo: suc[0].codigo, desde: hoy(), hasta: hoy() }))!;
    const g1 = (await reporteGastos(sql, e.dg, { codigo: suc[1].codigo, desde: hoy(), hasta: hoy() }))!;
    expect([g0.total.importe, g1.total.importe]).toEqual(["1920.00", "1700.00"]);
    // Una, varias o todas: misma cifra por sucursal.
    expect((await reporte(e.dg, [suc[1].codigo]))!.total.total).toBe("1700.00");
    const todas = (await reporte(e.dg, "todas"))!;
    const enLaBase = (await sql<{ n: number }[]>`select count(*)::int as n from sucursal`)[0].n;
    expect(todas.sucursales).toHaveLength(enLaBase);
    expect(todas.total.total).toBe("3620.00");
  });

  it("acceso restringido: quien no tiene acceso no ve esas partidas ni sus cuentas, aun con «sin movimiento»", async () => {
    const r = (await reporte(e.adm, [suc[0].codigo, suc[1].codigo], { sinMovimiento: true }))!;
    expect(r.total.total).toBe("2620.00");
    expect(buscar(r, e.rem)).toBeUndefined();
    expect(buscar(r, e.sueldos)).toBeUndefined();
    expect(r.detalle.some((l) => l.codigo === e.sueldos)).toBe(false);
    expect(buscar((await reporte(e.dg, [suc[0].codigo], { sinMovimiento: true }))!, e.rem)).toMatchObject({ total: "1000.00" });
    // No consulta la sucursal 3: no aparece aunque la pida.
    expect((await reporte(e.adm, [suc[0].codigo, suc[2].codigo]))!.sucursales.map((s) => s.codigo)).toEqual([suc[0].codigo]);
  });

  it("sin movimiento: por omisión, solo lo que tuvo gasto; con la opción, lo demás que existía al corte", async () => {
    const antes = new Date();
    await espera();
    const nueva = await catalogo({ accion: "crear_subcuenta", destino: e.limpieza, nombre: "Trapeadores ficticios" });
    expect(buscar((await reporte(e.dg, [suc[0].codigo]))!, e.sinUso)).toBeUndefined();
    const con = (await reporte(e.dg, [suc[0].codigo], { sinMovimiento: true }))!;
    expect(buscar(con, e.sinUso)).toMatchObject({ nombres: ["Escobas ficticias"], total: "0.00", gastos: 0 });
    expect(buscar(con, nueva)).toBeDefined();
    // Al corte anterior, la subcuenta creada después no existía.
    expect(buscar((await reporte(e.dg, [suc[0].codigo], { sinMovimiento: true, corte: antes.toISOString() }))!, nueva)).toBeUndefined();
    expect(con.total.total).toBe("1920.00");
  });

  it("renombres: la vista histórica agrupa por código con los nombres de los movimientos; un renombre posterior al corte no la cambia", async () => {
    await catalogo({ accion: "renombrar", destino: e.utensilios, nombre: "Utensilios de limpieza" });
    await gasto(suc[0], [[e.c_utensilios, "50"]]);
    await espera();
    const corte = new Date();
    await espera();
    const h1 = (await reporte(e.dg, [suc[0].codigo], { corte: corte.toISOString() }))!;
    const n1 = buscar(h1, e.utensilios)!;
    expect(n1.nombres.sort()).toEqual(["Utensilios", "Utensilios de limpieza"]);
    expect(n1).toMatchObject({ cambioNombre: true, total: "550.00", gastos: 2 });
    expect(h1.detalle.filter((l) => l.codigo === e.utensilios).map((l) => l.ruta).sort())
      .toEqual(["Operación ficticia › Limpieza ficticia › Utensilios", "Operación ficticia › Limpieza ficticia › Utensilios de limpieza"]);
    // Renombre después del corte: la vista histórica y sus archivos no cambian; «de hoy» usa el nombre actual.
    await catalogo({ accion: "renombrar", destino: e.utensilios, nombre: "Utensilios nuevos" });
    await catalogo({ accion: "renombrar", destino: e.sinUso, nombre: "Escobas renombradas" });
    const h2 = (await reporte(e.dg, [suc[0].codigo], { corte: corte.toISOString(), sinMovimiento: true }))!;
    expect(buscar(h2, e.utensilios)!.nombres.sort()).toEqual(["Utensilios", "Utensilios de limpieza"]);
    expect(buscar(h2, e.sinUso)!.nombres).toEqual(["Escobas ficticias"]);
    const hoyV = (await reporte(e.dg, [suc[0].codigo], { corte: corte.toISOString(), vista: "hoy", sinMovimiento: true }))!;
    expect(buscar(hoyV, e.utensilios)).toMatchObject({ nombres: ["Utensilios nuevos"], cambioNombre: false, total: "550.00" });
    expect(buscar(hoyV, e.sinUso)!.nombres).toEqual(["Escobas renombradas"]);
    expect(hoyV.detalle.find((l) => l.codigo === e.utensilios)!.nota).toMatch(new RegExp(`^Al corte: «${e.utensilios.replaceAll(".", "\\.")} · Operación ficticia › Limpieza ficticia › Utensilios`));
    expect(hoyV.total).toEqual(h2.total);
    for (const vista of ["historica", "hoy"]) {
      const d = await prepararDescargaCatalogo(sql, e.dg, { sucursales: [suc[0].codigo], desde: hoy(), hasta: hoy(), corte: corte.toISOString(), vista, formato: "pdf" }, PRUEBAS);
      if (!d.ok) throw new Error(d.error);
      const pdf = textoPdf(await pdfCatalogo(d.archivo));
      const libro = new (await import("exceljs")).default.Workbook();
      await libro.xlsx.load((await excelCatalogo({ ...d.archivo, formato: "xlsx" })) as unknown as ArrayBuffer);
      const celdas: string[] = [];
      libro.eachSheet((h) => h.eachRow((f) => (f.values as unknown[]).slice(1).forEach((x) => celdas.push(String(x ?? "")))));
      const texto = celdas.join(" | ");
      if (vista === "historica") {
        for (const t of [pdf, texto]) {
          expect(t).toContain("Utensilios / Utensilios de limpieza (cambió de nombre)".replace("Utensilios / Utensilios de limpieza", buscar(h2, e.utensilios)!.nombres.join(" / ")));
          expect(t).not.toContain("Utensilios nuevos");
        }
        expect(pdf).toContain("Clasificación con que se registró (histórica)");
      } else {
        for (const t of [pdf, texto]) expect(t).toContain("Utensilios nuevos");
        expect(pdf).toContain("Movimientos al corte, presentados con la clasificación actual");
      }
    }
  });

  it("pantalla, Excel y PDF coinciden; las descargas solo incluyen sucursales con permiso; el PDF va en bloques sin repetir el total", async () => {
    const pedido = { sucursales: [suc[0].codigo, suc[1].codigo], desde: hoy(), hasta: hoy() };
    const pantalla = (await reporte(e.adm, pedido.sucursales))!;
    const d = await prepararDescargaCatalogo(sql, e.adm, { ...pedido, formato: "xlsx" }, PRUEBAS);
    if (!d.ok) throw new Error(d.error);
    // Administración descarga solo donde tiene el permiso (sucursal 1); la 2 queda anotada como excluida.
    expect(d.archivo.reporte.sucursales.map((s) => s.codigo)).toEqual([suc[0].codigo]);
    expect(d.archivo.excluidas).toEqual(["Catálogo 2"]);
    expect(d.archivo.reporte.total.total).toBe(pantalla.total.porSucursal[suc[0].codigo]);
    expect(await prepararDescargaCatalogo(sql, e.adm, { ...pedido, sucursales: [suc[1].codigo], formato: "xlsx" }, PRUEBAS)).toEqual({ ok: false, error: "sin_descarga" });
    // Dirección general: pantalla, Excel y PDF con el mismo total y los mismos subtotales.
    const r = (await reporte(e.dg, "todas"))!;
    const x = await prepararDescargaCatalogo(sql, e.dg, { sucursales: "todas", desde: hoy(), hasta: hoy(), formato: "pdf" }, PRUEBAS);
    if (!x.ok) throw new Error(x.error);
    expect(x.archivo.reporte.total).toEqual(r.total);
    const libro = new (await import("exceljs")).default.Workbook();
    await libro.xlsx.load((await excelCatalogo({ ...x.archivo, formato: "xlsx" })) as unknown as ArrayBuffer);
    const filas: unknown[][] = [];
    libro.getWorksheet("Por catálogo")!.eachRow((f) => filas.push((f.values as unknown[]).slice(1)));
    const totalExcel = filas.find((f) => String(f[2]).startsWith("Total gastado"))!;
    const k = r.sucursales.length;
    expect(k).toBeGreaterThan(10);
    expect(totalExcel.slice(3, 3 + k).map(Number).reduce((a, b) => a + b, 0)).toBe(Number(r.total.total));
    expect(Number(totalExcel[3 + k])).toBe(Number(r.total.total));
    expect(filas.some((f) => String(f).includes(NOTA_SUBTOTALES))).toBe(true);
    const pdf = textoPdf(await pdfCatalogo(x.archivo));
    const bloques = bloquesDeSucursales(r.sucursales.map((s) => s.codigo));
    expect(bloques.map((b) => b.codigos.length)).toEqual([...Array(Math.floor(k / 5)).fill(5), ...(k % 5 ? [k % 5] : [])]);
    expect(bloques.filter((b) => b.ultimo)).toHaveLength(1);
    expect(pdf).toContain(`sucursales 1 a 5 de ${k}: ${r.sucursales.slice(0, 5).map((s) => s.codigo).join(", ")} · el total va en el último bloque`);
    const ultimo = bloques[bloques.length - 1];
    expect(pdf).toContain(`sucursales ${ultimo.desde} a ${ultimo.hasta} de ${k}: ${ultimo.codigos.join(", ")} · con el total`);
    expect(pdf.split(" Total Gastos ").length - 1).toBe(1);
    expect(pdf).toContain(NOTA_CONTEO_CATALOGO);
    expect(pdf).toContain(`$${Number(r.total.total).toLocaleString("en-US", { minimumFractionDigits: 2 })}`);
  });

  it("Excel y PDF conservan «Mostrar también cuentas sin movimiento» y respetan acceso restringido aun en ceros", async () => {
    const codigosEn = async (u: string, sinMovimiento: boolean) => {
      const d = await prepararDescargaCatalogo(sql, u, { sucursales: [suc[0].codigo], desde: hoy(), hasta: hoy(), sinMovimiento, formato: "xlsx" }, PRUEBAS);
      if (!d.ok) throw new Error(d.error);
      expect(d.archivo.reporte.sinMovimiento).toBe(sinMovimiento);
      const libro = new (await import("exceljs")).default.Workbook();
      await libro.xlsx.load((await excelCatalogo(d.archivo)) as unknown as ArrayBuffer);
      const codigos: string[] = [];
      libro.getWorksheet("Por catálogo")!.eachRow((f) => codigos.push(String((f.values as unknown[])[2] ?? "")));
      return { codigos, pdf: textoPdf(await pdfCatalogo({ ...d.archivo, formato: "pdf" })), pantalla: (await reporte(u, [suc[0].codigo], { sinMovimiento }))! };
    };
    // Una subcuenta restringida sin gastos: solo la ve en ceros quien tiene acceso.
    const sinGastos = await catalogo({ accion: "crear_subcuenta", destino: e.rem, nombre: "Aguinaldo ficticio" });
    const sin = await codigosEn(e.adm, false);
    expect(sin.codigos).not.toContain(e.sinUso);
    const con = await codigosEn(e.adm, true);
    for (const t of [con.codigos.join(" "), con.pdf]) expect(t).toContain(e.sinUso);
    for (const c of [e.rem, e.sueldos, sinGastos]) {
      expect(con.codigos).not.toContain(c);
      expect(con.pdf).not.toContain(c);
      expect(buscar(con.pantalla, c)).toBeUndefined();
    }
    const dg = await codigosEn(e.dg, true);
    for (const c of [e.rem, e.sueldos, sinGastos, e.sinUso]) expect(dg.codigos).toContain(c);
    expect(buscar(dg.pantalla, sinGastos)).toMatchObject({ total: "0.00", gastos: 0 });
    // La opción no cambia el total.
    expect(con.pantalla.total).toEqual(sin.pantalla.total);
  });
});

import type postgres from "postgres";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cambiarCatalogo, pantallaCatalogo } from "@/lib/catalogo-egresos";
import { corregirGasto, detalleGasto, pantallaGastos, registrarGastoPagado, solicitarGasto } from "@/lib/gastos";
import { prepararDescargaGastos } from "@/lib/reporte-gastos";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";

/**
 * Catálogo de egresos, pantalla de Dirección general (decisión 9, acordada el 7 dic 2026; solo datos ficticios):
 * crear, renombrar y desactivar con vista previa, motivo e historial; códigos que asigna la plataforma; renombrar no
 * reescribe lo registrado; desactivar impide nuevas selecciones sin tocar lo registrado; las de prueba no se tocan.
 */
let sql: postgres.Sql;
let cerrar: () => Promise<void>;
const PRUEBAS = { entorno: "pruebas" as const };
const D = "@prueba.fitnessland.invalid";
let general: string, dirTen: string, rec: string;
const MOTIVO = "Prueba ficticia del catálogo";

type Pedido = { accion: string; destino?: string; nombre?: string; tipo?: string; motivo?: string };
const previa = (u: string, p: Pedido) => cambiarCatalogo(sql, u, { destino: "", nombre: "", tipo: "", motivo: MOTIVO, codigoEsperado: "", ...p, confirmar: false }, PRUEBAS);
/** Vista previa y confirmación, como en la pantalla. Devuelve el código asignado. */
async function hacer(u: string, p: Pedido) {
  const v = await previa(u, p);
  if (!v.ok) throw new Error(v.error);
  const r = await cambiarCatalogo(sql, u, { destino: "", nombre: "", tipo: "", motivo: MOTIVO, ...p, codigoEsperado: v.previa.codigo, nombreEsperado: v.previa.nombreNuevo ?? "", confirmar: true }, PRUEBAS);
  if (!r.ok || !r.guardado) throw new Error(r.ok ? "sin guardar" : r.error);
  return r.previa.codigo;
}
async function cuentaCon(nombre: string, asignaciones: [string, string][], general = false) {
  const [x] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values (${nombre}, ${`cc-${randomUUID().slice(0, 8)}${D}`}, true) returning id`;
  for (const [rol, codigo] of asignaciones) await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) select ${x.id}, ${rol}, id, 'Prueba' from sucursal where codigo = ${codigo}`;
  if (general) await sql`insert into alcance_general (usuario_id, rol, motivo) values (${x.id}, 'direccion', 'Prueba')`;
  return x.id;
}
const solicitar = (categoria: string, concepto = "Compra ficticia") =>
  solicitarGasto(sql, rec, "TEN", { concepto, categoria, importe: "100", proveedor: `PRUEBA · ${randomUUID().slice(0, 6)}`, nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
/** Gasto ya pagado con dinero personal (aparece en el reporte con su categoría; no mueve caja). */
async function pagadoPersonal(categoria: string, concepto: string) {
  const [{ hoy }] = await sql<{ hoy: string }[]>`select to_char(now() at time zone 'America/Mexico_City', 'YYYY-MM-DD') as hoy`;
  const r = await registrarGastoPagado(sql, general, "TEN", {
    concepto, categoria, importe: "80", proveedor: `PRUEBA · ${randomUUID().slice(0, 6)}`, nota: "", pagaId: "", origen: "dinero_personal",
    pagadoPor: general, pagadoEl: hoy, turno: "", aQuien: "", cuenta: "", referencia: "",
    motivoPagado: "Prueba ficticia: no había quién autorizara", tipo: "ticket", folio: "A-1", motivoSin: "", envio: randomUUID(),
  }, PRUEBAS);
  if (!r.ok) throw new Error(r.error);
  return r.clave;
}
const claveDe = async (codigo: string) => (await sql<{ clave: string }[]>`select clave from categoria_gasto where codigo = ${codigo}`)[0].clave;

describe.skipIf(!URL_ADMIN)("catálogo de egresos: pantalla de Dirección general", () => {
  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 3 }));
    await cargarDatosPrueba(sql, PRUEBAS);
    general = await cuentaCon("Dirección general catálogo", [["direccion", "TEN"]], true);
    dirTen = await cuentaCon("Dirección Tenango catálogo", [["direccion", "TEN"]]);
    rec = await cuentaCon("Recepción catálogo", [["recepcion", "TEN"]]);
  });
  afterAll(async () => cerrar?.());

  it("solo Dirección con alcance general ve y cambia el catálogo; la base lo exige aunque se salte la pantalla", async () => {
    expect(await pantallaCatalogo(sql, dirTen)).toBeNull();
    expect(await pantallaCatalogo(sql, rec)).toBeNull();
    expect(await previa(dirTen, { accion: "crear_grupo", tipo: "operativo", nombre: "Operación" })).toEqual({ ok: false, error: "sin_permiso" });
    expect((await pantallaCatalogo(sql, general))!.grupos.map((g) => g.codigo)).toEqual(["00"]);
    await expect(sql`insert into catalogo_cambio (nivel, objeto, accion, codigo, nombre_nuevo, motivo, por)
                     values ('grupo', ${randomUUID()}, 'crear', '10', 'Operación', ${MOTIVO}, ${dirTen})`).rejects.toThrow("Solo Dirección con alcance general");
    await expect(sql`insert into catalogo_grupo (codigo, nombre, tipo, de_prueba) values ('10', 'Operación', 'operativo', false)`).rejects.toThrow("requiere a Dirección general");
    // Si la cuenta de Dirección general se desactiva, deja de poder cambiarlo.
    const inactiva = await cuentaCon("Dirección general inactiva", [], true);
    await sql`update usuario set activo = false where id = ${inactiva}`;
    expect(await previa(inactiva, { accion: "crear_grupo", tipo: "operativo", nombre: "Operación" })).toEqual({ ok: false, error: "sin_permiso" });
    // En producción no está disponible todavía.
    expect(await cambiarCatalogo(sql, general, { accion: "crear_grupo", destino: "", nombre: "Operación", tipo: "operativo", motivo: MOTIVO, codigoEsperado: "", confirmar: false }, { entorno: "produccion" }))
      .toEqual({ ok: false, error: "bloqueado_produccion" });
  });

  it("Encargado, y Administración con alcance general, no ven ni cambian el catálogo; la base los rechaza también", async () => {
    const encargado = await cuentaCon("Encargado Tenango catálogo", [["encargado", "TEN"]]);
    const admin = await cuentaCon("Administración general catálogo", [["administracion", "TEN"]]);
    await sql`insert into alcance_general (usuario_id, rol, motivo) values (${admin}, 'administracion', 'Prueba')`;
    for (const u of [encargado, admin]) {
      expect(await pantallaCatalogo(sql, u)).toBeNull();
      for (const p of [{ accion: "crear_grupo", tipo: "operativo", nombre: "Operación" }, { accion: "renombrar", destino: "00.01.01", nombre: "Otro" },
                       { accion: "desactivar", destino: "00" }, { accion: "reactivar", destino: "00" }]) {
        expect(await previa(u, p)).toEqual({ ok: false, error: "sin_permiso" });
        // Tampoco confirmando directamente, sin vista previa.
        expect(await cambiarCatalogo(sql, u, { destino: "", nombre: "", tipo: "", motivo: MOTIVO, codigoEsperado: "10", nombreEsperado: p.nombre ?? "", ...p, confirmar: true }, PRUEBAS))
          .toEqual({ ok: false, error: "sin_permiso" });
      }
      await expect(sql`insert into catalogo_cambio (nivel, objeto, accion, codigo, nombre_nuevo, motivo, por)
                       values ('grupo', ${randomUUID()}, 'crear', '10', 'Operación', ${MOTIVO}, ${u})`).rejects.toThrow("Solo Dirección con alcance general");
    }
    expect(await sql`select 1 from catalogo_grupo where codigo <> '00'`).toHaveLength(0);
    expect(await sql`select 1 from catalogo_cambio`).toHaveLength(0);
  });

  it("crea grupo, cuenta y subcuenta con el siguiente código libre de su bloque, con vista previa y motivo", async () => {
    expect(await previa(general, { accion: "crear_grupo", tipo: "operativo", nombre: "Operación", motivo: " no " })).toEqual({ ok: false, error: "motivo" });
    const v = await previa(general, { accion: "crear_grupo", tipo: "operativo", nombre: "  Operación   del gimnasio " });
    expect(v).toMatchObject({ ok: true, guardado: false, previa: { codigo: "10", nivel: "grupo", tipo: "operativo", nombreNuevo: "Operación del gimnasio", ruta: ["10 · Operación del gimnasio"] } });
    expect(await sql`select 1 from catalogo_grupo where codigo = '10'`).toHaveLength(0);
    expect(await hacer(general, { accion: "crear_grupo", tipo: "operativo", nombre: "Operación del gimnasio" })).toBe("10");
    expect(await hacer(general, { accion: "crear_grupo", tipo: "operativo", nombre: "Administración" })).toBe("11");
    expect(await hacer(general, { accion: "crear_grupo", tipo: "mercancia", nombre: "Productos para venta" })).toBe("60");
    expect(await hacer(general, { accion: "crear_grupo", tipo: "por_clasificar", nombre: "Excepciones" })).toBe("99");
    expect(await previa(general, { accion: "crear_grupo", tipo: "por_clasificar", nombre: "Otras excepciones" })).toEqual({ ok: false, error: "sin_codigos" });
    expect(await previa(general, { accion: "crear_grupo", tipo: "prueba", nombre: "Más pruebas" })).toEqual({ ok: false, error: "tipo" });
    expect(await previa(general, { accion: "crear_grupo", tipo: "operativo", nombre: "administración" })).toEqual({ ok: false, error: "nombre_repetido" });
    expect(await hacer(general, { accion: "crear_cuenta", destino: "10", nombre: "Limpieza e higiene" })).toBe("10.01");
    expect(await hacer(general, { accion: "crear_cuenta", destino: "10", nombre: "Agua potable" })).toBe("10.02");
    expect(await hacer(general, { accion: "crear_subcuenta", destino: "10.01", nombre: "Productos de limpieza" })).toBe("10.01.01");
    expect(await hacer(general, { accion: "crear_subcuenta", destino: "10.01", nombre: "Utensilios" })).toBe("10.01.02");
    // El mismo nombre se puede repetir en otra cuenta, no en la misma.
    expect(await hacer(general, { accion: "crear_subcuenta", destino: "10.02", nombre: "Utensilios" })).toBe("10.02.01");
    expect(await previa(general, { accion: "crear_subcuenta", destino: "10.01", nombre: "utensilios" })).toEqual({ ok: false, error: "nombre_repetido" });
    // Solo se registra en subcuentas; la nueva aparece para elegir.
    expect(await previa(general, { accion: "crear_subcuenta", destino: "10", nombre: "En el grupo" })).toEqual({ ok: false, error: "destino" });
    expect((await pantallaGastos(sql, rec, "TEN"))!.categorias.map((c) => c.nombre)).toContain("Productos de limpieza");
    expect((await solicitar(await claveDe("10.01.01"))).ok).toBe(true);
    const h = (await pantallaCatalogo(sql, general))!.historial;
    expect(h[0]).toMatchObject({ nivel: "subcuenta", accion: "crear", codigo: "10.02.01", nombreNuevo: "Utensilios", motivo: MOTIVO, por: "Dirección general catálogo" });
  });

  it("si el catálogo o lo escrito cambian después de la vista previa, se muestra la vista previa nueva sin guardar", async () => {
    const v = await previa(general, { accion: "crear_grupo", tipo: "operativo", nombre: "Personal" });
    if (!v.ok) throw new Error(v.error);
    await hacer(general, { accion: "crear_grupo", tipo: "operativo", nombre: "Instalaciones" });
    const r = await cambiarCatalogo(sql, general, { accion: "crear_grupo", destino: "", nombre: "Personal", tipo: "operativo", motivo: MOTIVO, codigoEsperado: v.previa.codigo, nombreEsperado: "Personal", confirmar: true }, PRUEBAS);
    expect(r).toMatchObject({ ok: false, error: "codigo_cambio", previa: { codigo: "13" } });
    const r2 = await cambiarCatalogo(sql, general, { accion: "crear_grupo", destino: "", nombre: "Personal y otros", tipo: "operativo", motivo: MOTIVO, codigoEsperado: "13", nombreEsperado: "Personal", confirmar: true }, PRUEBAS);
    expect(r2).toMatchObject({ ok: false, error: "codigo_cambio" });
    expect(await sql`select codigo from catalogo_grupo where nombre like 'Personal%'`).toHaveLength(0);
  });

  it("renombrar no reescribe lo registrado: el gasto anterior conserva el nombre con que se registró", async () => {
    const clave = await claveDe("10.01.02");
    const antes = { clave: await pagadoPersonal(clave, "Escobas ficticias") };
    expect(await previa(general, { accion: "renombrar", destino: "10.01.02", nombre: "Utensilios" })).toEqual({ ok: false, error: "sin_cambio" });
    const v = await previa(general, { accion: "renombrar", destino: "10.01.02", nombre: "Utensilios de limpieza" });
    expect(v).toMatchObject({ ok: true, previa: { nombreAnterior: "Utensilios", nombreNuevo: "Utensilios de limpieza", ruta: ["10 · Operación del gimnasio", "10.01 · Limpieza e higiene", "10.01.02 · Utensilios"] } });
    await hacer(general, { accion: "renombrar", destino: "10.01.02", nombre: "Utensilios de limpieza" });
    await hacer(general, { accion: "renombrar", destino: "10.01", nombre: "Limpieza" });
    const despues = { clave: await pagadoPersonal(clave, "Trapeadores ficticios") };
    expect((await detalleGasto(sql, general, "TEN", antes.clave))!.gasto.categoria).toBe("Utensilios");
    expect((await detalleGasto(sql, general, "TEN", despues.clave))!.gasto.categoria).toBe("Utensilios de limpieza");
    // El reporte y su descarga, igual.
    const [{ hoy }] = await sql<{ hoy: string }[]>`select to_char(now() at time zone 'America/Mexico_City', 'YYYY-MM-DD') as hoy`;
    await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, motivo)
              select ${general}, 'reporte.gastos_descargar', id, 'Prueba' from sucursal where codigo = 'TEN'`;
    const d = await prepararDescargaGastos(sql, general, { codigo: "TEN", desde: hoy, hasta: hoy, formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    if (!d.ok) throw new Error(d.error);
    const texto = JSON.stringify(d.archivo.reporte);
    expect(texto).toContain(`"clave":"${despues.clave}"`);
    const fila = (clave: string) => new RegExp(`"clave":"${clave}"[^}]*"categoria":"([^"]*)"`).exec(texto)?.[1];
    expect(fila(antes.clave)).toBe("Utensilios");
    expect(fila(despues.clave)).toBe("Utensilios de limpieza");
    // Los nombres de prueba no se tocan.
    expect(await previa(general, { accion: "renombrar", destino: "00.01.01", nombre: "Limpieza real" })).toEqual({ ok: false, error: "prueba" });
  });

  it("desactivar impide nuevas selecciones debajo; lo registrado se conserva; corregir pide una activa; no se reactiva", async () => {
    const clave = await claveDe("10.01.01");
    const pendiente = await solicitar(clave, "Cloro ficticio");
    if (!pendiente.ok) throw new Error(pendiente.error);
    const v = await previa(general, { accion: "desactivar", destino: "10.01" });
    expect(v).toMatchObject({ ok: true, previa: { codigo: "10.01", subcuentasAfectadas: 2 } });
    if (!v.ok) throw new Error(v.error);
    expect(v.previa.gastosRegistrados).toBeGreaterThanOrEqual(3);
    await hacer(general, { accion: "desactivar", destino: "10.01" });
    expect(await previa(general, { accion: "desactivar", destino: "10.01" })).toEqual({ ok: false, error: "ya_inactivo" });
    expect(await previa(general, { accion: "crear_subcuenta", destino: "10.01", nombre: "Nueva" })).toEqual({ ok: false, error: "inactivo" });
    const nombres = (await pantallaGastos(sql, rec, "TEN"))!.categorias.map((c) => c.nombre);
    expect(nombres).not.toContain("Productos de limpieza");
    expect(nombres).toContain("Utensilios"); // 10.02.01, en otra cuenta, sigue disponible
    expect(await solicitar(clave)).toEqual({ ok: false, error: "categoria" });
    // La solicitud pendiente conserva su subcuenta; corregirla pide una activa.
    expect((await detalleGasto(sql, rec, "TEN", pendiente.clave))!.gasto.categoria).toBe("Productos de limpieza");
    const campos = { concepto: "Cloro corregido", importe: "100", proveedor: "PRUEBA · Corrección", nota: "", clave: pendiente.clave, version: 1, motivo: "Prueba ficticia" };
    expect(await corregirGasto(sql, rec, "TEN", { ...campos, categoria: clave }, PRUEBAS)).toEqual({ ok: false, error: "categoria" });
    expect(await corregirGasto(sql, rec, "TEN", { ...campos, categoria: await claveDe("10.02.01") }, PRUEBAS)).toEqual({ ok: true });
    // Reactivar sin su renglón de Dirección general en el historial se rechaza.
    await expect(sql`update catalogo_cuenta set activa = true where codigo = '10.01'`).rejects.toThrow("reactivar requiere a Dirección general");
    // Desactivar el grupo desactiva la selección de todo lo de abajo.
    await hacer(general, { accion: "desactivar", destino: "10" });
    expect((await pantallaGastos(sql, rec, "TEN"))!.categorias.every((c) => c.dePrueba)).toBe(true);
    // Las de prueba siguen disponibles.
    expect(await previa(general, { accion: "desactivar", destino: "00" })).toEqual({ ok: false, error: "prueba" });
    expect((await solicitar("prueba_limpieza")).ok).toBe(true);
  });

  it("reactivar: solo Dirección general, conserva el código, no cambia registros y respeta los niveles superiores", async () => {
    // Estado previo (prueba anterior): grupo 10 y cuenta 10.01 desactivados; 10.01.01 y 10.01.02 activas debajo.
    const clave = await claveDe("10.01.01");
    const registrados = await sql`select gasto_id, version, categoria from gasto_version where categoria = ${clave} order by gasto_id, version`;
    expect(await previa(dirTen, { accion: "reactivar", destino: "10.01" })).toEqual({ ok: false, error: "sin_permiso" });
    expect(await previa(general, { accion: "reactivar", destino: "10.02" })).toEqual({ ok: false, error: "ya_activo" });
    expect(await previa(general, { accion: "reactivar", destino: "00" })).toEqual({ ok: false, error: "prueba" });
    // La cuenta se reactiva, pero su grupo sigue desactivado: nada se puede elegir todavía.
    expect(await previa(general, { accion: "reactivar", destino: "10.01" })).toMatchObject({ ok: true, previa: { codigo: "10.01", superiorInactivo: true, quedanDisponibles: 0 } });
    expect(await hacer(general, { accion: "reactivar", destino: "10.01" })).toBe("10.01");
    expect((await pantallaGastos(sql, rec, "TEN"))!.categorias.every((c) => c.dePrueba)).toBe(true);
    expect(await solicitar(clave)).toEqual({ ok: false, error: "categoria" });
    // Al reactivar el grupo vuelven las subcuentas activas de sus cuentas activas (10.01 y 10.02).
    expect(await previa(general, { accion: "reactivar", destino: "10" })).toMatchObject({ ok: true, previa: { superiorInactivo: false, quedanDisponibles: 3 } });
    await hacer(general, { accion: "reactivar", destino: "10" });
    expect((await pantallaGastos(sql, rec, "TEN"))!.categorias.map((c) => c.nombre)).toEqual(expect.arrayContaining(["Productos de limpieza", "Utensilios de limpieza", "Utensilios"]));
    expect((await solicitar(clave)).ok).toBe(true);
    // Conserva el código y los registros anteriores.
    expect(await sql`select codigo, activa from categoria_gasto where clave = ${clave}`).toEqual([{ codigo: "10.01.01", activa: true }]);
    expect(await sql`select gasto_id, version, categoria from gasto_version where categoria = ${clave} and gasto_id in ${sql(registrados.map((r) => r.gasto_id))} order by gasto_id, version`).toEqual(registrados);
    // Una subcuenta desactivada aparte no se reactiva con su cuenta; se reactiva sola.
    await hacer(general, { accion: "desactivar", destino: "10.01.02" });
    await hacer(general, { accion: "desactivar", destino: "10.01" });
    expect(await previa(general, { accion: "reactivar", destino: "10.01" })).toMatchObject({ ok: true, previa: { quedanDisponibles: 1 } });
    await hacer(general, { accion: "reactivar", destino: "10.01" });
    expect((await pantallaGastos(sql, rec, "TEN"))!.categorias.map((c) => c.nombre)).not.toContain("Utensilios de limpieza");
    expect(await previa(general, { accion: "reactivar", destino: "10.01.02" })).toMatchObject({ ok: true, previa: { superiorInactivo: false, quedanDisponibles: 1 } });
    await hacer(general, { accion: "reactivar", destino: "10.01.02" });
    expect((await pantallaGastos(sql, rec, "TEN"))!.categorias.map((c) => c.nombre)).toContain("Utensilios de limpieza");
    // El historial registra cada reactivación con su motivo.
    const h = (await pantallaCatalogo(sql, general))!.historial.filter((x) => x.accion === "reactivar").map((x) => x.codigo);
    expect(h).toEqual(["10.01.02", "10.01", "10", "10.01"]);
  });

  it("el historial no se edita ni se borra, y cada cambio respalda solo su propia operación", async () => {
    await expect(sql`update catalogo_cambio set motivo = 'Otro motivo'`).rejects.toThrow("no se edita ni se borra");
    await expect(sql`delete from catalogo_cambio`).rejects.toThrow("no se edita ni se borra");
    await expect(sql`truncate catalogo_cambio`).rejects.toThrow("no se permite truncate");
    // Un renglón de otra transacción no sirve de respaldo.
    await expect(sql`update catalogo_grupo set nombre = 'Administración y oficina' where codigo = '11'`).rejects.toThrow("renombrar requiere a Dirección general");
    // El renglón debe coincidir con el cambio: no sirve uno de renombrar para desactivar.
    await expect(sql.begin(async (tx) => {
      const [g] = await tx<{ id: string }[]>`select id from catalogo_grupo where codigo = '11'`;
      await tx`insert into catalogo_cambio (nivel, objeto, accion, codigo, nombre_anterior, nombre_nuevo, motivo, por)
               values ('grupo', ${g.id}, 'renombrar', '11', 'Administración', 'Administración y oficina', ${MOTIVO}, ${general})`;
      await tx`update catalogo_grupo set activo = false where codigo = '11'`;
    })).rejects.toThrow("desactivar requiere a Dirección general");
    expect(await sql`select activo, nombre from catalogo_grupo where codigo = '11'`).toEqual([{ activo: true, nombre: "Administración" }]);
  });

  it("dos cuentas de Dirección general crean a la vez: nunca el mismo código ni una falla; quien llega después ve la vista previa nueva", async () => {
    const otra = await cuentaCon("Dirección general catálogo dos", [["direccion", "TEN"]], true);
    const confirmar = (u: string, p: Pedido, codigoEsperado: string, nombreEsperado: string) =>
      cambiarCatalogo(sql, u, { destino: "", nombre: "", tipo: "", motivo: MOTIVO, ...p, codigoEsperado, nombreEsperado, confirmar: true }, PRUEBAS);
    // Las dos vistas previas muestran el mismo código siguiente; confirman al mismo tiempo (conexiones distintas).
    let g0 = "";
    for (const [p1, p2] of [
      [{ accion: "crear_grupo", tipo: "mercancia", nombre: "Mercancía A" }, { accion: "crear_grupo", tipo: "mercancia", nombre: "Mercancía B" }],
    ] as [Pedido, Pedido][]) {
      const [v1, v2] = await Promise.all([previa(general, p1), previa(otra, p2)]);
      if (!v1.ok || !v2.ok) throw new Error("vista previa");
      expect(v1.previa.codigo).toBe(v2.previa.codigo);
      g0 = v1.previa.codigo;
      const r = await Promise.all([
        confirmar(general, p1, v1.previa.codigo, v1.previa.nombreNuevo ?? ""), confirmar(otra, p2, v2.previa.codigo, v2.previa.nombreNuevo ?? ""),
      ]);
      // Una se guarda; la otra no falla: recibe la vista previa con el código siguiente, sin guardar.
      expect(r.filter((x) => x.ok)).toHaveLength(1);
      const segunda = r.find((x) => !x.ok)!;
      expect(segunda).toMatchObject({ ok: false, error: "codigo_cambio", previa: { codigo: String(Number(v1.previa.codigo) + 1) } });
      // Al confirmar la vista previa nueva, se guarda con ese código.
      const [quien, pedido] = r[0].ok ? [otra, p2] : [general, p1];
      const nueva = !segunda.ok ? segunda.previa! : null;
      expect(await confirmar(quien, pedido, nueva!.codigo, nueva!.nombreNuevo ?? "")).toMatchObject({ ok: true, guardado: true, previa: { codigo: nueva!.codigo } });
    }
    const grupos = await sql<{ codigo: string; nombre: string }[]>`select codigo, nombre from catalogo_grupo where nombre like 'Mercancía _' order by codigo`;
    expect(grupos.map((g) => g.codigo)).toEqual([g0, String(Number(g0) + 1)]);
    // Lo mismo para cuentas dentro del mismo grupo y subcuentas dentro de la misma cuenta.
    for (const nivel of [{ accion: "crear_cuenta", destino: g0 }, { accion: "crear_subcuenta", destino: `${g0}.01` }]) {
      const p1 = { ...nivel, nombre: "Uno" }, p2 = { ...nivel, nombre: "Dos" };
      const [v1, v2] = await Promise.all([previa(general, p1), previa(otra, p2)]);
      if (!v1.ok || !v2.ok) throw new Error("vista previa");
      const r = await Promise.all([confirmar(general, p1, v1.previa.codigo, "Uno"), confirmar(otra, p2, v2.previa.codigo, "Dos")]);
      expect(r.filter((x) => x.ok)).toHaveLength(1);
      expect(r.filter((x) => !x.ok && x.error === "codigo_cambio")).toHaveLength(1);
      for (const [i, x] of r.entries()) {
        if (!x.ok) expect(await confirmar(i === 0 ? general : otra, i === 0 ? p1 : p2, x.previa!.codigo, x.previa!.nombreNuevo ?? "")).toMatchObject({ ok: true });
      }
    }
    const codigos = (await sql<{ codigo: string }[]>`
      select codigo from catalogo_cuenta where codigo like ${g0 + ".%"} union all select codigo from categoria_gasto where codigo like ${g0 + ".%"}`).map((x) => x.codigo);
    expect(new Set(codigos).size).toBe(codigos.length);
    expect(codigos.sort()).toEqual([`${g0}.01`, `${g0}.01.01`, `${g0}.01.02`, `${g0}.02`]);
  });
});

import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ampliarPlazoAnticipo, anticiposVencidosParaAviso, comprobarAnticipo, confirmarAnticipo, decidirGasto, detalleGasto, entregarAnticipo,
  recibirCambioAnticipo, solicitarGasto,
} from "@/lib/gastos";
import { configurarPlazos, pantallaPlazos } from "@/lib/plazos-anticipo";
import { prepararDescargaGastos, reporteGastos } from "@/lib/reporte-gastos";
import { abrirTurno } from "@/lib/turnos";
import { cargarDatosPrueba } from "../../scripts/datos-prueba.mjs";
import { crearBaseTemporal, URL_ADMIN } from "./bd-temporal";

/**
 * Bloque 6 (decidido el 5 dic 2026; solo datos ficticios; horas ficticias solo para la prueba): plazos de anticipos.
 * Por sucursal, en horas, solo Dirección, sin cantidades por omisión; sin plazos no se entregan; vencido no recibe otro;
 * ampliar con motivo conserva el vencimiento; «vencidos» es un desglose que no se vuelve a sumar.
 * Para simular el paso del tiempo, las pruebas adelantan los registros con session_replication_role (solo aquí).
 */
let sql: postgres.Sql;
let cerrar: () => Promise<void>;
const PRUEBAS = { entorno: "pruebas" as const };
const D = "@prueba.fitnessland.invalid";
const hoyMx = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
const enMx = (d: Date) => {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const v = (t: string) => f.find((x) => x.type === t)!.value;
  return { fecha: `${v("year")}-${v("month")}-${v("day")}`, hora: `${v("hour")}:${v("minute")}` };
};

let codigo: string, sucursal: string;
let rec: string, enc: string, adm: string, adm2: string, ges: string, dir: string, otro: string;

async function cuenta(nombre: string, rol: string) {
  const [x] = await sql<{ id: string }[]>`insert into usuario (nombre, correo, es_prueba) values (${nombre}, ${`p-${randomUUID().slice(0, 8)}${D}`}, true) returning id`;
  await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo) values (${x.id}, ${rol}, ${sucursal}, 'Prueba')`;
  return x.id;
}
async function autorizado(importe: string) {
  const r = await solicitarGasto(sql, rec, codigo, { concepto: `Compra ficticia ${importe}`, categoria: "prueba_limpieza", importe,
    proveedor: `Ferretería ficticia ${randomUUID().slice(0, 6)}`, nota: "", pagaId: "", compraDe: "", envio: randomUUID() }, PRUEBAS);
  if (!r.ok) throw new Error(r.error);
  const d = await decidirGasto(sql, enc, codigo, { clave: r.clave, version: 1, decision: "autorizado", motivo: "" }, PRUEBAS);
  if (!d.ok) throw new Error(d.error);
  return r.clave;
}
const entregar = (clave: string, recibe: string) => entregarAnticipo(sql, rec, codigo, { clave, version: 1, lugar: "bolsa_visitas", recibe }, PRUEBAS);
const configurar = (u: string, horasComprobar: string, horasCambio: string, confirmar = true, motivo = "Prueba: plazos ficticios") =>
  configurarPlazos(sql, u, codigo, { horasComprobar, horasCambio, motivo, confirmar }, PRUEBAS);
const anticipoDe = async (clave: string) => (await sql<{ id: string; en: Date; comprobar_antes: Date | null }[]>`
  select a.id, a.en, a.comprobar_antes from anticipo_gasto a join gasto g on g.id = a.gasto_id where g.clave = ${clave}`)[0];
/** Simula que el plazo ya pasó (solo en pruebas: adelanta el registro sin pasar por los disparadores). */
async function vencer(clave: string, que: "comprobar" | "cambio") {
  const a = await anticipoDe(clave);
  await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    if (que === "comprobar") await tx`update anticipo_gasto set comprobar_antes = now() - interval '1 minute' where id = ${a.id}`;
    else await tx`update anticipo_comprobado set en = now() - make_interval(hours => (select horas_cambio from anticipo_gasto where id = ${a.id})) - interval '1 minute' where anticipo_id = ${a.id}`;
  });
}
const plazo = async (u: string, clave: string) => (await detalleGasto(sql, u, codigo, clave))!.anticipo!.plazo;

describe.skipIf(!URL_ADMIN)("plazos de anticipos", () => {
  beforeAll(async () => {
    ({ sql, cerrar } = await crearBaseTemporal({ conexiones: 4 }));
    await cargarDatosPrueba(sql, { entorno: "pruebas" });
    codigo = `P${randomUUID().replace(/[^0-9]/g, "").slice(0, 3)}`;
    [{ id: sucursal }] = await sql<{ id: string }[]>`insert into sucursal (nombre, codigo) values (${"Plazos " + codigo}, ${codigo}) returning id`;
    rec = await cuenta("Recepción P", "recepcion");
    enc = await cuenta("Encargado P", "encargado");
    adm = await cuenta("Administración P", "administracion");
    adm2 = await cuenta("Administración P dos", "administracion");
    ges = await cuenta("Gestión P", "gestion_administrativa");
    dir = await cuenta("Dirección P", "direccion");
    otro = await cuenta("Encargado P sin relación", "encargado");
    await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, limite_monto, limite_diario, motivo)
              values (${enc}, 'autorizacion.gasto', ${sucursal}, 1000, 9000, 'Prueba')`;
    const t = await abrirTurno(sql, rec, codigo, { bolsa: "2000.00", cajon: "0.00" }, PRUEBAS);
    if (!t.ok) throw new Error(t.error);
  });
  afterAll(async () => cerrar?.());

  it("sin plazos no se entregan anticipos; solo Dirección los configura, con vista previa, motivo e historial", async () => {
    const a = await autorizado("100");
    expect((await detalleGasto(sql, rec, codigo, a))!.entregarAnticipo!.plazo).toBeNull();
    expect(await entregar(a, adm)).toEqual({ ok: false, error: "sin_plazo_anticipo" });
    expect((await pantallaPlazos(sql, ges, codigo))).toMatchObject({ vigente: null, puedeConfigurar: false });
    expect(await configurar(ges, "48", "24")).toEqual({ ok: false, error: "sin_permiso" });
    expect(await configurar(enc, "48", "24")).toEqual({ ok: false, error: "sin_permiso" });
    expect(await configurar(dir, "0", "24")).toEqual({ ok: false, error: "horas_comprobar" });
    expect(await configurar(dir, "48", "", true)).toEqual({ ok: false, error: "horas_cambio" });
    expect(await configurar(dir, "48", "24", true, "")).toEqual({ ok: false, error: "motivo" });
    // Vista previa: no guarda.
    expect(await configurar(dir, "48", "24", false)).toEqual({ ok: true, guardado: false, previa: { antes: null, despues: { horasComprobar: 48, horasCambio: 24 } } });
    expect((await pantallaPlazos(sql, dir, codigo))!.vigente).toBeNull();
    expect(await configurar(dir, "48", "24")).toMatchObject({ ok: true, guardado: true });
    expect(await configurar(dir, "48", "24")).toEqual({ ok: false, error: "sin_cambio" });
    expect((await pantallaPlazos(sql, ges, codigo))!.vigente).toMatchObject({ horasComprobar: 48, horasCambio: 24, motivo: "Prueba: plazos ficticios", por: "Dirección P" });
    // La base: solo Dirección vigente en esa sucursal, y nada se edita.
    await expect(sql`insert into plazo_anticipo_sucursal (sucursal_id, horas_comprobar, horas_cambio, motivo, por) values (${sucursal}, 1, 1, 'Prueba directa', ${ges})`)
      .rejects.toThrow(/Solo Dirección/);
    await expect(sql`update plazo_anticipo_sucursal set horas_comprobar = 1 where sucursal_id = ${sucursal}`).rejects.toThrow(/no se edita/);
  });

  it("al entregar quedan la fecha y hora para comprobar; un cambio general solo aplica a las entregas posteriores", async () => {
    const a = await autorizado("100");
    expect(await entregar(a, adm)).toEqual({ ok: true });
    const x = await anticipoDe(a);
    expect(x.comprobar_antes!.getTime() - x.en.getTime()).toBe(48 * 3600_000);
    expect((await plazo(dir, a))).toMatchObject({ comprobarAntes: x.comprobar_antes, devolverAntes: null, vencidoComprobar: false });
    expect(await configurar(dir, "72", "24", true, "Prueba: más tiempo para comprobar")).toMatchObject({ ok: true, guardado: true });
    expect((await anticipoDe(a)).comprobar_antes).toEqual(x.comprobar_antes);
    const b = await autorizado("100");
    expect(await entregar(b, adm2)).toEqual({ ok: true });
    const y = await anticipoDe(b);
    expect(y.comprobar_antes!.getTime() - y.en.getTime()).toBe(72 * 3600_000);
    expect((await pantallaPlazos(sql, dir, codigo))!.historial.map((h) => h.horasComprobar)).toEqual([72, 48]);
  });

  it("vencido: se marca, se avisa a Dirección, a quien autorizó y a quien recibió; no recibe otro; ampliar con motivo conserva el vencimiento", async () => {
    const a = await autorizado("200");
    expect(await entregar(a, ges)).toEqual({ ok: true });
    expect(await confirmarAnticipo(sql, ges, codigo, { clave: a }, PRUEBAS)).toEqual({ ok: true });
    // Dirección ya lo había abierto antes de que venciera.
    await sql`insert into gasto_visto (usuario_id, gasto_id, visto_en) select ${dir}, id, now() - interval '10 minutes' from gasto where clave = ${a}`;
    await vencer(a, "comprobar");
    expect(await plazo(dir, a)).toMatchObject({ vencidoComprobar: true, vencimientos: [{ plazo: "comprobar" }], ampliar: ["comprobar"] });
    // Avisos: Dirección, quien autorizó y quien recibió; no otra cuenta.
    for (const u of [dir, enc, ges]) expect((await anticiposVencidosParaAviso(sql, u)).map((v) => v.clave)).toContain(a);
    expect((await anticiposVencidosParaAviso(sql, ges)).find((v) => v.clave === a)).toMatchObject({ aCargo: true, que: "por comprobar" });
    expect(await anticiposVencidosParaAviso(sql, otro)).toEqual([]);
    const [{ marca }] = await sql<{ marca: string | null }[]>`select marca_gasto(${dir}, g.id) as marca from gasto g where g.clave = ${a}`;
    expect(marca).toBe("actualizado");
    // No recibe otro; otra persona sí.
    const b = await autorizado("50");
    expect((await detalleGasto(sql, rec, codigo, b))!.entregarAnticipo!.personas.find((p) => p.id === ges)!.vencido).toBe(a);
    expect(await entregar(b, ges)).toEqual({ ok: false, error: "anticipo_vencido" });
    await expect(sql`insert into anticipo_gasto (gasto_id, version, lugar, importe, entregado_por, recibe)
      select g.id, 1, 'bolsa_visitas', 50, ${rec}, ${ges} from gasto g where g.clave = ${b}`).rejects.toThrow(/vencido/);
    // Ampliar: solo Dirección, hacia adelante, con motivo.
    const nuevo = enMx(new Date(Date.now() + 5 * 3600_000));
    const ampliar = (u: string, x: Partial<{ fecha: string; hora: string; motivo: string; plazo: string }> = {}) =>
      ampliarPlazoAnticipo(sql, u, codigo, { clave: a, plazo: "comprobar", ...nuevo, motivo: "Prueba: el proveedor entregó tarde", ...x }, PRUEBAS);
    expect(await ampliar(enc)).toEqual({ ok: false, error: "no_amplia" });
    expect(await ampliar(dir, { motivo: "" })).toEqual({ ok: false, error: "motivo" });
    expect(await ampliar(dir, enMx(new Date(Date.now() - 3600_000)))).toEqual({ ok: false, error: "plazo" });
    expect(await ampliar(dir)).toEqual({ ok: true });
    const p = (await plazo(dir, a))!;
    expect(p).toMatchObject({ vencidoComprobar: false, vencimientos: [{ plazo: "comprobar" }], ampliaciones: [{ plazo: "comprobar", motivo: "Prueba: el proveedor entregó tarde", por: "Dirección P" }] });
    expect(await anticiposVencidosParaAviso(sql, ges)).toEqual([]);
    expect(await entregar(b, ges)).toEqual({ ok: true });
  });

  it("al comprobar queda la hora para devolver el cambio; con cambio vencido pendiente sigue bloqueado, aunque devuelva en partes", async () => {
    const c = await autorizado("300");
    expect(await entregar(c, otro)).toEqual({ ok: true });
    expect(await confirmarAnticipo(sql, otro, codigo, { clave: c }, PRUEBAS)).toEqual({ ok: true });
    expect(await comprobarAnticipo(sql, otro, codigo, { clave: c, gastado: "200", pagadoEl: hoyMx(), aQuien: "Ferretería ficticia", envio: randomUUID(),
      tipo: "ticket", folio: "", motivoSin: "" }, PRUEBAS)).toMatchObject({ ok: true, cambio: "100.00" });
    const p = (await plazo(dir, c))!;
    const [{ k }] = await sql<{ k: Date }[]>`select k.en as k from anticipo_comprobado k join anticipo_gasto a on a.id = k.anticipo_id join gasto g on g.id = a.gasto_id where g.clave = ${c}`;
    expect(p.devolverAntes!.getTime() - k.getTime()).toBe(24 * 3600_000);
    await vencer(c, "cambio");
    expect(await plazo(dir, c)).toMatchObject({ vencidoCambio: true });
    expect(await recibirCambioAnticipo(sql, rec, codigo, { clave: c, importe: "40" }, PRUEBAS)).toMatchObject({ ok: true });
    expect(await plazo(dir, c)).toMatchObject({ vencidoCambio: true });
    const d = await autorizado("20");
    expect(await entregar(d, otro)).toEqual({ ok: false, error: "anticipo_vencido" });
    expect(await recibirCambioAnticipo(sql, rec, codigo, { clave: c, importe: "60" }, PRUEBAS)).toMatchObject({ ok: true });
    expect(await plazo(dir, c)).toMatchObject({ vencidoCambio: false, vencimientos: [{ plazo: "cambio" }] });
    expect(await entregar(d, otro)).toEqual({ ok: true });
  });

  it("reporte: «vencidos» es un desglose de los pendientes, sin volver a sumar; historial con vencimiento y ampliación", async () => {
    const a = await autorizado("150");
    // Varios abiertos sin vencer sí se permiten (Administración P ya tiene uno).
    expect(await entregar(a, adm)).toEqual({ ok: true });
    await vencer(a, "comprobar");
    await sql`insert into facultad_otorgada (usuario_id, permiso, sucursal_id, motivo) values (${dir}, 'reporte.gastos_descargar', ${sucursal}, 'Prueba')`;
    const r = (await reporteGastos(sql, dir, { codigo, desde: hoyMx(), hasta: hoyMx() }))!;
    const pend = r.aparteDetalle.filter((x) => x.tipo === "anticiposPorComprobar");
    const venc = pend.filter((x) => x.vencido);
    expect(venc.map((x) => x.clave)).toContain(a);
    expect(r.aparteVencidos.anticiposPorComprobar).toEqual({ n: venc.length, importe: venc.reduce((n, x) => n + Number(x.importe), 0).toFixed(2) });
    // El total de «por comprobar» es el mismo: los vencidos ya están dentro.
    expect(r.aparte.anticiposPorComprobar.importe).toBe(pend.reduce((n, x) => n + Number(x.importe), 0).toFixed(2));
    expect(pend.find((x) => x.clave === a)!.estado).toMatch(/Vencido el/);
    const x = await prepararDescargaGastos(sql, dir, { codigo, desde: hoyMx(), hasta: hoyMx(), formato: "xlsx", contenido: "detalle" }, PRUEBAS);
    if (!x.ok) throw new Error(x.error);
    expect(x.archivo.historial!.filter((h) => /Venció el plazo|Amplió el plazo/.test(h.evento)).map((h) => h.evento.split(" ·")[0]))
      .toEqual(expect.arrayContaining(["Venció el plazo para comprobar la compra", "Amplió el plazo para comprobar"]));
  });

  it("anticipos entregados antes de los plazos conservan sus condiciones: sin plazo, nunca vencen solos", async () => {
    const a = await autorizado("80");
    const [g] = await sql<{ id: string }[]>`select id from gasto where clave = ${a}`;
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`insert into anticipo_gasto (gasto_id, version, lugar, importe, entregado_por, recibe, en)
               values (${g.id}, 1, 'bolsa_visitas', 80, ${rec}, ${adm}, now() - interval '30 days')`;
    });
    expect((await detalleGasto(sql, dir, codigo, a))!.anticipo!.plazo).toBeNull();
    expect((await anticiposVencidosParaAviso(sql, adm)).map((v) => v.clave)).not.toContain(a);
  });
});

import { excelDeHojas, pdfDeHojas, type Celda, type Columna, type Fila, type Hoja, type Tabla } from "@/lib/archivo-gastos";
import {
  NOMBRE_VISTA_CATALOGO, NOTA_CAMBIO_NOMBRE, NOTA_VISTA_ACTUAL, NOTA_CONTEO_CATALOGO, NOTA_SUBTOTALES, nombreNodo, type ArchivoCatalogo, type Importes, type Nodo, type ReporteCatalogo,
} from "@/lib/reporte-catalogo";
import { LEYENDA_RESTRINGIDOS, POR_CLASIFICAR } from "@/lib/reporte-gastos";

/**
 * Archivos del reporte por catálogo (PR 7; 21 dic 2026, 18:23): misma selección que la pantalla.
 *   - Excel: una hoja con todas las sucursales elegidas en columnas y el total; otra con el detalle por partida.
 *   - PDF: si las sucursales no caben, en bloques legibles identificados («Sucursales 1 a 5 de 8: …»); el total y el
 *     conteo de gastos van solo en el último bloque, sin repetirse.
 */
const ZONA = "America/Mexico_City";
const fechaHora = (d: Date) => new Intl.DateTimeFormat("es-MX", { timeZone: ZONA, dateStyle: "medium", timeStyle: "short" }).format(d);
const dia = (f: string) => new Intl.DateTimeFormat("es-MX", { timeZone: "UTC", dateStyle: "medium" }).format(new Date(`${f}T00:00:00Z`));
const c$ = (v: string): Celda => ({ importe: v });
const NIVEL = { tipo: "Tipo", grupo: "Grupo", cuenta: "Cuenta", subcuenta: "Subcuenta" } as const;
/** Sucursales por bloque del PDF (horizontal), para que los importes se lean. */
export const SUCURSALES_POR_BLOQUE = 5;

function renglones(r: ReporteCatalogo, codigos: string[], conTotal: boolean): Fila[] {
  const fila = (nivel: string, codigo: string, nombre: string, x: Importes, negrita = false): Fila => ({
    celdas: [nivel, codigo, nombre, ...codigos.map((k) => c$(x.porSucursal[k] ?? "0.00")), ...(conTotal ? [c$(x.total), { n: x.gastos }] : [])], negrita,
  });
  const filas: Fila[] = [];
  const recorrer = (n: Nodo, sangria: number) => {
    const nombre = `${"  ".repeat(sangria)}${nombreNodo(n)}${n.cambioNombre ? " (cambió de nombre)" : ""}`;
    filas.push(fila(NIVEL[n.nivel], n.nivel === "tipo" ? "" : n.codigo, nombre, n, n.nivel === "tipo" || n.nivel === "grupo"));
    for (const h of n.hijos) recorrer(h, sangria + 1);
  };
  for (const t of r.tipos) recorrer(t, 0);
  if (r.porClasificar) filas.push(fila("", "—", POR_CLASIFICAR, r.porClasificar));
  filas.push(fila("", "", "Total gastado en el periodo (una vez, de las partidas)", r.total, true));
  return filas;
}

function columnas(r: ReporteCatalogo, codigos: string[], conTotal: boolean): Columna[] {
  const nombre = (k: string) => r.sucursales.find((s) => s.codigo === k)?.nombre ?? k;
  return [
    { titulo: "Nivel", ancho: 11, pdf: 46 }, { titulo: "Código", ancho: 10, pdf: 46 }, { titulo: "Nombre", ancho: 44, pdf: 190 },
    ...codigos.map((k) => ({ titulo: nombre(k), ancho: 14, pdf: 66, derecha: true })),
    ...(conTotal ? [{ titulo: "Total", ancho: 14, pdf: 72, derecha: true }, { titulo: "Gastos", ancho: 8, pdf: 40, derecha: true }] : []),
  ];
}

const notaTabla = (r: ReporteCatalogo) => [...(r.vista === "hoy" ? [NOTA_VISTA_ACTUAL] : []), NOTA_SUBTOTALES, NOTA_CONTEO_CATALOGO, ...(hayCambio(r) ? [NOTA_CAMBIO_NOMBRE] : [])].join(" ");
const hayCambio = (r: ReporteCatalogo) => { const v = (n: Nodo): boolean => n.cambioNombre || n.hijos.some(v); return r.tipos.some(v); };

function detalle(r: ReporteCatalogo): Tabla {
  return {
    titulo: "Detalle por partida (cada una con el nombre y la ruta con que se registró)",
    columnas: [{ titulo: "Clave", ancho: 12, pdf: 50 }, { titulo: "Sucursal", ancho: 10, pdf: 50 }, { titulo: "Código", ancho: 10, pdf: 50 },
               { titulo: "Ruta", ancho: 60, pdf: 330 }, { titulo: "Importe", ancho: 14, pdf: 70, derecha: true }, { titulo: "Nota", ancho: 40, pdf: 170 }],
    filas: r.detalle.map((l) => ({ celdas: [l.clave, l.sucursal, l.codigo, l.ruta, c$(l.importe), l.nota] })),
  };
}

function notas(a: ArchivoCatalogo): [string, string][] {
  const r = a.reporte;
  return [
    ["Reporte", "Gastos por tipo, grupo, cuenta y subcuenta · Solo datos ficticios"],
    ["Vista", NOMBRE_VISTA_CATALOGO[r.vista]],
    ["Sucursales (se carga a)", r.sucursales.map((s) => s.nombre).join(", ")],
    ...(a.excluidas.length ? [["No incluidas (sin permiso de descarga)", a.excluidas.join(", ")] as [string, string]] : []),
    ["Periodo", `${dia(r.desde)} al ${dia(r.hasta)}, por la fecha del pago al proveedor`],
    ["Corte", `${fechaHora(r.corte)}: solo lo registrado hasta ese momento`],
    ["Sin movimiento", r.sinMovimiento ? "Incluye también las cuentas sin movimiento (las que se pueden consultar)" : "Solo lo que tuvo movimiento"],
    ["Restringidos", `${LEYENDA_RESTRINGIDOS}.`],
    ["Descargado por", `${a.por} el ${fechaHora(a.en)}`],
    ["Reglas", `${NOTA_SUBTOTALES} ${NOTA_CONTEO_CATALOGO} Lo no pagado no está aquí (va en «Aparte» del reporte de gastos).`],
  ];
}

export function nombreArchivoCatalogo(a: ArchivoCatalogo) {
  const r = a.reporte;
  return `gastos-catalogo-${r.vista}-${r.sucursales.length === 1 ? r.sucursales[0].codigo : `${r.sucursales.length}-sucursales`}-${r.desde}-al-${r.hasta}.${a.formato}`;
}

export async function excelCatalogo(a: ArchivoCatalogo): Promise<Buffer> {
  const r = a.reporte;
  const codigos = r.sucursales.map((s) => s.codigo);
  const hojas: Hoja[] = [
    { nombre: "Por catálogo", tablas: [{ titulo: `${NOMBRE_VISTA_CATALOGO[r.vista]} · por sucursal`, columnas: columnas(r, codigos, true), filas: renglones(r, codigos, true), nota: notaTabla(r) }] },
    { nombre: "Detalle por partida", tablas: [detalle(r)] },
  ];
  return excelDeHojas(hojas, notas(a));
}

/** Bloques de sucursales para el PDF: el total y el conteo, solo en el último. */
export function bloquesDeSucursales(codigos: string[], porBloque = SUCURSALES_POR_BLOQUE) {
  const bloques: { codigos: string[]; desde: number; hasta: number; ultimo: boolean }[] = [];
  for (let i = 0; i < codigos.length; i += porBloque) {
    const parte = codigos.slice(i, i + porBloque);
    bloques.push({ codigos: parte, desde: i + 1, hasta: i + parte.length, ultimo: i + porBloque >= codigos.length });
  }
  return bloques;
}

export async function pdfCatalogo(a: ArchivoCatalogo): Promise<Buffer> {
  const r = a.reporte;
  const codigos = r.sucursales.map((s) => s.codigo);
  const bloques = bloquesDeSucursales(codigos);
  const tablas: Tabla[] = bloques.map((b) => ({
    titulo: bloques.length > 1
      ? `${NOMBRE_VISTA_CATALOGO[r.vista]} · sucursales ${b.desde} a ${b.hasta} de ${codigos.length}: ${b.codigos.join(", ")}${b.ultimo ? " · con el total" : " · el total va en el último bloque"}`
      : `${NOMBRE_VISTA_CATALOGO[r.vista]} · por sucursal`,
    columnas: columnas(r, b.codigos, b.ultimo), filas: renglones(r, b.codigos, b.ultimo), nota: b.ultimo ? notaTabla(r) : undefined,
  }));
  return pdfDeHojas({
    titulo: "Gastos por tipo, grupo, cuenta y subcuenta",
    subtitulo: `${NOMBRE_VISTA_CATALOGO[r.vista]} · ${r.sucursales.map((s) => s.nombre).join(", ")} · ${dia(r.desde)} al ${dia(r.hasta)} (por la fecha del pago al proveedor) · corte ${fechaHora(r.corte)}${a.excluidas.length ? ` · no incluidas por permiso: ${a.excluidas.join(", ")}` : ""} · Descargado por ${a.por} el ${fechaHora(a.en)} · Solo datos ficticios`,
    hojas: [{ nombre: "Por catálogo", tablas }, { nombre: "Detalle por partida", tablas: [detalle(r)] }],
    notas: notas(a).slice(-2), pie: "gastos por catálogo",
  });
}

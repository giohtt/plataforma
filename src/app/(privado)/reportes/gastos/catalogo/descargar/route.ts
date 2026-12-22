import { excelCatalogo, nombreArchivoCatalogo, pdfCatalogo } from "@/lib/archivo-catalogo";
import { obtenerBaseDatos } from "@/lib/db";
import { leerEntorno } from "@/lib/entorno";
import { prepararDescargaCatalogo } from "@/lib/reporte-catalogo";
import { obtenerSesionActual } from "@/lib/sesion-servidor";

/**
 * Descarga del reporte por catálogo (Excel o PDF; PR 7). Se pide por POST desde la pantalla, con la misma selección:
 * vista, sucursales, periodo, corte y «sin movimiento». El servidor vuelve a comprobar las sucursales y el permiso de
 * descarga de cada una, y registra la descarga.
 */
export async function POST(request: Request) {
  const url = new URL(request.url);
  const origen = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (origen && (!host || new URL(origen).host !== host)) return new Response("Origen no permitido", { status: 403 });
  const base = origen ?? url.origin;
  const sesion = await obtenerSesionActual();
  if (!sesion) return Response.redirect(new URL("/iniciar-sesion", base), 303);
  const sql = obtenerBaseDatos();
  if (!sql) return new Response("Sin base de datos", { status: 503 });

  const datos = await request.formData();
  const texto = (campo: string, max: number) => {
    const v = datos.get(campo);
    return typeof v === "string" ? v.slice(0, max) : "";
  };
  const sucursales = texto("sucursales", 400);
  const pedido = {
    sucursales: sucursales === "todas" || !sucursales ? "todas" as const : sucursales.split(",").filter((c) => /^[A-Z0-9]{2,5}$/.test(c)).slice(0, 100),
    desde: texto("desde", 10) || undefined, hasta: texto("hasta", 10) || undefined, corte: texto("corte", 40) || undefined,
    vista: texto("vista", 10), sinMovimiento: texto("sin", 2) === "si", formato: texto("formato", 5),
  };
  const r = await prepararDescargaCatalogo(sql, sesion.usuarioId, pedido, { entorno: leerEntorno() });
  if (!r.ok) {
    const volver = new URL("/reportes/gastos/catalogo", base);
    volver.searchParams.set("sucursales", sucursales || "todas");
    for (const k of ["desde", "hasta", "corte", "vista"] as const) if (pedido[k]) volver.searchParams.set(k, String(pedido[k]));
    if (pedido.sinMovimiento) volver.searchParams.set("sin", "si");
    volver.searchParams.set("error", r.error);
    return Response.redirect(volver, 303);
  }
  const archivo = r.archivo;
  const contenido = archivo.formato === "xlsx" ? await excelCatalogo(archivo) : await pdfCatalogo(archivo);
  return new Response(new Uint8Array(contenido), {
    headers: {
      "Content-Type": archivo.formato === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/pdf",
      "Content-Disposition": `attachment; filename="${nombreArchivoCatalogo(archivo)}"`,
      "Cache-Control": "no-store",
    },
  });
}

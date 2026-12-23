import Link from "next/link";
import { notFound } from "next/navigation";
import { obtenerBaseDatos } from "@/lib/db";
import {
  NOMBRE_VISTA_CATALOGO, NOTA_CAMBIO_NOMBRE, NOTA_CONTEO_CATALOGO, NOTA_SUBTOTALES, nombreNodo, reporteCatalogo, type Importes, type Nodo, type VistaCatalogo,
} from "@/lib/reporte-catalogo";
import { LEYENDA_RESTRINGIDOS, POR_CLASIFICAR } from "@/lib/reporte-gastos";
import { requerirSesion } from "@/lib/sesion-servidor";
import { $, fecha, hora, texto } from "../../caja/comun";

export const metadata = { title: "Gastos por catálogo · Reportes · Fitnessland" };

const ERRORES: Record<string, string> = {
  no_encontrada: "No consultas gastos en esas sucursales.",
  sin_descarga: "No tienes el permiso «Descargar el reporte de gastos» en ninguna de las sucursales elegidas.",
  formato: "Elige Excel o PDF.",
  bloqueado_produccion: "Las descargas están desactivadas fuera del entorno de pruebas.",
};
const NIVEL = { tipo: "Tipo", grupo: "Grupo", cuenta: "Cuenta", subcuenta: "Subcuenta" } as const;

/**
 * Gastos por tipo, grupo, cuenta y subcuenta (catálogo de egresos, PR 7; 21 dic 2026, 18:23). Mismas filas, periodo,
 * corte y acceso que el reporte de gastos. Por omisión, la clasificación con que se registró cada importe; «Con la
 * clasificación de hoy» es otra vista.
 */
export default async function ReporteCatalogoPagina({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sesion = await requerirSesion();
  const q = await searchParams;
  const marcadas = (Array.isArray(q.s) ? q.s : q.s ? [q.s] : []).filter((c) => /^[A-Z0-9]{2,5}$/.test(c)).slice(0, 100);
  const lista = texto(q.sucursales, 400);
  const todas = q.todas === "si" || lista === "todas" || (!marcadas.length && !lista);
  const pedidas = todas ? "todas" as const : marcadas.length ? marcadas : (lista ?? "").split(",").filter((c) => /^[A-Z0-9]{2,5}$/.test(c));
  const vista: VistaCatalogo = texto(q.vista, 10) === "hoy" ? "hoy" : "historica";
  const sinMovimiento = texto(q.sin, 2) === "si";
  const r = await reporteCatalogo(obtenerBaseDatos()!, sesion.usuarioId, {
    sucursales: pedidas, desde: texto(q.desde, 10), hasta: texto(q.hasta, 10), corte: texto(q.corte), vista, sinMovimiento,
  });
  if (!r) notFound();
  const error = texto(q.error, 30);
  const codigos = r.sucursales.map((s) => s.codigo);
  const seleccion = todas ? "todas" : codigos.join(",");
  const corteLocal = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Mexico_City", dateStyle: "short", timeStyle: "short" }).format(r.corte).replace(" ", "T");
  const enlace = (extra: Record<string, string>) => `/reportes/gastos/catalogo?${new URLSearchParams({
    sucursales: seleccion, desde: r.desde, hasta: r.hasta, corte: r.corte.toISOString(), vista, ...(sinMovimiento ? { sin: "si" } : {}), ...extra })}`;
  const descargables = r.disponibles.filter((s) => s.descargar && codigos.includes(s.codigo));
  const sinDescarga = r.sucursales.filter((s) => !descargables.some((d) => d.codigo === s.codigo));
  const celdas = (x: Importes) => (
    <>
      {codigos.map((k) => <td key={k} className="importe-celda" data-etiqueta={r.sucursales.find((s) => s.codigo === k)?.nombre}>{$(x.porSucursal[k] ?? "0")}</td>)}
      <td className="importe-celda" data-etiqueta="Total"><b>{$(x.total)}</b></td>
      <td className="importe-celda" data-etiqueta="Gastos">{x.gastos}</td>
    </>
  );
  const filas = (n: Nodo, sangria: number): React.ReactNode[] => [
    <tr key={`${n.nivel}-${n.codigo}`} data-testid={`nodo-${n.nivel}`} data-codigo={n.codigo} className={n.nivel === "tipo" || n.nivel === "grupo" ? "fila-fuerte" : undefined}>
      <td data-etiqueta="Nivel">{NIVEL[n.nivel]}</td>
      <td data-etiqueta="Código">{n.nivel === "tipo" ? "" : n.codigo}</td>
      <td data-etiqueta="Nombre" style={{ paddingLeft: `${0.5 + sangria * 1.1}rem` }}>
        {nombreNodo(n)}{n.cambioNombre ? <span className="sub" data-testid="cambio-nombre"> · cambió de nombre</span> : null}
      </td>
      {celdas(n)}
    </tr>,
    ...n.hijos.flatMap((h) => filas(h, sangria + 1)),
  ];
  const hayCambio = r.tipos.some(function v(n: Nodo): boolean { return n.cambioNombre || n.hijos.some(v); });

  return (
    <main className="contenedor contenedor-amplio">
      <p className="sub"><Link href="/reportes/gastos">← Gastos</Link></p>
      <div className="cabecera-caja">
        <div>
          <h1 className="cabecera-titulo">Gastos por tipo, grupo, cuenta y subcuenta</h1>
          <p className="sub" data-testid="corte">
            <b>{r.sucursales.map((s) => s.nombre).join(", ")}</b> · periodo {fecha(r.desde)} al {fecha(r.hasta)} (por la fecha del pago al proveedor) · corte <b>{hora.format(r.corte)}</b>
          </p>
          <p className="sub" data-testid="leyenda-restringidos">{LEYENDA_RESTRINGIDOS}.</p>
        </div>
        {descargables.length ? (
          <form method="post" action="/reportes/gastos/catalogo/descargar" className="descarga-catalogo" data-testid="descargar-catalogo">
            <input type="hidden" name="sucursales" value={seleccion} />
            <input type="hidden" name="desde" value={r.desde} />
            <input type="hidden" name="hasta" value={r.hasta} />
            <input type="hidden" name="corte" value={r.corte.toISOString()} />
            <input type="hidden" name="vista" value={vista} />
            {sinMovimiento ? <input type="hidden" name="sin" value="si" /> : null}
            <button className="boton boton-principal" type="submit" name="formato" value="xlsx">Descargar Excel</button>{" "}
            <button className="boton" type="submit" name="formato" value="pdf">Descargar PDF</button>
            <p className="sub">Misma vista, sucursales, periodo y corte; queda registrada la descarga.
              {sinDescarga.length ? <> No se incluyen (sin permiso de descarga): <b data-testid="sin-descarga-catalogo">{sinDescarga.map((s) => s.nombre).join(", ")}</b>.</> : null}</p>
          </form>
        ) : <p className="sub" data-testid="sin-permiso-descarga">Para descargar hace falta el permiso «Descargar el reporte de gastos».</p>}
      </div>
      {error && ERRORES[error] ? <p className="aviso aviso-error" role="alert" data-testid="error-descarga">{ERRORES[error]}</p> : null}

      <nav className="pestanas-caja" aria-label="Vista" data-testid="vistas-catalogo">
        {(["historica", "hoy"] as const).map((v) => (
          <Link key={v} prefetch={false} href={enlace({ vista: v })} aria-current={v === vista ? "page" : undefined}
                className={v === vista ? "boton boton-chico boton-principal" : "boton boton-chico"} data-testid={`vista-${v}`}>{NOMBRE_VISTA_CATALOGO[v]}</Link>
        ))}
      </nav>
      {vista === "hoy" ? (
        <p className="aviso aviso-info" data-testid="aviso-vista-hoy">
          Vista distinta: <b>Movimientos al corte, presentados con la clasificación actual</b>. El corte decide qué pagos e importes entran; aquí se agrupan con la
          clasificación más reciente (aunque sea posterior al corte) y los nombres actuales. El total no cambia. Para ver la clasificación y los nombres de su corte, usa la vista histórica.
        </p>
      ) : null}

      <details className="cambiar-caja" data-testid="cambiar">
        <summary>Cambiar sucursales, periodo u opciones</summary>
        <form className="filtros-reporte" method="get" action="/reportes/gastos/catalogo" data-testid="filtros-catalogo">
          <fieldset className="campo campo-grupo">
            <legend>Sucursales (a las que se carga el gasto)</legend>
            <label className="casilla"><input type="checkbox" name="todas" value="si" defaultChecked={todas} /> Todas las que consulto</label>
            {r.disponibles.map((s) => (
              <label key={s.codigo} className="casilla"><input type="checkbox" name="s" value={s.codigo} defaultChecked={!todas && codigos.includes(s.codigo)} /> {s.nombre}</label>
            ))}
          </fieldset>
          <div className="campo"><label htmlFor="desde">Desde</label><input id="desde" name="desde" type="date" defaultValue={r.desde} required /></div>
          <div className="campo"><label htmlFor="hasta">Hasta</label><input id="hasta" name="hasta" type="date" defaultValue={r.hasta} required /></div>
          <div className="campo">
            <label htmlFor="corte">Corte (opcional)</label>
            <input id="corte" name="corte" type="datetime-local" defaultValue={corteLocal} />
          </div>
          <label className="casilla"><input type="checkbox" name="sin" value="si" defaultChecked={sinMovimiento} data-testid="sin-movimiento" /> Mostrar también cuentas sin movimiento</label>
          <input type="hidden" name="vista" value={vista} />
          <button className="boton" type="submit">Ver</button>
        </form>
      </details>
      {r.corteInvalido ? <p className="aviso aviso-error" role="alert">El corte no es válido. Se muestra con corte de ahora.</p> : null}
      {r.periodoInvalido ? <p className="aviso aviso-error" role="alert">El periodo no es válido. Se muestran los últimos 7 días.</p> : null}

      <section className="tarjeta" aria-labelledby="t-catalogo">
        <h2 id="t-catalogo" className="titulo-seccion">{NOMBRE_VISTA_CATALOGO[vista]}</h2>
        <div className="tabla-desplazable">
          <table className="tabla" data-testid="tabla-catalogo">
            <thead>
              <tr><th>Nivel</th><th>Código</th><th>Nombre</th>{r.sucursales.map((s) => <th key={s.codigo} className="importe-celda">{s.nombre}</th>)}<th className="importe-celda">Total</th><th className="importe-celda">Gastos</th></tr>
            </thead>
            <tbody>
              {r.tipos.flatMap((t) => filas(t, 0))}
              {r.porClasificar ? (
                <tr data-testid="nodo-por-clasificar"><td></td><td>—</td><td>{POR_CLASIFICAR} (lo declaró quien recibió el anticipo)</td>{celdas(r.porClasificar)}</tr>
              ) : null}
              <tr className="fila-fuerte" data-testid="total-catalogo"><td></td><td></td><td>Total gastado en el periodo (una vez, de las partidas)</td>{celdas(r.total)}</tr>
            </tbody>
          </table>
        </div>
        {!r.tipos.length && !r.porClasificar ? <p className="sub">Sin gastos pagados en el periodo.</p> : null}
        <p className="sub" data-testid="nota-subtotales">{NOTA_SUBTOTALES}</p>
        <p className="sub" data-testid="nota-conteo">{NOTA_CONTEO_CATALOGO}</p>
        {hayCambio ? <p className="sub" data-testid="nota-cambio-nombre">{NOTA_CAMBIO_NOMBRE}</p> : null}
        <p className="sub">Lo no pagado no está aquí: va en «Aparte» del <Link href="/reportes/gastos">reporte de gastos</Link>.</p>
      </section>

      <section className="tarjeta" aria-labelledby="t-detalle">
        <details>
          <summary id="t-detalle" className="titulo-seccion">Detalle por partida ({r.detalle.length})</summary>
          <table className="tabla" data-testid="detalle-catalogo">
            <thead><tr><th>Clave</th><th>Sucursal</th><th>Código</th><th>Ruta</th><th className="importe-celda">Importe</th><th>Nota</th></tr></thead>
            <tbody>
              {r.detalle.map((l, i) => (
                <tr key={i} data-testid="linea-detalle">
                  <td data-etiqueta="Clave"><Link href={`/sucursales/${l.sucursal}/gastos/${l.clave}`}>{l.clave}</Link></td>
                  <td data-etiqueta="Sucursal">{l.sucursal}</td><td data-etiqueta="Código">{l.codigo}</td><td data-etiqueta="Ruta">{l.ruta}</td>
                  <td className="importe-celda" data-etiqueta="Importe">{$(l.importe)}</td><td data-etiqueta="Nota">{l.nota}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </section>
    </main>
  );
}

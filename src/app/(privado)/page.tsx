import Link from "next/link";
import { CabeceraMarca } from "@/components/CabeceraMarca";
import { obtenerBaseDatos } from "@/lib/db";
import { anticiposVencidosParaAviso, atajosGasto, nuevosParaTi, rutaAtajoGasto } from "@/lib/gastos";
import { NOMBRE_PERFIL, resumenAccesos, sucursalesAccesibles, tienePermiso } from "@/lib/permisos";
import { requerirSesion } from "@/lib/sesion-servidor";
import { esDireccionGeneral } from "@/lib/catalogo-egresos";
import { facultadesAdministrar } from "@/lib/usuarios";
import { cuantasObligaciones } from "@/lib/obligaciones";
import { cuantosPendientesClasificacion } from "@/lib/reclasificacion";

const ESTADO: Record<string, string> = { activa: "Activa", proxima: "Próxima apertura", inactiva: "Inactiva" };
const fecha = new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", dateStyle: "medium" });
const pesos = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });

export default async function Inicio({ searchParams }: PageProps<"/">) {
  const sesion = await requerirSesion();
  const sql = obtenerBaseDatos()!;
  const [sucursales, accesos, puedeCrear, administra, [reporteCaja], [gastos], catalogo] = await Promise.all([
    sucursalesAccesibles(sql, sesion.usuarioId),
    resumenAccesos(sql, sesion.usuarioId),
    tienePermiso(sql, sesion.usuarioId, "sucursal.crear"),
    facultadesAdministrar(sql, sesion.usuarioId),
    sql<{ n: number }[]>`select count(*)::int as n from sucursal where tiene_permiso(${sesion.usuarioId}, 'reporte.caja', id)`,
    sql<{ n: number }[]>`select count(*)::int as n from sucursal where tiene_permiso(${sesion.usuarioId}, 'gasto.consultar', id)`,
    esDireccionGeneral(sql, sesion.usuarioId),
  ]);
  const [nuevos, atajos, vencidos, obligaciones, porClasificar] = await Promise.all([gastos.n ? nuevosParaTi(sql, sesion.usuarioId) : 0, atajosGasto(sql, sesion.usuarioId),
    anticiposVencidosParaAviso(sql, sesion.usuarioId), cuantasObligaciones(sql, sesion.usuarioId), gastos.n ? cuantosPendientesClasificacion(sql, sesion.usuarioId) : { tareas: 0, otra: 0 }]);
  const { aviso } = await searchParams;

  return (
    <main className="contenedor">
      <CabeceraMarca titulo="Plataforma administrativa" subtitulo={sesion.nombre} />
      {aviso === "creada" ? (
        <p className="aviso aviso-ok" role="status">Sucursal creada. No se asignó a nadie, por eso no aparece en tu lista.</p>
      ) : null}

      {vencidos.length ? (
        <div className="aviso aviso-error" data-testid="anticipos-vencidos">
          <p><strong>Anticipos vencidos ({vencidos.length})</strong>. No se cobra ni se descuenta nada automáticamente.</p>
          <ul className="lista-simple">
            {vencidos.map((v) => (
              <li key={v.clave}><Link href={`/sucursales/${v.codigo}/gastos/${v.clave}`}>{v.clave}</Link> · Vencido · {v.que}{v.aCargo ? " · a tu cargo" : ""}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {obligaciones ? (
        <p className="aviso aviso-info" data-testid="mis-obligaciones">
          <Link href="/obligaciones"><strong>Mis obligaciones ({obligaciones})</strong></Link> · anticipos, cambio o reembolsos de egresos restringidos que te toca atender.
        </p>
      ) : null}

      {porClasificar.tareas || porClasificar.otra ? (
        <p className="aviso aviso-info" data-testid="pendientes-clasificacion">
          <Link href="/pendientes-clasificacion"><strong>Pendientes de clasificación y revisión ({porClasificar.tareas})</strong></Link> · lo que te toca clasificar o revisar
          {porClasificar.otra ? ` · además, ${porClasificar.otra} que revisa otra persona` : ""}.
        </p>
      ) : null}

      {atajos.solicitar.length || atajos.yaPagado.length ? (
        <p className="fila-acciones" data-testid="atajos-gasto">
          {atajos.solicitar.length ? (
            <Link className="boton boton-principal" href={rutaAtajoGasto("solicitud", atajos.solicitar)} data-testid="atajo-solicitar">Solicitar gasto</Link>
          ) : null}
          {atajos.yaPagado.length ? (
            <Link className="boton" href={rutaAtajoGasto("ya-pagado", atajos.yaPagado)} data-testid="atajo-ya-pagado">Registrar gasto ya pagado</Link>
          ) : null}
        </p>
      ) : null}

      {administra.crear || administra.editar || administra.asignar || administra.restablecer || reporteCaja.n || gastos.n || catalogo ? (
        <p className="fila-acciones">
          {administra.crear || administra.editar || administra.asignar || administra.restablecer
            ? <Link className="boton" href="/usuarios" data-testid="ir-usuarios">Usuarios, roles y permisos</Link> : null}
          {reporteCaja.n ? <Link className="boton" href="/reportes/caja" data-testid="ir-reporte-caja">Reporte de caja</Link> : null}
          {gastos.n ? (
            <Link className="boton" href={nuevos ? "/gastos?vista=nuevos" : "/gastos"} data-testid="ir-bandeja-gastos">
              Bandeja de gastos{nuevos ? <> · <span data-testid="nuevos-para-ti">{nuevos} {nuevos === 1 ? "nuevo" : "nuevos"} para ti</span></> : null}
            </Link>
          ) : null}
          {gastos.n ? <Link className="boton" href="/reportes/gastos" data-testid="ir-reporte-gastos">Reporte de gastos</Link> : null}
          {catalogo ? <Link className="boton" href="/catalogo-egresos" data-testid="ir-catalogo-egresos">Catálogo de egresos</Link> : null}
        </p>
      ) : null}

      {sucursales.length === 0 ? (
        <section className="tarjeta" data-testid="sin-sucursales">
          <h2 className="titulo-seccion">Tu cuenta no tiene acceso a ninguna sucursal</h2>
          <p className="aviso aviso-info">
            Iniciaste sesión correctamente, pero todavía no tienes un perfil asignado en ninguna sucursal, o tus asignaciones
            ya no están vigentes. Pide a Dirección que te asigne el perfil y la sucursal que correspondan.
          </p>
        </section>
      ) : (
        <section className="tarjeta" aria-labelledby="titulo-sucursales">
          <h2 id="titulo-sucursales" className="titulo-seccion">Tus sucursales</h2>
          {puedeCrear ? (
            <p className="fila-acciones">
              <Link className="boton" href="/sucursales/nueva" data-testid="nueva-sucursal">+ Nueva sucursal</Link>
            </p>
          ) : null}
          <ul className="rejilla-sucursales" data-testid="lista-sucursales">
            {sucursales.map((s) => (
              <li key={s.id}>
                <Link className="tarjeta-sucursal" href={`/sucursales/${s.codigo}`} data-codigo={s.codigo}>
                  <span className="muestra-color" style={{ background: s.color ?? "var(--muted)" }} aria-hidden="true" />
                  <span className="tarjeta-sucursal-texto">
                    <strong>{s.nombre}</strong>
                    <span className="sub">{ESTADO[s.estadoOperativo]} · {s.perfiles.map((p) => NOMBRE_PERFIL[p]).join(", ")}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="tarjeta" aria-labelledby="titulo-accesos" data-testid="resumen-accesos">
        <h2 id="titulo-accesos" className="titulo-seccion">Tus accesos vigentes</h2>
        <div className="bloque-accesos">
          <h3>Perfiles por sucursal</h3>
          {accesos.asignaciones.length ? (
            <ul>
              {accesos.asignaciones.map((a) => (
                <li key={`${a.rol}-${a.codigo}`}>
                  {NOMBRE_PERFIL[a.rol]} en {a.sucursal}
                  {a.hasta ? <span className="sub"> · hasta {fecha.format(a.hasta)}</span> : null}
                </li>
              ))}
            </ul>
          ) : <p className="sub">Ninguno.</p>}
        </div>
        <div className="bloque-accesos" data-testid="alcance-general">
          <h3>Acceso a todas las sucursales</h3>
          {accesos.alcancesGenerales.length ? (
            <ul>
              {accesos.alcancesGenerales.map((g) => (
                <li key={g.rol}>
                  {NOMBRE_PERFIL[g.rol]} en todas las sucursales, incluidas las que se creen después
                  {g.hasta ? <span className="sub"> · hasta {fecha.format(g.hasta)}</span> : null}
                </li>
              ))}
            </ul>
          ) : <p className="sub">No otorgado.</p>}
        </div>
        <div className="bloque-accesos" data-testid="facultades">
          <h3>Facultades otorgadas</h3>
          {accesos.facultades.length ? (
            <ul>
              {accesos.facultades.map((f) => (
                <li key={`${f.permiso}-${f.sucursal ?? "todas"}`}>
                  {f.descripcion} · {f.todas ? "todas las sucursales" : f.sucursal}
                  {f.limite ? ` · límite ${pesos.format(Number(f.limite))}` : ""}
                  {f.hasta ? <span className="sub"> · hasta {fecha.format(f.hasta)}</span> : null}
                </li>
              ))}
            </ul>
          ) : <p className="sub">Ninguna.</p>}
        </div>
        {accesos.restringidos.length ? (
          <div className="bloque-accesos" data-testid="accesos-restringidos">
            <h3>Acceso a egresos restringidos (solo consultar)</h3>
            <ul>{accesos.restringidos.map((t) => <li key={t}>{t}</li>)}</ul>
          </div>
        ) : null}
      </section>
    </main>
  );
}

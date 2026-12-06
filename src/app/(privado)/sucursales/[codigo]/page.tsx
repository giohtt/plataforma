import Link from "next/link";
import { entradasPorConfirmar } from "@/lib/fondos";
import { accesoRecoleccion } from "@/lib/recolecciones";
import { notFound } from "next/navigation";
import type { CSSProperties, ReactNode } from "react";
import { devolucionesPendientes, pendientesDeRevision } from "@/lib/diferencias";
import { temaSucursal } from "@/lib/color";
import { anticiposPendientes, gastosPorDecidir, gastosPorPagar, reembolsosPendientes } from "@/lib/gastos";
import { obtenerBaseDatos } from "@/lib/db";
import { historialSucursal } from "@/lib/catalogo-sucursales";
import { NOMBRE_PERFIL, sucursalAccesiblePorCodigo, tienePermiso, type Rol } from "@/lib/permisos";
import { requerirSesion } from "@/lib/sesion-servidor";
import { puedeAutorizarCancelaciones } from "@/lib/cancelaciones";
import { retirosPorConfirmar, retirosPorRevisar } from "@/lib/retiros";

const ESTADO: Record<string, string> = { activa: "Activa", proxima: "Próxima apertura", inactiva: "Inactiva" };

/** Qué ofrece cada perfil. Las funciones de operación llegan en los bloques siguientes. */
const VISTAS: Partial<Record<Rol, { descripcion: string; pendientes: string[] }>> = {
  recepcion: {
    descripcion: "Registrar la operación de tu turno y solicitar lo que requiere aprobación.",
    pendientes: ["Registrar visitas y cobros", "Conteo, entrega y cierre de turno", "Solicitar gastos"],
  },
  encargado: {
    descripcion: "Consultar y dar seguimiento a la sucursal. Autorizas solo lo que Dirección te delegue expresamente.",
    pendientes: ["Revisión de cierres hechos por otra persona", "Seguimiento de gastos", "Aprobaciones delegadas"],
  },
  administracion: {
    descripcion: "Revisar movimientos, comprobantes, gastos y cierres dentro de tu alcance.",
    pendientes: ["Revisión de cierres y entregas", "Gastos y comprobantes", "Conciliación bancaria"],
  },
  encargada_retiros: {
    descripcion: "Confirmar desde tu cuenta los retiros que recibes en persona y registrar su depósito.",
    pendientes: [],
  },
  direccion: {
    descripcion: "Consultar la sucursal y configurar según los permisos y facultades que tengas otorgados.",
    pendientes: ["Resumen y comparación entre sucursales", "Bandeja de autorizaciones", "Configuración de sucursales y usuarios"],
  },
};

const AVISOS: Record<string, string> = {
  creada: "Sucursal creada. No se asignó a nadie: asigna a las personas que correspondan.",
  guardada: "Cambios guardados.",
  desactivada: "Sucursal desactivada. No se borró nada y se puede reactivar.",
  reactivada: "Sucursal reactivada.",
};

const ACCIONES: Record<string, string> = { crear: "Creada", editar: "Editada", desactivar: "Desactivada", reactivar: "Reactivada" };
const CAMPOS: Record<string, string> = {
  nombre: "Nombre",
  color: "Color",
  direccion: "Dirección",
  estado_republica: "Estado de la república",
  estado_operativo: "Estado",
};
const fechaHora = new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", dateStyle: "medium", timeStyle: "short" });
const mostrar = (campo: string, v: unknown) =>
  v === null || v === undefined || v === "" ? "(vacío)" : campo === "estado_operativo" ? (ESTADO[String(v)] ?? String(v)) : String(v);

export default async function PaginaSucursal({ params, searchParams }: PageProps<"/sucursales/[codigo]">) {
  const sesion = await requerirSesion();
  const { codigo } = await params;
  const sql = obtenerBaseDatos()!;
  const sucursal = await sucursalAccesiblePorCodigo(sql, sesion.usuarioId, codigo);
  // Sin permiso, la misma respuesta que si no existiera.
  if (!sucursal) notFound();
  const { aviso } = await searchParams;
  const [puedeEditar, puedeDesactivar, puedeVerUsuarios, puedeBuscarVisitantes, puedeVerExpedientes, puedeAbrirTurno, puedeVerTurno, puedeVerReporteTurnos, puedeVerReporteVisitas, puedeVerificarAbonos, puedeAutorizarCancel, puedeAutorizarAcceso, puedeRevisarAccesos, puedeCobertura, diferenciasPendientes, [apoyosPendientes], historial, retirosRevisar, retirosConfirmar, puedeConfigurarCustodia, [custodiaPendiente], puedeReponerFondo, entradasFondo, caja, puedeVerReporteCaja, devoluciones, puedeSolicitarGasto, puedeConsultarGastos, gastosDecidir, gastosPagar, anticipos, reembolsos] = await Promise.all([
    tienePermiso(sql, sesion.usuarioId, "sucursal.editar", sucursal.id),
    tienePermiso(sql, sesion.usuarioId, "sucursal.desactivar", sucursal.id),
    tienePermiso(sql, sesion.usuarioId, "usuario.consultar", sucursal.id),
    tienePermiso(sql, sesion.usuarioId, "visitante.buscar", sucursal.id),
    tienePermiso(sql, sesion.usuarioId, "reporte.expedientes", sucursal.id),
    tienePermiso(sql, sesion.usuarioId, "turno.abrir", sucursal.id),
    tienePermiso(sql, sesion.usuarioId, "turno.consultar", sucursal.id),
    tienePermiso(sql, sesion.usuarioId, "reporte.turnos", sucursal.id),
    tienePermiso(sql, sesion.usuarioId, "reporte.visitas", sucursal.id),
    tienePermiso(sql, sesion.usuarioId, "cobro.verificar_abono", sucursal.id),
    puedeAutorizarCancelaciones(sql, sesion.usuarioId, sucursal.codigo),
    tienePermiso(sql, sesion.usuarioId, "acceso.autorizar", sucursal.id),
    tienePermiso(sql, sesion.usuarioId, "acceso.consultar", sucursal.id),
    tienePermiso(sql, sesion.usuarioId, "historial.cobertura", sucursal.id),
    pendientesDeRevision(sql, sesion.usuarioId, sucursal.id),
    sql<{ n: number }[]>`select count(*)::int as n from apoyo_conteo a join entrega_turno e on e.id = a.entrega_id
      join turno t on t.id = e.turno_id where a.usuario_id = ${sesion.usuarioId} and a.confirmado_en is null and t.sucursal_id = ${sucursal.id}`,
    historialSucursal(sql, sesion.usuarioId, sucursal.id),
    retirosPorRevisar(sql, sesion.usuarioId, sucursal.id),
    retirosPorConfirmar(sql, sesion.usuarioId, sucursal.id),
    tienePermiso(sql, sesion.usuarioId, "custodia.configurar", sucursal.id),
    sql<{ n: number }[]>`select count(*)::int as n from entrega_turno e join turno t on t.id = e.turno_id
      where e.tipo = 'cierre' and e.estado = 'pendiente' and e.recibe is null and e.custodio_id = ${sesion.usuarioId} and t.sucursal_id = ${sucursal.id}
        and not exists (select 1 from custodia_cierre c where c.entrega_id = e.id)`,
    tienePermiso(sql, sesion.usuarioId, "fondo.reponer", sucursal.id),
    entradasPorConfirmar(sql, sesion.usuarioId, sucursal.id),
    accesoRecoleccion(sql, sesion.usuarioId, sucursal.id),
    tienePermiso(sql, sesion.usuarioId, "reporte.caja", sucursal.id),
    devolucionesPendientes(sql, sesion.usuarioId, sucursal.id),
    tienePermiso(sql, sesion.usuarioId, "gasto.solicitar", sucursal.id),
    tienePermiso(sql, sesion.usuarioId, "gasto.consultar", sucursal.id),
    gastosPorDecidir(sql, sesion.usuarioId, sucursal.id),
    gastosPorPagar(sql, sesion.usuarioId, sucursal.id),
    anticiposPendientes(sql, sesion.usuarioId, sucursal.id),
    reembolsosPendientes(sql, sesion.usuarioId, sucursal.id),
  ]);

  const permisos = await sql<{ clave: string; descripcion: string }[]>`
    select clave, descripcion from permiso
    where ambito = 'sucursal' and tiene_permiso(${sesion.usuarioId}, clave, ${sucursal.id})
    order by bloque, clave`;

  return (
    <main className="contenedor" style={temaSucursal(sucursal.color) as CSSProperties}>
      <div className="franja-sucursal" aria-hidden="true" />
      <p className="sub"><Link href="/">← Tus sucursales</Link></p>
      <header className="cabecera-marca">
        <div>
          <h1 className="cabecera-titulo" data-testid="nombre-sucursal">{sucursal.nombre}</h1>
          <p className="sub">{ESTADO[sucursal.estadoOperativo]} · Código {sucursal.codigo}</p>
        </div>
      </header>
      {typeof aviso === "string" && AVISOS[aviso] ? <p className="aviso aviso-ok" role="status">{AVISOS[aviso]}</p> : null}
      {sucursal.estadoOperativo === "inactiva" ? (
        <p className="aviso aviso-info" data-testid="sucursal-inactiva">Esta sucursal está desactivada.</p>
      ) : null}
      {puedeEditar || puedeDesactivar || puedeVerUsuarios || puedeBuscarVisitantes || puedeVerExpedientes || puedeAbrirTurno || puedeVerTurno || puedeVerReporteTurnos || puedeVerReporteVisitas || puedeVerificarAbonos || puedeAutorizarCancel || puedeAutorizarAcceso || puedeRevisarAccesos || puedeCobertura || retirosRevisar !== null || retirosConfirmar !== null || puedeConfigurarCustodia || custodiaPendiente.n > 0 || puedeVerTurno || puedeReponerFondo || entradasFondo > 0 || caja !== null ? (
        <>
          {puedeAbrirTurno || puedeBuscarVisitantes || puedeVerTurno ? (
            <p className="fila-acciones">
              {puedeAbrirTurno || puedeVerTurno ? (
                <Link className="boton boton-principal" href={`/sucursales/${sucursal.codigo}/turno`} data-testid="turno">
                  Turno
                </Link>
              ) : null}
              {puedeBuscarVisitantes ? (
                <Link className="boton boton-principal" href={`/sucursales/${sucursal.codigo}/visitantes`} data-testid="visitantes">
                  Visitantes
                </Link>
              ) : null}
            </p>
          ) : null}
          {/* Lo que espera algo de esta persona: solo aparece si hay algo. */}
          {apoyosPendientes.n || custodiaPendiente.n || caja?.porRecoger || entradasFondo || retirosConfirmar || retirosRevisar || diferenciasPendientes || devoluciones?.vencidas || gastosDecidir || gastosPagar || anticipos.aTuCargo || anticipos.cambioPorRecibir || reembolsos.porDecidir || reembolsos.porPagar || reembolsos.porConfirmar ? (
            <section className="requiere-accion" aria-labelledby="t-accion" data-testid="requiere-accion">
              <h2 id="t-accion">Requiere tu acción</h2>
              <p className="fila-acciones">
                {gastosPagar ? (
                  <Link className="boton" href={`/sucursales/${sucursal.codigo}/gastos`} data-testid="accion-gastos-pagar">Gastos autorizados por pagar ({gastosPagar})</Link>
                ) : null}
                {reembolsos.porDecidir ? (
                  <Link className="boton" href="/gastos?vista=reembolsos" data-testid="accion-reembolsos-decidir">Reembolsos por decidir ({reembolsos.porDecidir})</Link>
                ) : null}
                {reembolsos.porPagar ? (
                  <Link className="boton" href={`/sucursales/${sucursal.codigo}/gastos`} data-testid="accion-reembolsos-pagar">Reembolsos autorizados por pagar ({reembolsos.porPagar})</Link>
                ) : null}
                {reembolsos.porConfirmar ? (
                  <Link className="boton" href={`/sucursales/${sucursal.codigo}/gastos`} data-testid="accion-reembolsos-confirmar">Reembolsos por confirmar que recibiste ({reembolsos.porConfirmar})</Link>
                ) : null}
                {anticipos.aTuCargo ? (
                  <Link className="boton" href={`/sucursales/${sucursal.codigo}/gastos`} data-testid="accion-anticipos">Anticipos a tu cargo por comprobar ({anticipos.aTuCargo})</Link>
                ) : null}
                {anticipos.cambioPorRecibir ? (
                  <Link className="boton" href={`/sucursales/${sucursal.codigo}/gastos`} data-testid="accion-cambio-anticipo">Cambio de anticipos por recibir ({anticipos.cambioPorRecibir})</Link>
                ) : null}
                {gastosDecidir ? (
                  <Link className="boton" href={`/sucursales/${sucursal.codigo}/gastos`} data-testid="accion-gastos">Gastos por autorizar ({gastosDecidir})</Link>
                ) : null}
                {apoyosPendientes.n ? (
                  <Link className="boton boton-principal" href={`/sucursales/${sucursal.codigo}/apoyos`} data-testid="apoyos-pendientes">
                    Confirmar tu apoyo en un conteo ({apoyosPendientes.n})
                  </Link>
                ) : null}
                {custodiaPendiente.n ? (
                  <Link className="boton boton-principal" href={`/sucursales/${sucursal.codigo}/custodia`} data-testid="custodia-por-confirmar">
                    Confirmar custodia
                  </Link>
                ) : null}
                {caja?.porRecoger ? (
                  <Link className="boton boton-principal" href={`/sucursales/${sucursal.codigo}/recoleccion`} data-testid="sobres-por-recoger">
                    Recoger sobres ({caja.porRecoger})
                  </Link>
                ) : null}
                {entradasFondo ? (
                  <Link className="boton boton-principal" href={`/sucursales/${sucursal.codigo}/fondos`} data-testid="fondo-por-recibir">
                    Confirmar lo que recibes del fondo ({entradasFondo})
                  </Link>
                ) : null}
                {retirosConfirmar ? (
                  <Link className="boton" href="/retiros" data-testid="accion-retiros-por-confirmar">Retiros por confirmar ({retirosConfirmar})</Link>
                ) : null}
                {retirosRevisar ? (
                  <Link className="boton" href={`/sucursales/${sucursal.codigo}/retiros`} data-testid="accion-retiros">Retiros de efectivo ({retirosRevisar})</Link>
                ) : null}
                {diferenciasPendientes ? (
                  <Link className="boton" href={`/sucursales/${sucursal.codigo}/diferencias`} data-testid="accion-diferencias">Diferencias de efectivo ({diferenciasPendientes})</Link>
                ) : null}
                {devoluciones?.vencidas ? (
                  <Link className="boton" href={`/sucursales/${sucursal.codigo}/diferencias`} data-testid="recordatorio-devoluciones">
                    Devolución pendiente hace más de 30 días ({devoluciones.vencidas})
                  </Link>
                ) : null}
              </p>
            </section>
          ) : null}
          <Grupo clave="efectivo" titulo="Efectivo y depósitos" abierto
            pendientes={(caja?.porRecoger ?? 0) + entradasFondo + (retirosConfirmar ?? 0) + (retirosRevisar ?? 0) + (diferenciasPendientes ?? 0)}>
            {caja ? (
              <Link className="boton" href={`/sucursales/${sucursal.codigo}/recoleccion`} data-testid="ir-caja">
                {caja.buzon ? "Buzón de sobres" : "Caja de sobres"}{caja.sobres ? ` (${caja.sobres}${caja.conAviso ? ` · ${caja.conAviso} con aviso de 8 días` : ""})` : ""}
              </Link>
            ) : null}
            {puedeVerTurno || puedeReponerFondo ? (
              <Link className="boton" href={`/sucursales/${sucursal.codigo}/fondos`} data-testid="ir-fondos">Fondos de caja</Link>
            ) : null}
            {retirosConfirmar !== null ? (
              <Link className="boton" href="/retiros" data-testid="retiros-por-confirmar">
                Retiros por confirmar{retirosConfirmar ? ` (${retirosConfirmar})` : ""}
              </Link>
            ) : null}
            {retirosRevisar !== null ? (
              <Link className="boton" href={`/sucursales/${sucursal.codigo}/retiros`} data-testid="retiros">
                Retiros de efectivo{retirosRevisar ? ` (${retirosRevisar})` : ""}
              </Link>
            ) : null}
            {diferenciasPendientes !== null ? (
              <Link className="boton" href={`/sucursales/${sucursal.codigo}/diferencias`} data-testid="diferencias">
                Diferencias de efectivo{diferenciasPendientes ? ` (${diferenciasPendientes})` : ""}
              </Link>
            ) : null}
            {puedeVerificarAbonos ? (
              <Link className="boton" href={`/sucursales/${sucursal.codigo}/transferencias`} data-testid="transferencias">
                Transferencias por verificar
              </Link>
            ) : null}
          </Grupo>
          <Grupo clave="gastos" titulo="Gastos" pendientes={gastosDecidir + gastosPagar}>
            {puedeSolicitarGasto || puedeConsultarGastos ? (
              <Link className="boton" href={`/sucursales/${sucursal.codigo}/gastos`} data-testid="gastos">
                {puedeConsultarGastos ? "Gastos de la sucursal" : "Solicitar gasto"}
              </Link>
            ) : null}
            {puedeConsultarGastos ? (
              <Link className="boton" href={`/sucursales/${sucursal.codigo}/plazos-anticipos`} data-testid="ir-plazos-anticipos">Plazos de anticipos</Link>
            ) : null}
          </Grupo>
          <Grupo clave="autorizaciones" titulo="Autorizaciones y accesos">
            {puedeAutorizarAcceso || puedeRevisarAccesos ? (
              <Link className="boton" href={`/sucursales/${sucursal.codigo}/accesos`} data-testid="accesos">
                {puedeAutorizarAcceso ? "Accesos por autorizar" : "Registro de accesos"}
              </Link>
            ) : null}
            {puedeAutorizarCancel ? (
              <Link className="boton" href={`/sucursales/${sucursal.codigo}/cancelaciones`} data-testid="cancelaciones">
                Cancelaciones por autorizar
              </Link>
            ) : null}
          </Grupo>
          <Grupo clave="reportes" titulo="Reportes">
            {puedeVerReporteCaja ? (
              <Link className="boton" href={`/reportes/caja?sucursal=${sucursal.codigo}`} data-testid="reporte-caja">Reporte de caja</Link>
            ) : null}
            {puedeVerReporteTurnos ? (
              <Link className="boton" href={`/reportes/turnos?sucursal=${sucursal.codigo}`} data-testid="reporte-turnos">Reporte de turnos</Link>
            ) : null}
            {puedeVerReporteVisitas ? (
              <Link className="boton" href={`/reportes/visitas?sucursal=${sucursal.codigo}`} data-testid="reporte-visitas">Visitas y cobros</Link>
            ) : null}
            {puedeConsultarGastos ? (
              <Link className="boton" href={`/reportes/gastos?sucursal=${sucursal.codigo}`} data-testid="reporte-gastos">Reporte de gastos</Link>
            ) : null}
            {puedeVerExpedientes ? (
              <Link className="boton" href={`/reportes/expedientes?sucursal=${sucursal.codigo}`} data-testid="reporte-expedientes">Reporte de expedientes</Link>
            ) : null}
            {puedeVerUsuarios ? (
              <Link className="boton" href={`/reportes/usuarios?sucursal=${sucursal.codigo}`} data-testid="reporte-usuarios">Usuarios y accesos</Link>
            ) : null}
          </Grupo>
          <Grupo clave="configuracion" titulo="Configuración de la sucursal">
            {puedeEditar || puedeDesactivar ? (
              <Link className="boton" href={`/sucursales/${sucursal.codigo}/editar`} data-testid="editar-sucursal">
                {puedeEditar ? "Editar sucursal" : sucursal.estadoOperativo === "inactiva" ? "Reactivar sucursal" : "Desactivar sucursal"}
              </Link>
            ) : null}
            {puedeConfigurarCustodia ? (
              <Link className="boton" href={`/sucursales/${sucursal.codigo}/custodia/configurar`} data-testid="configurar-custodia">Custodia de sobres</Link>
            ) : null}
            {puedeCobertura ? (
              <Link className="boton" href={`/sucursales/${sucursal.codigo}/cobertura`} data-testid="cobertura">Cobertura del historial</Link>
            ) : null}
          </Grupo>
        </>
      ) : null}

      {sucursal.perfiles.map((perfil) => {
        const vista = VISTAS[perfil];
        return (
          <section key={perfil} className="tarjeta" data-perfil={perfil}>
            <p className="etiqueta-perfil">Vista de {NOMBRE_PERFIL[perfil]}</p>
            <p>{vista?.descripcion ?? "Este perfil todavía no tiene pantallas en esta etapa."}</p>
            {vista?.pendientes.length ? (
              <ul className="pendientes">
                {vista.pendientes.map((p) => (
                  <li key={p}><span>{p}</span><span className="chip-pendiente">Aún no disponible</span></li>
                ))}
              </ul>
            ) : null}
          </section>
        );
      })}

      {/* Cerrado al entrar; se abre para consultarlo (26 nov 2026). */}
      <details className="grupo-menu" data-testid="grupo-permisos">
        <summary data-testid="abrir-grupo-permisos"><span>Lo que puedes hacer en esta sucursal</span></summary>
        <div className="grupo-contenido">
          <ul data-testid="permisos-sucursal">
            {permisos.map((p) => <li key={p.clave}>{p.descripcion} <span className="sub mono">{p.clave}</span></li>)}
          </ul>
          <p className="sub">Calculado en el servidor a partir de tus perfiles, alcance y facultades vigentes.</p>
        </div>
      </details>

      {historial ? (
        <section className="tarjeta" aria-labelledby="titulo-historial" data-testid="historial-sucursal">
          <h2 id="titulo-historial" className="titulo-seccion">Historial</h2>
          <ol className="historial">
            {historial.map((h) => (
              <li key={h.id}>
                <strong>{ACCIONES[h.accion] ?? h.accion}</strong>
                <span className="sub"> · {fechaHora.format(h.en)} · {h.usuario ?? "Sistema"}</span>
                {h.motivo ? <div>Motivo: {h.motivo}</div> : null}
                {h.accion !== "crear" ? (
                  <ul className="historial-cambios">
                    {Object.entries(h.cambios as Record<string, { antes: unknown; despues: unknown }>).map(([campo, c]) => (
                      <li key={campo}>
                        {CAMPOS[campo] ?? campo}: {mostrar(campo, c.antes)} → {mostrar(campo, c.despues)}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </main>
  );
}

/**
 * Grupo desplegable del menú de la sucursal (aprobado el 26 nov 2026). Solo aparece si tiene algún botón (según los
 * permisos de la persona); el encabezado muestra únicamente cuántos pendientes hay, no cuántos botones.
 */
function Grupo({ clave, titulo, abierto = false, pendientes = 0, children }: {
  clave: string; titulo: string; abierto?: boolean; pendientes?: number; children: ReactNode;
}) {
  const botones = (Array.isArray(children) ? children : [children]).filter(Boolean);
  if (!botones.length) return null;
  return (
    <details className="grupo-menu" open={abierto} data-testid={`grupo-${clave}`}>
      <summary data-testid={`abrir-grupo-${clave}`}>
        <span>{titulo}</span>
        {pendientes ? <span className="grupo-pendientes" data-testid={`pendientes-${clave}`}>{pendientes} {pendientes === 1 ? "pendiente" : "pendientes"}</span> : null}
      </summary>
      <div className="grupo-botones">{botones}</div>
    </details>
  );
}

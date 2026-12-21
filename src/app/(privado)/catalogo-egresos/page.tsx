import Link from "next/link";
import { notFound } from "next/navigation";
import { FormularioCatalogo, type Opcion } from "@/components/CatalogoEgresos";
import { NOMBRE_TIPO, pantallaCatalogo, TIPOS_CREABLES, type CambioCatalogo } from "@/lib/catalogo-egresos";
import { obtenerBaseDatos } from "@/lib/db";
import { requerirSesion } from "@/lib/sesion-servidor";

export const metadata = { title: "Catálogo de egresos · Fitnessland" };

const fechaHora = new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", dateStyle: "medium", timeStyle: "short" });
const ACCION: Record<CambioCatalogo["accion"], string> = {
  crear: "Creó", renombrar: "Renombró", desactivar: "Desactivó", reactivar: "Reactivó", restringir: "Marcó como restringida la", quitar_restriccion: "Quitó la restricción de la",
  marcar_aparte: "Indicó «Va en solicitud aparte» en la", quitar_aparte: "Quitó «Va en solicitud aparte» de la",
  requerir_periodo: "Indicó «Requiere periodo» en la", quitar_periodo: "Quitó «Requiere periodo» de la",
};
const NIVEL: Record<CambioCatalogo["nivel"], string> = { grupo: "grupo", cuenta: "cuenta principal", subcuenta: "subcuenta" };

/** Catálogo operativo de egresos (7 dic 2026): solo Dirección con alcance general; vista previa, motivo e historial. */
export default async function CatalogoEgresos({ searchParams }: PageProps<"/catalogo-egresos">) {
  const sesion = await requerirSesion();
  const { aviso, codigo, n } = await searchParams;
  const k = typeof n === "string" ? n : "";
  const p = await pantallaCatalogo(obtenerBaseDatos()!, sesion.usuarioId);
  if (!p) notFound();
  const editables = p.grupos.filter((g) => !g.dePrueba);
  const grupos: Opcion[] = editables.filter((g) => g.activo).map((g) => ({ valor: g.codigo, texto: `${g.codigo} · ${g.nombre}` }));
  const cuentas: Opcion[] = editables.filter((g) => g.activo).flatMap((g) => g.cuentas.filter((c) => c.activa)
    .map((c) => ({ valor: c.codigo, texto: `${c.codigo} · ${g.nombre} › ${c.nombre}` })));
  const todos = (soloActivos: boolean): Opcion[] => editables.flatMap((g) => [
    ...(!soloActivos || g.activo ? [{ valor: g.codigo, texto: `${g.codigo} · ${g.nombre}${g.activo ? "" : " (desactivado)"}` }] : []),
    ...g.cuentas.flatMap((c) => [
      ...(!soloActivos || c.activa ? [{ valor: c.codigo, texto: `${c.codigo} · ${c.nombre}${c.activa ? "" : " (desactivada)"}` }] : []),
      ...c.subcuentas.filter((s) => !soloActivos || s.activa).map((s) => ({ valor: s.codigo, texto: `${s.codigo} · ${s.nombre}${s.activa ? "" : " (desactivada)"}` })),
    ]),
  ]);
  const inactivos: Opcion[] = editables.flatMap((g) => [
    ...(!g.activo ? [{ valor: g.codigo, texto: `${g.codigo} · ${g.nombre}` }] : []),
    ...g.cuentas.flatMap((c) => [
      ...(!c.activa ? [{ valor: c.codigo, texto: `${c.codigo} · ${c.nombre}` }] : []),
      ...c.subcuentas.filter((s) => !s.activa).map((s) => ({ valor: s.codigo, texto: `${s.codigo} · ${s.nombre}` })),
    ]),
  ]);
  const sinPeriodo: Opcion[] = editables.flatMap((g) => g.cuentas.flatMap((c) => c.subcuentas.filter((x) => x.activa && !x.requierePeriodo)
    .map((x) => ({ valor: x.codigo, texto: `${x.codigo} · ${g.nombre} › ${c.nombre} › ${x.nombre}` }))));
  const conPeriodo: Opcion[] = editables.flatMap((g) => g.cuentas.flatMap((c) => c.subcuentas.filter((x) => x.requierePeriodo)
    .map((x) => ({ valor: x.codigo, texto: `${x.codigo} · ${g.nombre} › ${c.nombre} › ${x.nombre}` }))));
  const sinAparte: Opcion[] = editables.flatMap((g) => g.cuentas.filter((c) => c.activa && !c.solicitudAparte).map((c) => ({ valor: c.codigo, texto: `${c.codigo} · ${g.nombre} › ${c.nombre}` })));
  const conAparte: Opcion[] = editables.flatMap((g) => g.cuentas.filter((c) => c.solicitudAparte).map((c) => ({ valor: c.codigo, texto: `${c.codigo} · ${g.nombre} › ${c.nombre}` })));
  const restringibles: Opcion[] = editables.flatMap((g) => g.cuentas.filter((c) => c.activa && !c.restringida).map((c) => ({ valor: c.codigo, texto: `${c.codigo} · ${g.nombre} › ${c.nombre}` })));
  const restringidas: Opcion[] = editables.flatMap((g) => g.cuentas.filter((c) => c.restringida).map((c) => ({ valor: c.codigo, texto: `${c.codigo} · ${g.nombre} › ${c.nombre}` })));
  const tipos: Opcion[] = TIPOS_CREABLES.map((t) => ({ valor: t, texto: NOMBRE_TIPO[t] }));
  return (
    <main className="contenedor contenedor-medio">
      <p className="sub"><Link href="/">← Inicio</Link></p>
      <h1 className="cabecera-titulo">Catálogo de egresos</h1>
      <p className="sub">
        Solo datos ficticios. Catálogo operativo para clasificar las salidas de dinero y comparar sucursales: no es contabilidad y el tipo de
        egreso no decide cómo se contabiliza. Lo administra Dirección con alcance general. Los códigos los asigna la plataforma y no se
        reutilizan; nada se borra ni se mueve de lugar.
      </p>
      {aviso === "guardado" ? <p className="aviso aviso-ok" role="status" data-testid="aviso-catalogo">Cambio guardado con tu motivo{typeof codigo === "string" ? ` (${codigo})` : ""}.</p> : null}

      <section className="tarjeta" aria-labelledby="t-arbol" data-testid="catalogo-arbol">
        <h2 id="t-arbol" className="titulo-seccion">Catálogo actual</h2>
        <table className="tabla-simple">
          <thead><tr><th>Código</th><th>Nombre</th><th>Estado</th></tr></thead>
          <tbody>
            {p.grupos.flatMap((g) => [
              <tr key={g.codigo} data-codigo={g.codigo}>
                <td><strong>{g.codigo}</strong></td>
                <td><strong>{g.nombre}</strong>{g.nombre !== NOMBRE_TIPO[g.tipo] ? <span className="sub"> · {NOMBRE_TIPO[g.tipo]}</span> : null}</td>
                <td>{g.dePrueba ? "De prueba · no se modifica aquí" : g.activo ? "Activo" : "Desactivado"}</td>
              </tr>,
              ...g.cuentas.flatMap((c) => [
                <tr key={c.codigo} data-codigo={c.codigo}>
                  <td>{c.codigo}</td><td>{c.nombre}</td>
                  <td>{g.dePrueba ? "" : !c.activa ? "Desactivada" : g.activo ? "Activa" : "No se puede elegir: su grupo está desactivado"}
                    {c.restringida ? <> · <strong data-testid="cuenta-restringida">Restringida</strong></> : null}
                    {c.solicitudAparte ? <> · <strong data-testid="cuenta-aparte">Va en solicitud aparte</strong></> : null}</td>
                </tr>,
                ...c.subcuentas.map((s) => (
                  <tr key={s.codigo} data-codigo={s.codigo}>
                    <td>{s.codigo}</td><td>{s.nombre}</td><td>{g.dePrueba ? "Se puede usar" : !s.activa ? "Desactivada" : c.activa && g.activo ? "Activa" : "No se puede elegir: su cuenta o grupo está desactivado"}
                      {s.requierePeriodo ? <> · <strong data-testid="subcuenta-requiere-periodo">Requiere periodo</strong></> : null}</td>
                  </tr>
                )),
              ]),
            ])}
          </tbody>
        </table>
        {editables.length ? null : <p className="sub" data-testid="catalogo-sin-real">El catálogo real todavía no se carga: solo existen las categorías de prueba.</p>}
      </section>

      <section className="tarjeta" aria-labelledby="t-agregar">
        <h2 id="t-agregar" className="titulo-seccion">Agregar</h2>
        <h3>Grupo</h3>
        <FormularioCatalogo key={`crear_grupo-${k}`} accion="crear_grupo" tipos={tipos} nombreTipo={NOMBRE_TIPO} />
        <h3>Cuenta principal</h3>
        {grupos.length ? <FormularioCatalogo key={`crear_cuenta-${k}`} accion="crear_cuenta" destinos={grupos} nombreTipo={NOMBRE_TIPO} /> : <p className="sub">Primero crea un grupo.</p>}
        <h3>Subcuenta</h3>
        {cuentas.length ? <FormularioCatalogo key={`crear_subcuenta-${k}`} accion="crear_subcuenta" destinos={cuentas} nombreTipo={NOMBRE_TIPO} /> : <p className="sub">Primero crea una cuenta principal.</p>}
      </section>

      {editables.length ? (
        <section className="tarjeta" aria-labelledby="t-cambiar">
          <h2 id="t-cambiar" className="titulo-seccion">Renombrar, desactivar o reactivar</h2>
          <h3>Renombrar</h3>
          <FormularioCatalogo key={`renombrar-${k}`} accion="renombrar" destinos={todos(false)} nombreTipo={NOMBRE_TIPO} />
          <h3>Desactivar</h3>
          <p className="sub">Impide nuevas selecciones en todo lo que tiene debajo. Lo ya registrado conserva su subcuenta.</p>
          <FormularioCatalogo key={`desactivar-${k}`} accion="desactivar" destinos={todos(true)} nombreTipo={NOMBRE_TIPO} />
          <h3>Reactivar</h3>
          <p className="sub">Conserva el código y no cambia registros anteriores. Una subcuenta solo se puede elegir si su cuenta y su grupo también están activos.</p>
          {inactivos.length
            ? <FormularioCatalogo key={`reactivar-${k}`} accion="reactivar" destinos={inactivos} nombreTipo={NOMBRE_TIPO} />
            : <p className="sub" data-testid="sin-inactivos">No hay nada desactivado.</p>}
        </section>
      ) : null}

      {editables.length ? (
        <section className="tarjeta" aria-labelledby="t-restringidas" data-testid="seccion-restringidas">
          <h2 id="t-restringidas" className="titulo-seccion">Cuentas restringidas</h2>
          <p className="sub">
            Solo cuentas principales. Sus egresos se ocultan a quien no tenga acceso vigente (lo otorga Dirección general expresamente, por persona,
            cuentas, sucursales y vigencia). No cambia ningún registro.
          </p>
          <h3>Marcar como restringida</h3>
          {restringibles.length
            ? <FormularioCatalogo key={`restringir-${k}`} accion="restringir" destinos={restringibles} nombreTipo={NOMBRE_TIPO} />
            : <p className="sub">No hay cuentas activas sin marcar.</p>}
          <h3>Quitar la restricción</h3>
          {restringidas.length
            ? <FormularioCatalogo key={`quitar_restriccion-${k}`} accion="quitar_restriccion" destinos={restringidas} nombreTipo={NOMBRE_TIPO} />
            : <p className="sub" data-testid="sin-restringidas">No hay cuentas marcadas.</p>}
        </section>
      ) : null}

      {editables.length ? (
        <section className="tarjeta" aria-labelledby="t-aparte" data-testid="seccion-aparte">
          <h2 id="t-aparte" className="titulo-seccion">Va en solicitud aparte</h2>
          <p className="sub">
            Solo cuentas principales; sus subcuentas lo heredan. Una solicitud puede tener varias partidas de esa cuenta, pero ninguna de otra, aunque también
            sea restringida. Es independiente de la restricción. Cambiarlo no modifica lo ya registrado.
          </p>
          <h3>Indicar «Va en solicitud aparte»</h3>
          {sinAparte.length
            ? <FormularioCatalogo key={`marcar_aparte-${k}`} accion="marcar_aparte" destinos={sinAparte} nombreTipo={NOMBRE_TIPO} />
            : <p className="sub">No hay cuentas activas sin esa indicación.</p>}
          <h3>Quitar «Va en solicitud aparte»</h3>
          {conAparte.length
            ? <FormularioCatalogo key={`quitar_aparte-${k}`} accion="quitar_aparte" destinos={conAparte} nombreTipo={NOMBRE_TIPO} />
            : <p className="sub" data-testid="sin-aparte">Ninguna cuenta está marcada.</p>}
        </section>
      ) : null}

      {editables.length ? (
        <section className="tarjeta" aria-labelledby="t-periodo" data-testid="seccion-periodo">
          <h2 id="t-periodo" className="titulo-seccion">Requiere periodo</h2>
          <p className="sub">
            En las subcuentas que lo requieren, cada solicitud indica el periodo que cubre (fecha inicial y final; puede ser futuro). Es un dato aparte de la
            fecha del pago: no reparte el gasto por meses. Cambiarlo no modifica lo ya registrado.
          </p>
          <h3>Indicar «Requiere periodo»</h3>
          {sinPeriodo.length
            ? <FormularioCatalogo key={`requerir_periodo-${k}`} accion="requerir_periodo" destinos={sinPeriodo} nombreTipo={NOMBRE_TIPO} />
            : <p className="sub">No hay subcuentas activas sin esa indicación.</p>}
          <h3>Quitar «Requiere periodo»</h3>
          {conPeriodo.length
            ? <FormularioCatalogo key={`quitar_periodo-${k}`} accion="quitar_periodo" destinos={conPeriodo} nombreTipo={NOMBRE_TIPO} />
            : <p className="sub" data-testid="sin-requiere-periodo">Ninguna subcuenta requiere periodo.</p>}
        </section>
      ) : null}

      <section className="tarjeta" aria-labelledby="t-historial" data-testid="historial-catalogo">
        <h2 id="t-historial" className="titulo-seccion">Historial</h2>
        {p.historial.length ? (
          <table className="tabla-simple">
            <thead><tr><th>Fecha y hora</th><th>Cambio</th><th>Motivo</th><th>Cuenta</th></tr></thead>
            <tbody>
              {p.historial.map((h, i) => (
                <tr key={i} data-testid="cambio-catalogo">
                  <td>{fechaHora.format(h.en)}</td>
                  <td>{ACCION[h.accion]} {NIVEL[h.nivel]} {h.codigo}{h.accion === "crear" ? ` «${h.nombreNuevo}»` : ""}{h.accion === "renombrar" ? `: «${h.nombreAnterior}» → «${h.nombreNuevo}»` : ""}</td>
                  <td>{h.motivo}</td><td>{h.por}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="sub">Todavía no hay cambios.</p>}
        <p className="sub">El historial no se edita ni se borra.</p>
      </section>
    </main>
  );
}

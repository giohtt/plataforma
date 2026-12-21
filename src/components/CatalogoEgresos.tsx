"use client";

import { useActionState } from "react";
import { accionCatalogo } from "@/app/acciones-catalogo";
import type { AccionCatalogo, PreviaCatalogo, TipoEgreso } from "@/lib/catalogo-egresos";

export type Opcion = { valor: string; texto: string };

const TITULO: Record<AccionCatalogo, string> = {
  crear_grupo: "Crear grupo", crear_cuenta: "Crear cuenta principal", crear_subcuenta: "Crear subcuenta",
  renombrar: "Renombrar", desactivar: "Desactivar", reactivar: "Reactivar",
  restringir: "Marcar como restringida", quitar_restriccion: "Quitar la restricción",
  requerir_periodo: "Indicar «Requiere periodo»", quitar_periodo: "Quitar «Requiere periodo»",
  marcar_aparte: "Indicar «Va en solicitud aparte»", quitar_aparte: "Quitar «Va en solicitud aparte»",
};

function Previa({ p, nombreTipo }: { p: PreviaCatalogo; nombreTipo: Record<TipoEgreso, string> }) {
  return (
    <>
      <p><strong>Vista previa · {TITULO[p.accion]}</strong></p>
      <p data-testid="previa-codigo">Código: <strong>{p.codigo}</strong>{p.accion.startsWith("crear") ? " (lo asigna la plataforma; no se reutiliza)" : ""}</p>
      <p data-testid="previa-ruta">Ubicación: {p.ruta.join(" › ")}</p>
      {p.tipo ? <p>Tipo de egreso: {nombreTipo[p.tipo]}. Organiza los movimientos; no decide cómo se contabilizan.</p> : null}
      {p.accion === "renombrar" ? (
        <p data-testid="previa-nombres">«{p.nombreAnterior}» → «{p.nombreNuevo}». Lo ya registrado conserva el nombre con que se registró.</p>
      ) : null}
      {p.accion === "desactivar" ? (
        <p data-testid="previa-efecto">
          Dejan de poder elegirse {p.subcuentasAfectadas} subcuenta(s) activa(s). {p.gastosRegistrados} gasto(s) ya registrado(s) con ellas
          las conservan, igual que las solicitudes pendientes; si alguien corrige una, tendrá que elegir una subcuenta activa. No se borra nada
          y se puede reactivar después con motivo.
        </p>
      ) : null}
      {p.accion === "crear_subcuenta" ? (
        <p data-testid="previa-requiere-periodo">{p.requierePeriodo ? "Requiere periodo: sí (fecha inicial y final en cada solicitud)." : "Requiere periodo: no (el periodo es opcional)."}</p>
      ) : null}
      {p.aparte ? (
        <div data-testid="previa-aparte">
          <p>
            {p.accion === "marcar_aparte"
              ? `Desde ahora, sus ${p.aparte.subcuentas} subcuenta(s) solo podrán ir con partidas de esta misma cuenta, nunca con las de otra (aunque también sea restringida). No la marca como restringida.`
              : "Desde ahora, sus partidas podrán ir junto con las de otras cuentas (si las demás reglas lo permiten)."}
          </p>
          <p>
            No reescribe lo ya registrado: <strong>{p.aparte.sinPagar}</strong> solicitud(es) sin pagar de esta cuenta quedan como están; si se corrigen,
            se aplica la regla vigente y se conserva la versión anterior.
          </p>
        </div>
      ) : null}
      {p.periodo ? (
        <div data-testid="previa-periodo">
          <p>
            {p.accion === "requerir_periodo"
              ? "Desde ahora, cada solicitud o corrección con esta subcuenta deberá indicar el periodo que cubre (fecha inicial y final)."
              : "Desde ahora, el periodo será opcional en esta subcuenta."}
          </p>
          <p>
            No modifica ni invalida lo ya registrado: <strong>{p.periodo.sinPagar}</strong> solicitud(es) sin pagar la usan y quedan como están; si se
            corrigen, se aplica la regla vigente y se conserva la versión anterior.
          </p>
        </div>
      ) : null}
      {p.restriccion && p.accion === "restringir" ? (
        <div data-testid="previa-restriccion">
          <p>
            <strong>{p.restriccion.gastos}</strong> gasto(s) registrado(s) con sus subcuentas dejarán de verse para quien no tenga acceso vigente:
            en listas, detalle, avisos, reportes y descargas. No cambia ningún registro; en caja sus importes siguen contando, solo agregados.
          </p>
          {p.restriccion.sucursales.length ? <p data-testid="previa-sucursales">Sucursales: {p.restriccion.sucursales.join(", ")}.</p> : null}
          <p data-testid="previa-dejan-de-ver">
            Dejan de verlos: {p.restriccion.cambianDeVista.length
              ? `${p.restriccion.cambianDeVista.slice(0, 50).join(", ")}${p.restriccion.cambianDeVista.length > 50 ? " y más" : ""}`
              : "nadie"}.
          </p>
          {p.restriccion.sinAccesoQuienMarca ? (
            <p className="aviso aviso-error" data-testid="previa-sin-acceso-propio">
              Tú todavía no tienes acceso vigente a esta cuenta: también dejarás de ver sus egresos. El acceso se otorga aparte, desde la ficha de la persona.
            </p>
          ) : null}
          <p className="sub">Lo descargado antes (Excel o PDF) no se puede recuperar: la restricción solo aplica a lo que se consulte o descargue desde ahora.</p>
          <p data-testid="previa-con-acceso">
            Con acceso vigente a esta cuenta: {p.restriccion.conAcceso.length ? p.restriccion.conAcceso.join("; ") : "nadie (ni Dirección general, si no se otorgó expresamente)"}.
          </p>
          <p data-testid="previa-obligaciones">
            {p.restriccion.obligaciones} obligación(es) en curso (anticipos, cambio o reembolsos) se seguirán atendiendo en «Mis obligaciones», sin mostrar el egreso.
            Mientras exista la restricción no se pagan de la bolsa o el cajón ni se entregan anticipos nuevos de esta cuenta.
          </p>
        </div>
      ) : null}
      {p.restriccion && p.accion === "quitar_restriccion" ? (
        <div data-testid="previa-restriccion">
          <p>
            <strong>{p.restriccion.gastos}</strong> gasto(s) registrado(s) con sus subcuentas volverán a verse para todas las personas con permiso de consultar
            gastos en su sucursal, también en reportes y descargas. No cambia ningún registro.
          </p>
          {p.restriccion.sucursales.length ? <p data-testid="previa-sucursales">Sucursales: {p.restriccion.sucursales.join(", ")}.</p> : null}
          <p data-testid="previa-dejan-de-ver">
            Vuelven a verlos: {p.restriccion.cambianDeVista.length
              ? `${p.restriccion.cambianDeVista.slice(0, 50).join(", ")}${p.restriccion.cambianDeVista.length > 50 ? " y más" : ""}`
              : "nadie más"}.
          </p>
          <p data-testid="previa-con-acceso">Hoy tienen acceso: {p.restriccion.conAcceso.length ? p.restriccion.conAcceso.join("; ") : "nadie"}.</p>
          <p data-testid="previa-obligaciones">{p.restriccion.obligaciones} obligación(es) en curso volverán a atenderse en el detalle de cada gasto.</p>
        </div>
      ) : null}
      {p.accion === "reactivar" ? (
        <p data-testid="previa-efecto">
          Conserva su código {p.codigo} y no cambia ningún registro anterior. Vuelven a poder elegirse {p.quedanDisponibles} subcuenta(s).
          {p.superiorInactivo ? " Su nivel superior sigue desactivado: no se podrá elegir hasta reactivarlo también." : ""}
          {p.nivel !== "subcuenta" ? " Lo que se desactivó aparte debajo sigue desactivado." : ""}
        </p>
      ) : null}
    </>
  );
}

/** Un cambio al catálogo: primero la vista previa, después confirmar con el motivo. */
export function FormularioCatalogo({ accion, destinos, tipos, nombreTipo }: {
  accion: AccionCatalogo; destinos?: Opcion[]; tipos?: Opcion[]; nombreTipo: Record<TipoEgreso, string>;
}) {
  const [estado, enviar, enviando] = useActionState(accionCatalogo, null);
  const v = estado?.valores;
  const id = (c: string) => `${accion}-${c}`;
  return (
    <form action={enviar} className="formulario" noValidate key={estado?.intento ?? 0} data-testid={`formulario-${accion}`} data-intento={estado?.intento ?? 0}>
      {estado?.error ? <p className="aviso aviso-error" role="alert">{estado.error}</p> : null}
      <input type="hidden" name="accion" value={accion} />
      {tipos ? (
        <div className="campo">
          <label htmlFor={id("tipo")}>Tipo de egreso</label>
          <select id={id("tipo")} name="tipo" defaultValue={v?.tipo ?? ""} aria-invalid={estado?.errores?.tipo ? true : undefined}>
            <option value="">Elige…</option>
            {tipos.map((t) => <option key={t.valor} value={t.valor}>{t.texto}</option>)}
          </select>
          {estado?.errores?.tipo ? <span className="campo-error">{estado.errores.tipo}</span> : null}
        </div>
      ) : null}
      {destinos ? (
        <div className="campo">
          <label htmlFor={id("destino")}>{accion === "crear_cuenta" ? "Grupo" : accion === "crear_subcuenta" || accion === "restringir" || accion === "quitar_restriccion" || accion === "marcar_aparte" || accion === "quitar_aparte" ? "Cuenta principal"
            : accion === "requerir_periodo" || accion === "quitar_periodo" ? "Subcuenta" : "Elemento del catálogo"}</label>
          <select id={id("destino")} name="destino" defaultValue={v?.destino ?? ""} aria-invalid={estado?.errores?.destino ? true : undefined}>
            <option value="">Elige…</option>
            {destinos.map((t) => <option key={t.valor} value={t.valor}>{t.texto}</option>)}
          </select>
          {estado?.errores?.destino ? <span className="campo-error">{estado.errores.destino}</span> : null}
        </div>
      ) : null}
      {!["desactivar", "reactivar", "restringir", "quitar_restriccion", "requerir_periodo", "quitar_periodo", "marcar_aparte", "quitar_aparte"].includes(accion) ? (
        <div className="campo">
          <label htmlFor={id("nombre")}>{accion === "renombrar" ? "Nombre nuevo" : "Nombre"}</label>
          <input id={id("nombre")} name="nombre" maxLength={80} defaultValue={v?.nombre ?? ""} aria-invalid={estado?.errores?.nombre ? true : undefined} />
          {estado?.errores?.nombre ? <span className="campo-error">{estado.errores.nombre}</span> : null}
        </div>
      ) : null}
      {accion === "crear_subcuenta" ? (
        <label className="opcion" data-testid="requiere-periodo">
          <input type="checkbox" name="requierePeriodo" value="si" defaultChecked={v?.requierePeriodo === "si"} />
          Requiere periodo: cada solicitud con esta subcuenta debe indicar el periodo que cubre (fecha inicial y final)
        </label>
      ) : null}
      <div className="campo">
        <label htmlFor={id("motivo")}>Motivo (obligatorio)</label>
        <textarea id={id("motivo")} name="motivo" maxLength={300} defaultValue={v?.motivo ?? ""} aria-invalid={estado?.errores?.motivo ? true : undefined} />
        {estado?.errores?.motivo ? <span className="campo-error">{estado.errores.motivo}</span> : null}
      </div>
      {estado?.previa ? (
        <div className="aviso aviso-info" data-testid={`vista-previa-${accion}`}>
          <Previa p={estado.previa} nombreTipo={nombreTipo} />
          <input type="hidden" name="confirmar" value="si" />
          <input type="hidden" name="codigoEsperado" value={estado.previa.codigo} />
          <input type="hidden" name="nombreEsperado" value={estado.previa.nombreNuevo ?? ""} />
          <input type="hidden" name="requierePeriodoEsperado" value={estado.previa.requierePeriodo ? "si" : ""} />
          {accion === "quitar_restriccion" ? (
            <label className="opcion" data-testid="confirmar-quitar">
              <input type="checkbox" name="confirmarQuitar" value="si" />
              Entiendo que estos egresos volverán a verse para quien tenga permiso de consultar gastos
            </label>
          ) : null}
          <button className="boton boton-principal" type="submit" disabled={enviando}>{enviando ? "Guardando…" : "Confirmar y guardar"}</button>
        </div>
      ) : (
        <button className="boton" type="submit" disabled={enviando}>{enviando ? "Revisando…" : "Ver vista previa"}</button>
      )}
    </form>
  );
}

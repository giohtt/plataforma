"use client";

import { useActionState } from "react";
import { accionCatalogo } from "@/app/acciones-catalogo";
import type { AccionCatalogo, PreviaCatalogo, TipoEgreso } from "@/lib/catalogo-egresos";

export type Opcion = { valor: string; texto: string };

const TITULO: Record<AccionCatalogo, string> = {
  crear_grupo: "Crear grupo", crear_cuenta: "Crear cuenta principal", crear_subcuenta: "Crear subcuenta",
  renombrar: "Renombrar", desactivar: "Desactivar", reactivar: "Reactivar",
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
          <label htmlFor={id("destino")}>{accion === "crear_cuenta" ? "Grupo" : accion === "crear_subcuenta" ? "Cuenta principal" : "Elemento del catálogo"}</label>
          <select id={id("destino")} name="destino" defaultValue={v?.destino ?? ""} aria-invalid={estado?.errores?.destino ? true : undefined}>
            <option value="">Elige…</option>
            {destinos.map((t) => <option key={t.valor} value={t.valor}>{t.texto}</option>)}
          </select>
          {estado?.errores?.destino ? <span className="campo-error">{estado.errores.destino}</span> : null}
        </div>
      ) : null}
      {accion !== "desactivar" && accion !== "reactivar" ? (
        <div className="campo">
          <label htmlFor={id("nombre")}>{accion === "renombrar" ? "Nombre nuevo" : "Nombre"}</label>
          <input id={id("nombre")} name="nombre" maxLength={80} defaultValue={v?.nombre ?? ""} aria-invalid={estado?.errores?.nombre ? true : undefined} />
          {estado?.errores?.nombre ? <span className="campo-error">{estado.errores.nombre}</span> : null}
        </div>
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
          <button className="boton boton-principal" type="submit" disabled={enviando}>{enviando ? "Guardando…" : "Confirmar y guardar"}</button>
        </div>
      ) : (
        <button className="boton" type="submit" disabled={enviando}>{enviando ? "Revisando…" : "Ver vista previa"}</button>
      )}
    </form>
  );
}

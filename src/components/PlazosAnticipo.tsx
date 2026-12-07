"use client";

import { useActionState } from "react";
import { accionPlazos } from "@/app/acciones-plazos";

const texto = (p: { horasComprobar: number; horasCambio: number } | null) =>
  p ? `${p.horasComprobar} h para comprobar · ${p.horasCambio} h para devolver el cambio` : "Sin configurar (no se entregan anticipos)";

/** Dirección configura los plazos: primero la vista previa, después confirmar con el motivo. */
export function FormularioPlazos({ codigo }: { codigo: string }) {
  const [estado, accion, enviando] = useActionState(accionPlazos, null);
  const v = estado?.valores;
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-plazos" data-intento={estado?.intento ?? 0}>
      {estado?.error ? <p className="aviso aviso-error" role="alert">{estado.error}</p> : null}
      <input type="hidden" name="codigo" value={codigo} />
      <div className="fila-campos">
        <div className="campo">
          <label htmlFor="horas-comprobar">Horas para comprobar la compra</label>
          <input id="horas-comprobar" name="horasComprobar" inputMode="numeric" defaultValue={v?.horasComprobar ?? ""} aria-invalid={estado?.errores?.horasComprobar ? true : undefined} />
          <span className="sub">Desde que se entrega el dinero.</span>
          {estado?.errores?.horasComprobar ? <span className="campo-error">{estado.errores.horasComprobar}</span> : null}
        </div>
        <div className="campo">
          <label htmlFor="horas-cambio">Horas para devolver el cambio</label>
          <input id="horas-cambio" name="horasCambio" inputMode="numeric" defaultValue={v?.horasCambio ?? ""} aria-invalid={estado?.errores?.horasCambio ? true : undefined} />
          <span className="sub">Desde que se comprueba la compra.</span>
          {estado?.errores?.horasCambio ? <span className="campo-error">{estado.errores.horasCambio}</span> : null}
        </div>
      </div>
      <div className="campo">
        <label htmlFor="motivo-plazos">Motivo (obligatorio)</label>
        <textarea id="motivo-plazos" name="motivo" maxLength={300} defaultValue={v?.motivo ?? ""} aria-invalid={estado?.errores?.motivo ? true : undefined} />
        {estado?.errores?.motivo ? <span className="campo-error">{estado.errores.motivo}</span> : null}
      </div>
      {estado?.previa ? (
        <div className="aviso aviso-info" data-testid="vista-previa-plazos">
          <p><strong>Vista previa</strong></p>
          <p>Antes: {texto(estado.previa.antes)}</p>
          <p>Después: {texto(estado.previa.despues)}</p>
          <p>Solo aplica a los anticipos que se entreguen después. Los ya entregados conservan sus condiciones.</p>
          <input type="hidden" name="confirmar" value="si" />
          <button className="boton boton-principal" type="submit" disabled={enviando}>{enviando ? "Guardando…" : "Confirmar y guardar"}</button>
        </div>
      ) : (
        <button className="boton" type="submit" disabled={enviando}>{enviando ? "Revisando…" : "Ver vista previa"}</button>
      )}
    </form>
  );
}

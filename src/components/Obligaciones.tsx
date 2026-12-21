"use client";

import { useActionState, useState } from "react";
import type { EstadoGasto } from "@/app/acciones-gastos";
import {
  accionAvisarErrorObligacion, accionComprobarObligacion, accionConfirmarRecepcion, accionConfirmarReembolsoObligacion, accionRecibirCambioObligacion,
  accionRegistrarExcedenteObligacion, accionRevisarAvisoObligacion, accionResponderPregunta,
} from "@/app/acciones-obligaciones";
import { CamposComprobante } from "@/components/Gastos";

const pesosMx = (v: string) => new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(Number(v));
function Aviso({ estado }: { estado: EstadoGasto }) {
  return estado?.error ? <p className="aviso aviso-error" role="alert">{estado.error}</p> : null;
}
function ErrorCampo({ estado, campo }: { estado: EstadoGasto; campo: string }) {
  const e = estado?.errores?.[campo];
  return e ? <span className="campo-error">{e}</span> : null;
}

export function FormularioConfirmarRecepcion({ referencia, importe }: { referencia: string; importe: string }) {
  const [estado, accion, enviando] = useActionState(accionConfirmarRecepcion, null);
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="obligacion-confirmar-recepcion">
      <Aviso estado={estado} />
      <input type="hidden" name="referencia" value={referencia} />
      <button className="boton boton-principal" type="submit" disabled={enviando}>Confirmo que recibí {pesosMx(importe)}</button>
    </form>
  );
}

/** Comprobar: lo pagado y su comprobante. Si sobra dinero, solo queda declarado: entra a caja cuando la responsable lo cuenta. */
export function FormularioComprobarObligacion({ referencia, entregado, desde, hoy, variasPartidas = false }: {
  referencia: string; entregado: string; desde: string; hoy: string;
  /** Varias partidas: declara lo que compró (sin catálogo); quien tiene acceso lo clasifica después. */
  variasPartidas?: boolean;
}) {
  const [estado, accion, enviando] = useActionState(accionComprobarObligacion, null);
  const [envio] = useState(() => crypto.randomUUID());
  const [gastado, setGastado] = useState(estado?.valores?.gastado ?? "");
  const g = Number(gastado.replace(/,/g, ""));
  const diferencia = Number.isFinite(g) && g > 0 ? Math.round((g - Number(entregado)) * 100) / 100 : null;
  const v = (c: string) => estado?.valores?.[c] ?? "";
  const [lineas, setLineas] = useState(() => Math.max(2, [1, 2, 3, 4, 5, 6, 7, 8].filter((i) => v(`declarada_${i}_descripcion`) || v(`declarada_${i}_importe`)).pop() ?? 0));
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="obligacion-comprobar">
      <Aviso estado={estado} />
      <input type="hidden" name="referencia" value={referencia} />
      <input type="hidden" name="envio" value={envio} />
      <div className="campos-fila">
        <div className="campo">
          <label htmlFor={`gastado-${referencia}`}>Cuánto se pagó al proveedor</label>
          <div className="importe"><span aria-hidden="true">$</span>
            <input id={`gastado-${referencia}`} name="gastado" inputMode="decimal" value={gastado} onChange={(e) => setGastado(e.target.value)}
                   aria-invalid={estado?.errores?.gastado ? true : undefined} />
          </div>
          <span className="sub" data-testid="obligacion-diferencia">
            {diferencia === null ? `Recibiste ${pesosMx(entregado)}.`
              : diferencia < 0 ? `Sobran ${pesosMx(String(-diferencia))}: los entregas a la responsable de caja; entran a caja cuando ella los cuenta y los recibe.`
              : diferencia > 0 ? `Pagaste ${pesosMx(String(diferencia))} más que el anticipo.`
              : "Justo lo entregado: no hay cambio."}
          </span>
          <ErrorCampo estado={estado} campo="gastado" />
        </div>
        <div className="campo">
          <label htmlFor={`pagadoEl-${referencia}`}>Fecha del pago al proveedor</label>
          <input id={`pagadoEl-${referencia}`} name="pagadoEl" type="date" min={desde} max={hoy} defaultValue={estado?.valores?.pagadoEl ?? hoy}
                 aria-invalid={estado?.errores?.pagadoEl ? true : undefined} />
          <ErrorCampo estado={estado} campo="pagadoEl" />
        </div>
      </div>
      <div className="campo">
        <label htmlFor={`aQuien-${referencia}`}>A quién se pagó (opcional)</label>
        <input id={`aQuien-${referencia}`} name="aQuien" maxLength={120} defaultValue={estado?.valores?.aQuien ?? ""} aria-invalid={estado?.errores?.aQuien ? true : undefined} />
        <ErrorCampo estado={estado} campo="aQuien" />
      </div>
      {diferencia !== null && diferencia > 0 ? (
        <div className="campo" data-testid="obligacion-excedente">
          <label className="opcion">
            <input type="checkbox" name="cubrio" value={diferencia.toFixed(2)} />
            Estos {pesosMx(String(diferencia))} los cubrí con dinero personal
          </label>
          <span className="sub">
            Se pide como otra solicitud de la misma compra: la autoriza quien tiene acceso y facultad. Declararlo no la autoriza ni
            autoriza su reembolso, que se decide aparte.
          </span>
          <ErrorCampo estado={estado} campo="cubrio" />
        </div>
      ) : null}
      {variasPartidas ? (
        <fieldset className="campo campo-grupo" data-testid="obligacion-declaradas">
          <input type="hidden" name="varias" value="si" />
          <legend>Qué compraste</legend>
          <p className="sub">
            Una línea por cosa, con su importe; deben sumar lo que pagaste al proveedor. Si pusiste dinero de tu bolsillo, indica en qué líneas y cuánto.
            Alguien con acceso asigna después la clasificación; no modifica lo que registras.
          </p>
          {Array.from({ length: lineas }, (_, n) => n + 1).map((i) => (
            <div className="campos-fila" key={i} data-testid={`declarada-${i}`}>
              <div className="campo">
                <label htmlFor={`declarada-${referencia}-${i}-descripcion`}>Qué compraste ({i})</label>
                <input id={`declarada-${referencia}-${i}-descripcion`} name={`declarada_${i}_descripcion`} maxLength={120} defaultValue={v(`declarada_${i}_descripcion`)} />
              </div>
              <div className="campo">
                <label htmlFor={`declarada-${referencia}-${i}-importe`}>Importe ({i})</label>
                <div className="importe"><span aria-hidden="true">$</span>
                  <input id={`declarada-${referencia}-${i}-importe`} name={`declarada_${i}_importe`} inputMode="decimal" defaultValue={v(`declarada_${i}_importe`)} />
                </div>
              </div>
              {diferencia !== null && diferencia > 0 ? (
                <div className="campo">
                  <label htmlFor={`declarada-${referencia}-${i}-excedente`}>De tu bolsillo ({i})</label>
                  <div className="importe"><span aria-hidden="true">$</span>
                    <input id={`declarada-${referencia}-${i}-excedente`} name={`declarada_${i}_excedente`} inputMode="decimal" defaultValue={v(`declarada_${i}_excedente`)} />
                  </div>
                </div>
              ) : null}
            </div>
          ))}
          {lineas < 8 ? <button type="button" className="boton" onClick={() => setLineas(lineas + 1)}>Agregar otra línea</button> : null}
          <ErrorCampo estado={estado} campo="declaradas" />
        </fieldset>
      ) : null}
      <CamposComprobante estado={estado} opcional={false} />
      <button className="boton boton-principal" type="submit" disabled={enviando}>{enviando ? "Registrando…" : "Comprobar anticipo"}</button>
    </form>
  );
}

/** La responsable vigente cuenta y recibe el cambio; puede ser una parte. Un mismo envío no registra dos entradas. */
export function FormularioRecibirCambioObligacion({ referencia, pendiente, entrega }: { referencia: string; pendiente: string; entrega: string }) {
  const [estado, accion, enviando] = useActionState(accionRecibirCambioObligacion, null);
  const [envio] = useState(() => crypto.randomUUID());
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="obligacion-recibir-cambio">
      <Aviso estado={estado} />
      <input type="hidden" name="referencia" value={referencia} />
      <input type="hidden" name="envio" value={envio} />
      <div className="campo">
        <label htmlFor={`importe-${referencia}`}>Cuánto contaste de {entrega}</label>
        <div className="importe"><span aria-hidden="true">$</span>
          <input id={`importe-${referencia}`} name="importe" inputMode="decimal" defaultValue={estado?.valores?.importe ?? ""} aria-invalid={estado?.errores?.importe ? true : undefined} />
        </div>
        <span className="sub">Faltan {pesosMx(pendiente)}. Si entrega una parte, registra lo que contaste: el resto sigue pendiente. Entra a caja una sola vez.</span>
        <ErrorCampo estado={estado} campo="importe" />
      </div>
      <button className="boton boton-principal" type="submit" disabled={enviando}>Recibir cambio</button>
    </form>
  );
}

/** Excedente autorizado: quien puso el dinero registra ese pago con dinero personal. Sin elegir persona, origen, importe ni fecha. */
export function FormularioRegistrarExcedente({ referencia, importe }: { referencia: string; importe: string }) {
  const [estado, accion, enviando] = useActionState(accionRegistrarExcedenteObligacion, null);
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="obligacion-registrar-excedente">
      <Aviso estado={estado} />
      <input type="hidden" name="referencia" value={referencia} />
      <p className="sub">Con la fecha del pago al proveedor. El reembolso lo decide Dirección aparte; no aumenta lo pagado al proveedor.</p>
      <button className="boton boton-principal" type="submit" disabled={enviando}>Registro que pagué {pesosMx(importe)} con dinero personal</button>
    </form>
  );
}

export function FormularioConfirmarReembolsoObligacion({ referencia, importe }: { referencia: string; importe: string }) {
  const [estado, accion, enviando] = useActionState(accionConfirmarReembolsoObligacion, null);
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="obligacion-confirmar-reembolso">
      <Aviso estado={estado} />
      <input type="hidden" name="referencia" value={referencia} />
      <button className="boton boton-principal" type="submit" disabled={enviando}>Confirmo que recibí el reembolso de {pesosMx(importe)}</button>
    </form>
  );
}

/** Solo una nota para Dirección: no cambia importes ni suspende plazos. */
export function FormularioAvisarError({ referencia }: { referencia: string }) {
  const [estado, accion, enviando] = useActionState(accionAvisarErrorObligacion, null);
  const [abierto, setAbierto] = useState(Boolean(estado?.error));
  if (!abierto) return <button type="button" className="boton" onClick={() => setAbierto(true)} data-testid="abrir-avisar-error">Hay un error en esta obligación</button>;
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="obligacion-avisar-error">
      <Aviso estado={estado} />
      <input type="hidden" name="referencia" value={referencia} />
      <div className="campo">
        <label htmlFor={`nota-${referencia}`}>Qué está mal</label>
        <textarea id={`nota-${referencia}`} name="nota" maxLength={300} defaultValue={estado?.valores?.nota ?? ""} aria-invalid={estado?.errores?.nota ? true : undefined} />
        <span className="sub">Lo revisa Dirección con acceso. No cambia importes ni detiene los plazos.</span>
        <ErrorCampo estado={estado} campo="nota" />
      </div>
      <button className="boton" type="submit" disabled={enviando}>Enviar aviso</button>
    </form>
  );
}

/** En el detalle del gasto, para Dirección con acceso. */
export function FormularioRevisarAviso({ codigo, clave, aviso }: { codigo: string; clave: string; aviso: string }) {
  const [estado, accion, enviando] = useActionState(accionRevisarAvisoObligacion, null);
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-revisar-aviso">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <input type="hidden" name="aviso" value={aviso} />
      <div className="campo">
        <label htmlFor={`revision-${aviso}`}>Revisión (obligatoria)</label>
        <textarea id={`revision-${aviso}`} name="nota" maxLength={300} defaultValue={estado?.valores?.nota ?? ""} aria-invalid={estado?.errores?.nota ? true : undefined} />
        <span className="sub">Si hace falta un ajuste, hazlo con los pasos normales del gasto: queda registrado.</span>
        <ErrorCampo estado={estado} campo="nota" />
      </div>
      <button className="boton" type="submit" disabled={enviando}>Guardar revisión</button>
    </form>
  );
}

/** Respuesta a una pregunta sobre lo que registró: queda registrada y no reemplaza lo declarado. */
export function FormularioResponderPregunta({ referencia, pregunta }: { referencia: string; pregunta: string }) {
  const [estado, accion, enviando] = useActionState(accionResponderPregunta, null);
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="obligacion-responder">
      <Aviso estado={estado} />
      <input type="hidden" name="referencia" value={referencia} />
      <input type="hidden" name="pregunta" value={pregunta} />
      <div className="campo">
        <label htmlFor={`respuesta-${pregunta}`}>Tu respuesta</label>
        <textarea id={`respuesta-${pregunta}`} name="respuesta" maxLength={300} defaultValue={estado?.valores?.respuesta ?? ""} aria-invalid={estado?.errores?.respuesta ? true : undefined} />
        <ErrorCampo estado={estado} campo="respuesta" />
      </div>
      <button className="boton" type="submit" disabled={enviando}>Enviar respuesta</button>
    </form>
  );
}

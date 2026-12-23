"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import {
  accionComprobarAnticipo, accionConfirmarAnticipo, accionConfirmarReembolso, accionCorregirGasto, accionDecidirReembolso, accionPagarReembolso, accionPresentarReembolso, accionDecidirGasto, accionEntregarAnticipo, accionPedirExcedente,
  accionRecibirCambioAnticipo, accionRegistrarComprobante, accionRegistrarGastoPagado, accionRegistrarPago, accionSolicitarGasto, type EstadoGasto,
  accionRevisarGasto, accionRelacionarDiferencia, accionCompraDividida, accionAmpliarPlazo, accionRevisarCambio, accionClasificarDesglose, accionAclararDesglose,
} from "@/app/acciones-gastos";
import {
  NOMBRE_ORIGEN, NOMBRE_RESULTADO_REVISION, REVISION_CON_MOTIVO, type AsuntoRevision, type LugarAnticipo, type OrigenPago, type OrigenReembolso, type ResultadoRevision,
} from "@/lib/datos-gasto";
import type { Categoria, LineaCompra, OpcionesGastoPagado, PartidaSolicitada, SucursalOpcion } from "@/lib/gastos";

function ErrorCampo({ estado, campo }: { estado: EstadoGasto; campo: string }) {
  const e = estado?.errores?.[campo];
  return e ? <span className="campo-error">{e}</span> : null;
}
function Aviso({ estado }: { estado: EstadoGasto }) {
  return estado?.error ? <p className="aviso aviso-error" role="alert">{estado.error}</p> : null;
}

/** Campos de una versión: concepto, categoría, importe, proveedor y nota. */
type PartidaInicial = { categoria: string; importe: string; periodo: { desde: string; hasta: string } | null };
const MAX_PARTIDAS = 8;

/**
 * Varias partidas en una solicitud (PR 6): una subcuenta e importe por línea, con su periodo si lo requiere. El importe
 * de la solicitud es la suma; los límites revisan la compra completa.
 */
function CamposPartidas({ estado, categorias, inicial, prefijo }: { estado: EstadoGasto; categorias: Categoria[]; inicial: PartidaInicial[]; prefijo: string }) {
  const v = (c: string, d = "") => estado?.valores?.[c] ?? d;
  const desdeEstado = Array.from({ length: MAX_PARTIDAS }, (_, n) => n + 1).filter((i) => v(`partida_${i}_categoria`) || v(`partida_${i}_importe`)).pop() ?? 0;
  const [n, setN] = useState(Math.max(2, desdeEstado, inicial.length));
  const [cats, setCats] = useState<Record<number, string>>(() => Object.fromEntries(Array.from({ length: MAX_PARTIDAS }, (_, k) => [k + 1, v(`partida_${k + 1}_categoria`, inicial[k]?.categoria ?? "")])));
  const [imps, setImps] = useState<Record<number, string>>(() => Object.fromEntries(Array.from({ length: MAX_PARTIDAS }, (_, k) => [k + 1, v(`partida_${k + 1}_importe`, inicial[k]?.importe ?? "")])));
  const total = Array.from({ length: n }, (_, k) => k + 1).reduce((t, i) => t + (Math.round(Number((imps[i] ?? "").replace(/,/g, "")) * 100) || 0), 0);
  return (
    <fieldset className="campo campo-grupo" data-testid="partidas" aria-invalid={estado?.errores?.partidas ? true : undefined}>
      <input type="hidden" name="varias" value="si" />
      <legend>Partidas</legend>
      {Array.from({ length: n }, (_, k) => k + 1).map((i) => {
        const req = categorias.find((c) => c.clave === cats[i])?.requierePeriodo ?? false;
        return (
          <div className="campos-fila" key={i} data-testid={`partida-${i}`}>
            <div className="campo">
              <label htmlFor={`${prefijo}partida-${i}-categoria`}>Subcuenta ({i})</label>
              <select id={`${prefijo}partida-${i}-categoria`} name={`partida_${i}_categoria`} value={cats[i]} onChange={(e) => setCats({ ...cats, [i]: e.target.value })}>
                <option value="">Elige una categoría…</option>
                {categorias.map((c) => <option key={c.clave} value={c.clave}>{c.nombre}{c.requierePeriodo ? " · requiere periodo" : ""}</option>)}
              </select>
            </div>
            <div className="campo">
              <label htmlFor={`${prefijo}partida-${i}-importe`}>Importe ({i})</label>
              <div className="importe"><span aria-hidden="true">$</span>
                <input id={`${prefijo}partida-${i}-importe`} name={`partida_${i}_importe`} inputMode="decimal" value={imps[i]} onChange={(e) => setImps({ ...imps, [i]: e.target.value })} />
              </div>
            </div>
            {req ? (
              <>
                <div className="campo">
                  <label htmlFor={`${prefijo}partida-${i}-desde`}>Periodo desde ({i})</label>
                  <input id={`${prefijo}partida-${i}-desde`} name={`partida_${i}_desde`} type="date" defaultValue={v(`partida_${i}_desde`, inicial[i - 1]?.periodo?.desde ?? "")} />
                </div>
                <div className="campo">
                  <label htmlFor={`${prefijo}partida-${i}-hasta`}>Hasta ({i})</label>
                  <input id={`${prefijo}partida-${i}-hasta`} name={`partida_${i}_hasta`} type="date" defaultValue={v(`partida_${i}_hasta`, inicial[i - 1]?.periodo?.hasta ?? "")} />
                </div>
              </>
            ) : null}
          </div>
        );
      })}
      {n < MAX_PARTIDAS ? <button type="button" className="boton" onClick={() => setN(n + 1)} data-testid="agregar-partida">Agregar otra partida</button> : null}
      <p data-testid="total-partidas">Importe de la solicitud (suma): <strong>{pesosMx((total / 100).toFixed(2))}</strong></p>
      <span className="sub">Una compra puede ir en varias subcuentas. Remuneraciones y otras cuentas marcadas van en solicitud aparte; no se mezclan restringidas con otras.</span>
      <ErrorCampo estado={estado} campo="partidas" />
    </fieldset>
  );
}

function CamposVersion({ estado, categorias, inicial, prefijo = "", varias = false }: {
  estado: EstadoGasto; categorias: Categoria[];
  /** Para ids únicos cuando hay dos formularios en la misma página. */
  prefijo?: string;
  inicial?: { concepto: string; categoria: string; importe: string; proveedor: string | null; nota: string | null; periodo?: { desde: string; hasta: string } | null;
              partidas?: PartidaInicial[] };
  /** Varias partidas disponibles en la plataforma (siguen bloqueadas hasta verificar todo el circuito). */
  varias?: boolean;
}) {
  const v = (c: string, d = "") => estado?.valores?.[c] ?? d;
  const [categoria, setCategoria] = useState(v("categoria", inicial?.categoria));
  const [dividir, setDividir] = useState(varias && (estado?.valores?.varias === "si" || (!estado && (inicial?.partidas?.length ?? 0) > 1)));
  const requiere = categorias.find((c) => c.clave === categoria)?.requierePeriodo ?? false;
  return (
    <>
      <div className="campo">
        <label htmlFor={`${prefijo}concepto`}>Qué se va a comprar o pagar</label>
        <input id={`${prefijo}concepto`} name="concepto" maxLength={120} defaultValue={v("concepto", inicial?.concepto)} aria-invalid={estado?.errores?.concepto ? true : undefined} />
        <ErrorCampo estado={estado} campo="concepto" />
      </div>
      {varias ? (
        <p>
          <button type="button" className="boton" onClick={() => setDividir(!dividir)} data-testid="dividir-partidas">
            {dividir ? "Volver a una sola subcuenta" : "Dividir en varias subcuentas"}
          </button>
        </p>
      ) : null}
      {dividir ? <CamposPartidas estado={estado} categorias={categorias} inicial={(inicial?.partidas?.length ?? 0) > 1 ? inicial!.partidas! : []} prefijo={prefijo} /> : <>
      <div className="campos-fila">
        <div className="campo">
          <label htmlFor={`${prefijo}categoria`}>Categoría</label>
          <select id={`${prefijo}categoria`} name="categoria" value={categoria} onChange={(e) => setCategoria(e.target.value)} aria-invalid={estado?.errores?.categoria ? true : undefined}>
            <option value="">Elige una categoría…</option>
            {categorias.map((c) => <option key={c.clave} value={c.clave}>{c.nombre}{c.requierePeriodo ? " · requiere periodo" : ""}</option>)}
          </select>
          {categorias.some((c) => c.dePrueba) ? <span className="sub">Categorías de prueba: la lista real está pendiente.</span> : null}
          <ErrorCampo estado={estado} campo="categoria" />
        </div>
        <div className="campo">
          <label htmlFor={`${prefijo}importe`}>Importe</label>
          <div className="importe"><span aria-hidden="true">$</span>
            <input id={`${prefijo}importe`} name="importe" inputMode="decimal" defaultValue={v("importe", inicial?.importe)} aria-invalid={estado?.errores?.importe ? true : undefined} />
          </div>
          <ErrorCampo estado={estado} campo="importe" />
        </div>
      </div>
      <fieldset className="campo" data-testid="periodo" aria-invalid={estado?.errores?.periodo ? true : undefined}>
        <legend>Periodo que cubre {requiere ? "(obligatorio en esta categoría)" : "(opcional)"}</legend>
        <div className="campos-fila">
          <div className="campo">
            <label htmlFor={`${prefijo}periodoDesde`}>Desde</label>
            <input id={`${prefijo}periodoDesde`} name="periodoDesde" type="date" defaultValue={v("periodoDesde", inicial?.periodo?.desde ?? "")} />
          </div>
          <div className="campo">
            <label htmlFor={`${prefijo}periodoHasta`}>Hasta</label>
            <input id={`${prefijo}periodoHasta`} name="periodoHasta" type="date" defaultValue={v("periodoHasta", inicial?.periodo?.hasta ?? "")} />
          </div>
        </div>
        <span className="sub">Por ejemplo, la renta de diciembre: del 1 al 31. Puede ser una fecha futura. No cambia la fecha del pago.</span>
        <ErrorCampo estado={estado} campo="periodo" />
      </fieldset>
      </>}
      <div className="campo">
        <label htmlFor={`${prefijo}proveedor`}>Proveedor o a quién se paga (opcional)</label>
        <input id={`${prefijo}proveedor`} name="proveedor" maxLength={120} defaultValue={v("proveedor", inicial?.proveedor ?? "")} aria-invalid={estado?.errores?.proveedor ? true : undefined} />
        <ErrorCampo estado={estado} campo="proveedor" />
      </div>
      <div className="campo">
        <label htmlFor={`${prefijo}nota`}>Nota (opcional)</label>
        <textarea id={`${prefijo}nota`} name="nota" maxLength={300} defaultValue={v("nota", inicial?.nota ?? "")} aria-invalid={estado?.errores?.nota ? true : undefined} />
        <ErrorCampo estado={estado} campo="nota" />
      </div>
    </>
  );
}

export function FormularioSolicitud({ codigo, sucursalId, categorias, sucursales, compras, varias = false }: {
  codigo: string; sucursalId: string; categorias: Categoria[]; sucursales: SucursalOpcion[];
  compras: { id: string; clave: string; concepto: string }[]; varias?: boolean;
}) {
  const [estado, accion, enviando] = useActionState(accionSolicitarGasto, null);
  const [envio] = useState(() => crypto.randomUUID());
  const [parte, setParte] = useState(estado?.valores?.parte === "si");
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-solicitud">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="envio" value={envio} />
      <CamposVersion estado={estado} categorias={categorias} varias={varias} />
      <div className="campo">
        <label htmlFor="paga">Sucursal que paga</label>
        <select id="paga" name="paga" defaultValue={estado?.valores?.paga ?? sucursalId} aria-invalid={estado?.errores?.paga ? true : undefined}>
          {sucursales.map((s) => <option key={s.id} value={s.id}>{s.id === sucursalId ? `${s.nombre} (esta sucursal)` : s.nombre}</option>)}
        </select>
        <span className="sub">El gasto se carga a esta sucursal; el dinero sale de la que paga.</span>
        <ErrorCampo estado={estado} campo="paga" />
      </div>
      <label className="opcion-revision">
        <input type="checkbox" name="parte" value="si" checked={parte} onChange={(e) => setParte(e.target.checked)} />
        <span>Es parte de una compra ya solicitada</span>
      </label>
      {parte ? (
        <div className="campo">
          <label htmlFor="compra">Compra original</label>
          <select id="compra" name="compra" defaultValue={estado?.valores?.compra ?? ""} aria-invalid={estado?.errores?.compra ? true : undefined}>
            <option value="">Elige la solicitud original…</option>
            {compras.map((c) => <option key={c.id} value={c.id}>{c.clave} · {c.concepto}</option>)}
          </select>
          <span className="sub">Una misma compra no se divide: se suma a la original para los límites.</span>
          <ErrorCampo estado={estado} campo="compra" />
        </div>
      ) : null}
      <p className="sub">Solicitar no mueve dinero ni autoriza el gasto.</p>
      <button className="boton boton-principal" type="submit" disabled={enviando}>{enviando ? "Enviando…" : "Enviar solicitud"}</button>
    </form>
  );
}

export function FormularioCorreccion({ codigo, clave, version, categorias, actual, varias = false }: {
  codigo: string; clave: string; version: number; categorias: Categoria[];
  actual: { concepto: string; categoria: string; importe: string; proveedor: string | null; nota: string | null; periodo?: { desde: string; hasta: string } | null;
            partidas?: PartidaInicial[] };
  varias?: boolean;
}) {
  const [estado, accion, enviando] = useActionState(accionCorregirGasto, null);
  const [abierto, setAbierto] = useState(false);
  if (!abierto && !estado) {
    return <button className="boton" type="button" onClick={() => setAbierto(true)} data-testid="abrir-correccion">Corregir solicitud</button>;
  }
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-correccion">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <input type="hidden" name="version" value={version} />
      <h3>Corregir solicitud</h3>
      <p className="sub">Se guarda como versión {version + 1}; la versión {version} se conserva.</p>
      <CamposVersion estado={estado} categorias={categorias} inicial={actual} varias={varias} />
      <div className="campo">
        <label htmlFor="motivo">Motivo de la corrección (obligatorio)</label>
        <textarea id="motivo" name="motivo" maxLength={300} defaultValue={estado?.valores?.motivo ?? ""} aria-invalid={estado?.errores?.motivo ? true : undefined} />
        <ErrorCampo estado={estado} campo="motivo" />
      </div>
      {estado?.valores?.cambiaAcceso ? (
        <div className="aviso aviso-error" data-testid="correccion-acceso">
          <p><b>Cambia quién puede consultar esta solicitud.</b></p>
          {estado.valores.ganan ? <p>Ganan acceso: {estado.valores.ganan}.</p> : null}
          {estado.valores.pierden ? <p>Pierden acceso: {estado.valores.pierden}.</p> : null}
          {estado.valores.ganan ? <p data-testid="correccion-advertencia"><b>Estas personas podrán consultar también el historial y las clasificaciones anteriormente restringidas.</b></p> : null}
          <label className="casilla"><input type="checkbox" name="confirmo_acceso" value="si" data-testid="confirmo-acceso-correccion" />
            {estado.valores.ganan ? " Revisé quién gana o pierde acceso y confirmo que podrán consultar también el historial" : " Revisé quién pierde acceso y lo confirmo"}</label>
        </div>
      ) : null}
      <button className="boton boton-principal" type="submit" disabled={enviando}>{enviando ? "Guardando…" : "Guardar corrección"}</button>
    </form>
  );
}

/** Autorizar o rechazar la versión vigente, desde la cuenta de quien decide. Rechazar exige motivo. */
export function FormularioDecision({ codigo, clave, version, importe, sinAutorizar }: { codigo: string; clave: string; version: number; importe: string; sinAutorizar?: string }) {
  const [estado, accion, enviando] = useActionState(accionDecidirGasto, null);
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-decision">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <input type="hidden" name="version" value={version} />
      <h3>Decidir · versión {version} · {importe}</h3>
      <div className="campo">
        <label htmlFor="motivo-decision">Motivo (obligatorio para rechazar)</label>
        <textarea id="motivo-decision" name="motivo" maxLength={300} defaultValue={estado?.valores?.motivo ?? ""} aria-invalid={estado?.errores?.motivo ? true : undefined} />
        <ErrorCampo estado={estado} campo="motivo" />
      </div>
      <p className="sub">Se registra con tu cuenta, la fecha y la hora. Autorizar no mueve dinero: el pago se registra aparte.</p>
      {sinAutorizar ? <p className="aviso aviso-info" data-testid="autorizar-bloqueado">{sinAutorizar}</p> : null}
      <p className="fila-acciones">
        <button className="boton boton-principal" type="submit" name="decision" value="autorizado" disabled={enviando || Boolean(sinAutorizar)}>Autorizar</button>
        <button className="boton" type="submit" name="decision" value="rechazado" disabled={enviando}>Rechazar</button>
      </p>
    </form>
  );
}

/** Comprobante: ticket, nota o factura (folio opcional), o «sin comprobante» con motivo. Las fotos llegan con el almacenamiento. */
function CampoHora({ estado, id }: { estado: EstadoGasto; id: string }) {
  return (
    <div className="campo">
      <label htmlFor={id}>Hora del pago (opcional)</label>
      <input id={id} name="hora" type="time" defaultValue={estado?.valores?.hora ?? ""} aria-invalid={estado?.errores?.hora ? true : undefined} />
      <span className="sub">La declara quien registra. Sirve para comprobar si el pago fue después de la autorización; la fecha y hora del registro se guardan aparte.</span>
      <ErrorCampo estado={estado} campo="hora" />
    </div>
  );
}
export function CamposComprobante({ estado, opcional }: { estado: EstadoGasto; opcional: boolean }) {
  const [tipo, setTipo] = useState(estado?.valores?.tipo ?? "");
  return (
    <fieldset className="campo campo-grupo" data-testid="campos-comprobante">
      <legend>Comprobante</legend>
      <select aria-label="Tipo de comprobante" name="tipo" value={tipo} onChange={(e) => setTipo(e.target.value)} aria-invalid={estado?.errores?.tipo ? true : undefined}>
        {opcional ? <option value="">Lo agrego después</option> : <option value="">Elige…</option>}
        <option value="ticket">Ticket</option>
        <option value="nota">Nota</option>
        <option value="factura">Factura</option>
        <option value="sin">Sin comprobante</option>
      </select>
      <ErrorCampo estado={estado} campo="tipo" />
      {tipo && tipo !== "sin" ? (
        <div className="campo">
          <label htmlFor="folio">Folio o número (opcional)</label>
          <input id="folio" name="folio" maxLength={60} defaultValue={estado?.valores?.folio ?? ""} />
          <ErrorCampo estado={estado} campo="folio" />
        </div>
      ) : null}
      {tipo === "sin" ? (
        <div className="campo">
          <label htmlFor="motivoSin">Por qué no hay comprobante (obligatorio)</label>
          <textarea id="motivoSin" name="motivoSin" maxLength={300} defaultValue={estado?.valores?.motivoSin ?? ""} aria-invalid={estado?.errores?.motivoSin ? true : undefined} />
          <span className="sub">Queda «Sin comprobante · por revisar · Dirección».</span>
          <ErrorCampo estado={estado} campo="motivoSin" />
        </div>
      ) : null}
      <span className="sub">Las fotos del comprobante se agregarán cuando se active el almacenamiento.</span>
    </fieldset>
  );
}

/** Registrar el pago de un gasto autorizado, con los orígenes que esta persona puede usar ahora. */
const centavos = (v: string) => Math.round(Number(v.replace(/,/g, "")) * 100);
const MAS_SUBCUENTAS = [1, 2, 3];

/**
 * Desglose real de lo pagado (21 dic 2026), solo con varias partidas solicitadas. Mismo importe: se propone lo
 * solicitado y se confirma contra el comprobante (se puede ajustar). Importe distinto: se captura, sin propuesta. Una
 * subcuenta que no estaba en lo solicitado queda «Cambio en lo comprado · por revisar».
 */
function CamposDesglose({ estado, partidas, subcuentas, importe, excedente = "0" }: {
  estado: EstadoGasto; partidas: PartidaSolicitada[]; subcuentas: Categoria[]; importe: string;
  /** Si costó más que lo autorizado o entregado: la parte de cada línea que es excedente (suma la diferencia exacta). */
  excedente?: string;
}) {
  const solicitado = partidas.reduce((n, p) => n + centavos(p.importe), 0);
  const conExcedente = centavos(excedente) > 0;
  const mismo = !conExcedente && Number.isFinite(centavos(importe)) && centavos(importe) === solicitado;
  const [extra, setExtra] = useState(() => MAS_SUBCUENTAS.filter((i) => estado?.valores?.[`desglose_n_${i}_categoria`] || estado?.valores?.[`desglose_n_${i}_importe`]).length);
  const [nuevas, setNuevas] = useState<Record<number, string>>(() => Object.fromEntries(MAS_SUBCUENTAS.map((i) => [i, estado?.valores?.[`desglose_n_${i}_categoria`] ?? ""])));
  // Lo enviado vuelve al formulario tras un error, mientras el importe sea el mismo que se envió.
  const enviado = estado?.valores?.importe ?? estado?.valores?.gastado ?? estado?.valores?.importeReal;
  const v = (c: string) => (enviado === importe ? estado?.valores?.[c] : undefined);
  if (partidas.length < 2) return null;
  return (
    <fieldset className="campo campo-grupo" data-testid="desglose-pago" aria-invalid={estado?.errores?.desglose ? true : undefined}>
      <legend>Desglose real del comprobante</legend>
      <p className="sub" data-testid="desglose-indicacion">
        {mismo ? "Es el mismo importe solicitado: revisa la propuesta contra el comprobante, ajústala si hace falta y confírmala."
          : "El importe es distinto de lo solicitado: captura cuánto fue a cada subcuenta según el comprobante. No se reparte en forma proporcional."}
        {" "}Debe sumar exactamente {conExcedente ? "lo que costó la compra completa" : "lo pagado"}. Deja en cero lo que no se compró.
        {conExcedente ? ` Señala en cada línea qué parte es excedente: entre todas, exactamente ${pesosMx((centavos(excedente) / 100).toFixed(2))}. Cada importe se suma una sola vez.` : ""}
      </p>
      {partidas.map((p) => (
        <div className="campo" key={`${p.orden}-${mismo ? "p" : "c"}-${enviado === importe ? "e" : "n"}`}>
          <label htmlFor={`desglose-p-${p.orden}`}>{p.codigo} · {p.ruta}{p.periodo ? ` · periodo ${p.periodo.desde} a ${p.periodo.hasta}` : ""}</label>
          <div className="importe"><span aria-hidden="true">$</span>
            <input id={`desglose-p-${p.orden}`} name={`desglose_p_${p.orden}`} inputMode="decimal" data-testid={`desglose-partida-${p.orden}`}
                   defaultValue={v(`desglose_p_${p.orden}`) ?? (mismo ? p.importe : "")} />
          </div>
          <span className="sub">Solicitado: {pesosMx(p.importe)}. Si cambian los precios de lo mismo, registra lo real: se muestra la variación.</span>
          {conExcedente ? (
            <div className="importe"><span aria-hidden="true">De esto, excedente $</span>
              <input aria-label={`Parte del excedente: ${p.codigo}`} name={`desglose_x_${p.orden}`} inputMode="decimal" data-testid={`desglose-excedente-${p.orden}`}
                     defaultValue={v(`desglose_x_${p.orden}`) ?? ""} />
            </div>
          ) : null}
        </div>
      ))}
      {MAS_SUBCUENTAS.filter((i) => i <= extra).map((i) => {
        const sub = subcuentas.find((c) => c.clave === nuevas[i]);
        return (
          <div className="campos-fila" key={`n${i}`} data-testid={`desglose-nueva-${i}`}>
            <div className="campo">
              <label htmlFor={`desglose-n-${i}-categoria`}>Subcuenta que no estaba en lo solicitado</label>
              <select id={`desglose-n-${i}-categoria`} name={`desglose_n_${i}_categoria`} value={nuevas[i]} onChange={(e) => setNuevas({ ...nuevas, [i]: e.target.value })}>
                <option value="">Elige…</option>
                {subcuentas.filter((c) => !partidas.some((p) => p.categoria === c.clave)).map((c) => (
                  <option key={c.clave} value={c.clave}>{c.nombre}{c.requierePeriodo ? " · requiere periodo" : ""}</option>
                ))}
              </select>
            </div>
            <div className="campo">
              <label htmlFor={`desglose-n-${i}-importe`}>Importe</label>
              <div className="importe"><span aria-hidden="true">$</span>
                <input id={`desglose-n-${i}-importe`} name={`desglose_n_${i}_importe`} inputMode="decimal" defaultValue={v(`desglose_n_${i}_importe`) ?? ""} />
              </div>
            </div>
            {conExcedente ? (
              <div className="campo">
                <label htmlFor={`desglose-n-${i}-excedente`}>De esto, excedente</label>
                <div className="importe"><span aria-hidden="true">$</span>
                  <input id={`desglose-n-${i}-excedente`} name={`desglose_n_${i}_excedente`} inputMode="decimal" defaultValue={v(`desglose_n_${i}_excedente`) ?? ""} />
                </div>
              </div>
            ) : null}
            {sub?.requierePeriodo ? (
              <>
                <div className="campo">
                  <label htmlFor={`desglose-n-${i}-desde`}>Periodo: desde</label>
                  <input id={`desglose-n-${i}-desde`} name={`desglose_n_${i}_desde`} type="date" defaultValue={v(`desglose_n_${i}_desde`) ?? ""} />
                </div>
                <div className="campo">
                  <label htmlFor={`desglose-n-${i}-hasta`}>Hasta</label>
                  <input id={`desglose-n-${i}-hasta`} name={`desglose_n_${i}_hasta`} type="date" defaultValue={v(`desglose_n_${i}_hasta`) ?? ""} />
                </div>
              </>
            ) : null}
          </div>
        );
      })}
      {extra < MAS_SUBCUENTAS.length && subcuentas.length ? (
        <p>
          <button type="button" className="boton" onClick={() => setExtra(extra + 1)} data-testid="agregar-subcuenta-desglose">Agregar una subcuenta que no estaba en lo solicitado</button>
          <br /><span className="sub">Queda «Cambio en lo comprado · por revisar»: lo revisa después alguien con acceso y facultad suficiente. No es autorización previa.</span>
        </p>
      ) : null}
      {mismo ? (
        <label className="opcion-revision">
          <input type="checkbox" name="desglose_confirmo" value="si" defaultChecked={v("desglose_confirmo") === "si"} data-testid="desglose-confirmo" />
          <span>Confirmo que el desglose coincide con el comprobante.</span>
        </label>
      ) : null}
      <ErrorCampo estado={estado} campo="desglose" />
      <ErrorCampo estado={estado} campo="desglose_confirmo" />
    </fieldset>
  );
}

export function FormularioPago({ codigo, clave, version, autorizado, origenes, proveedor, hoy, deAnticipo, partidas = [], subcuentas = [] }: {
  codigo: string; clave: string; version: number; autorizado: string; origenes: OrigenPago[]; proveedor: string | null; hoy: string;
  /** Excedente de un anticipo: ya se pagó al proveedor ese día con dinero de alguien. */
  deAnticipo?: { clave: string; pagadoEl: string } | null;
  /** Partidas solicitadas: con varias, se pide el desglose real. */
  partidas?: PartidaSolicitada[]; subcuentas?: Categoria[];
}) {
  const [estado, accion, enviando] = useActionState(accionRegistrarPago, null);
  const [origen, setOrigen] = useState(estado?.valores?.origen ?? (deAnticipo ? "dinero_personal" : ""));
  const [importe, setImporte] = useState(estado?.valores?.importe ?? autorizado);
  const efectivo = origen === "bolsa_visitas" || origen === "cajon_mensualidades";
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-pago">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <input type="hidden" name="version" value={version} />
      <h3>Registrar el pago</h3>
      {deAnticipo ? (
        <p className="aviso aviso-info" data-testid="pago-excedente-anticipo">
          Es el excedente del anticipo de {deAnticipo.clave}: ya se pagó al proveedor el {deAnticipo.pagadoEl.split("-").reverse().join("/")} con dinero de
          quien recibió el anticipo. Lo registra esa persona como dinero personal y queda pendiente de reembolso; lo que salga de caja para devolvérselo es su reembolso.
        </p>
      ) : null}
      <fieldset className="campo campo-grupo" aria-invalid={estado?.errores?.origen ? true : undefined}>
        <legend>¿De dónde salió el dinero?</legend>
        {origenes.map((o) => (
          <label key={o} className="opcion-revision">
            <input type="radio" name="origen" value={o} checked={origen === o} onChange={() => setOrigen(o)} />
            <span>{NOMBRE_ORIGEN[o]}</span>
          </label>
        ))}
        {!deAnticipo && !origenes.some((o) => o === "bolsa_visitas" || o === "cajon_mensualidades")
          ? <span className="sub">En efectivo solo paga la responsable vigente de la bolsa o el cajón, con el turno abierto.</span> : null}
        <ErrorCampo estado={estado} campo="origen" />
      </fieldset>
      <div className="campos-fila">
        <div className="campo">
          <label htmlFor="importe-pago">Importe pagado</label>
          <div className="importe"><span aria-hidden="true">$</span>
            <input id="importe-pago" name="importe" inputMode="decimal" value={importe} onChange={(e) => setImporte(e.target.value)} aria-invalid={estado?.errores?.importe ? true : undefined} />
          </div>
          <span className="sub">Lo realmente pagado; hasta {new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(Number(autorizado))} autorizados.</span>
          <ErrorCampo estado={estado} campo="importe" />
        </div>
        {deAnticipo ? <input type="hidden" name="pagadoEl" value={deAnticipo.pagadoEl} /> : origen && !efectivo ? (
          <div className="campo">
            <label htmlFor="pagadoEl">Fecha del pago</label>
            <input id="pagadoEl" name="pagadoEl" type="date" max={hoy} defaultValue={estado?.valores?.pagadoEl ?? hoy} aria-invalid={estado?.errores?.pagadoEl ? true : undefined} />
            <ErrorCampo estado={estado} campo="pagadoEl" />
          </div>
        ) : null}
        {!deAnticipo && (origen === "transferencia" || origen === "tarjeta" || origen === "dinero_personal") ? <CampoHora estado={estado} id="hora-pago" /> : null}
      </div>
      {origen === "transferencia" || origen === "tarjeta" ? (
        <div className="campos-fila">
          <div className="campo">
            <label htmlFor="cuenta">{origen === "tarjeta" ? "Tarjeta (nombre corto)" : "Cuenta de origen (nombre corto)"}</label>
            <input id="cuenta" name="cuenta" maxLength={40} defaultValue={estado?.valores?.cuenta ?? ""} aria-invalid={estado?.errores?.cuenta ? true : undefined} />
            <span className="sub">Sin números de cuenta ni de tarjeta.</span>
            <ErrorCampo estado={estado} campo="cuenta" />
          </div>
          <div className="campo">
            <label htmlFor="referencia">{origen === "transferencia" ? "Referencia de la operación" : "Referencia del voucher (opcional)"}</label>
            <input id="referencia" name="referencia" maxLength={60} defaultValue={estado?.valores?.referencia ?? ""} aria-invalid={estado?.errores?.referencia ? true : undefined} />
            <ErrorCampo estado={estado} campo="referencia" />
          </div>
        </div>
      ) : null}
      <div className="campo">
        <label htmlFor="aQuien">A quién se pagó (opcional)</label>
        <input id="aQuien" name="aQuien" maxLength={120} defaultValue={estado?.valores?.aQuien ?? proveedor ?? ""} aria-invalid={estado?.errores?.aQuien ? true : undefined} />
        <ErrorCampo estado={estado} campo="aQuien" />
      </div>
      <CamposDesglose estado={estado} partidas={partidas} subcuentas={subcuentas} importe={importe} />
      {!deAnticipo ? (
        <label className="opcion-revision" data-testid="cambio-declarado">
        <input type="checkbox" name="cambio_declarado" value="si" defaultChecked={estado?.valores?.cambio_declarado === "si"} />
        <span>Cambió lo comprado dentro de las subcuentas solicitadas (queda «Cambio en lo comprado · por revisar», aunque el total no aumente). Una subcuenta agregada ya queda por revisar sin marcar esto. Si solo cambiaron los precios de lo mismo, no lo marques.</span>
        </label>
      ) : null}
      <CamposComprobante estado={estado} opcional />
      <p className="sub">
        {efectivo ? "La salida se registra una sola vez y baja el esperado de la bolsa (en el cajón se registra; su esperado espera a Open Desk)."
          : origen === "dinero_personal" ? "No sale de caja: queda pendiente de reembolso, que revisa Dirección."
          : origen ? "No toca efectivo." : ""}
      </p>
      <button className="boton boton-principal" type="submit" disabled={enviando}>{enviando ? "Registrando…" : "Registrar pago"}</button>
    </form>
  );
}

export function FormularioComprobante({ codigo, clave }: { codigo: string; clave: string }) {
  const [estado, accion, enviando] = useActionState(accionRegistrarComprobante, null);
  const [abierto, setAbierto] = useState(false);
  if (!abierto && !estado) return <button className="boton" type="button" onClick={() => setAbierto(true)} data-testid="abrir-comprobante">Agregar comprobante</button>;
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-comprobante">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <CamposComprobante estado={estado} opcional={false} />
      <button className="boton boton-principal" type="submit" disabled={enviando}>Guardar comprobante</button>
    </form>
  );
}

/** Costó más de lo autorizado: pedir autorización por el excedente (una solicitud ligada a la misma compra). */
export function FormularioExcedente({ codigo, clave, autorizado, partidas = [], subcuentas = [] }: {
  codigo: string; clave: string; autorizado: string; partidas?: PartidaSolicitada[]; subcuentas?: Categoria[];
}) {
  const [estado, accion, enviando] = useActionState(accionPedirExcedente, null);
  const [envio] = useState(() => crypto.randomUUID());
  const [abierto, setAbierto] = useState(false);
  const [importeReal, setImporteReal] = useState(estado?.valores?.importeReal ?? "");
  const exc = centavos(importeReal) - centavos(autorizado);
  if (!abierto && !estado) return <button className="boton" type="button" onClick={() => setAbierto(true)} data-testid="abrir-excedente">¿Costó más? Pedir autorización por el excedente</button>;
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-excedente">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <input type="hidden" name="envio" value={envio} />
      <div className="campo">
        <label htmlFor="importeReal">Cuánto cuesta en realidad</label>
        <div className="importe"><span aria-hidden="true">$</span>
          <input id="importeReal" name="importeReal" inputMode="decimal" value={importeReal} onChange={(e) => setImporteReal(e.target.value)} aria-invalid={estado?.errores?.importeReal ? true : undefined} />
        </div>
        <span className="sub">Se pide autorización solo por lo que pase de {pesosMx(autorizado)}, como parte de la misma compra. Lo autorizado se paga aparte.</span>
        <ErrorCampo estado={estado} campo="importeReal" />
      </div>
      {exc > 0 ? <CamposDesglose estado={estado} partidas={partidas} subcuentas={subcuentas} importe={importeReal} excedente={(exc / 100).toFixed(2)} /> : null}
      <button className="boton boton-principal" type="submit" disabled={enviando}>Pedir autorización por el excedente</button>
    </form>
  );
}

const pesosMx = (v: string) => new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(Number(v));

/** La responsable vigente entrega un anticipo, por lo autorizado, a otra persona de la sucursal que paga. */
export function FormularioEntregarAnticipo({ codigo, clave, version, autorizado, lugares, personas, plazo }: {
  codigo: string; clave: string; version: number; autorizado: string; lugares: LugarAnticipo[];
  personas: { id: string; nombre: string; vencido: string | null }[]; plazo: { horasComprobar: number; horasCambio: number };
}) {
  const [estado, accion, enviando] = useActionState(accionEntregarAnticipo, null);
  const [abierto, setAbierto] = useState(false);
  if (!abierto && !estado) return <button className="boton" type="button" onClick={() => setAbierto(true)} data-testid="abrir-anticipo">Entregar anticipo para la compra</button>;
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-anticipo">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <input type="hidden" name="version" value={version} />
      <h3>Entregar anticipo de {pesosMx(autorizado)}</h3>
      <fieldset className="campo campo-grupo" aria-invalid={estado?.errores?.lugar ? true : undefined}>
        <legend>¿De dónde sale el anticipo?</legend>
        {lugares.map((l) => (
          <label key={l} className="opcion-revision">
            <input type="radio" name="lugar" value={l} defaultChecked={estado?.valores?.lugar === l || lugares.length === 1} />
            <span>{NOMBRE_ORIGEN[l]}</span>
          </label>
        ))}
        <ErrorCampo estado={estado} campo="lugar" />
      </fieldset>
      <div className="campo">
        <label htmlFor="recibe">Quién lo recibe para comprar</label>
        <select id="recibe" name="recibe" defaultValue={estado?.valores?.recibe ?? ""} aria-invalid={estado?.errores?.recibe ? true : undefined}>
          <option value="">Elige a la persona…</option>
          {personas.map((p) => <option key={p.id} value={p.id} disabled={Boolean(p.vencido)}>{p.nombre}{p.vencido ? ` · tiene vencido ${p.vencido}` : ""}</option>)}
        </select>
        <span className="sub">Lo confirma desde su cuenta y queda a su cargo hasta comprobarlo. A quien tiene un anticipo vencido no se le entrega otro.</span>
        <ErrorCampo estado={estado} campo="recibe" />
      </div>
      <p className="sub">Sale de caja al entregarse y baja el esperado una sola vez. El anticipo es por lo autorizado.</p>
      <p className="aviso aviso-info" data-testid="plazo-al-entregar">Plazos de esta sucursal: <strong>{plazo.horasComprobar} h</strong> para comprobar la compra desde que se entrega
        y <strong>{plazo.horasCambio} h</strong> para devolver el cambio desde que se comprueba. Al entregar se muestran la fecha y la hora exactas.</p>
      <button className="boton boton-principal" type="submit" disabled={enviando}>{enviando ? "Registrando…" : "Entregar anticipo"}</button>
    </form>
  );
}

/** Dirección amplía el plazo vigente de un anticipo, con motivo. El vencimiento anterior se conserva. */
export function FormularioAmpliarPlazo({ codigo, clave, plazos }: { codigo: string; clave: string; plazos: ("comprobar" | "cambio")[] }) {
  const [estado, accion, enviando] = useActionState(accionAmpliarPlazo, null);
  const [abierto, setAbierto] = useState(false);
  if (!abierto && !estado) return <button className="boton" type="button" onClick={() => setAbierto(true)} data-testid="abrir-ampliar-plazo">Ampliar plazo</button>;
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-ampliar-plazo" data-intento={estado?.intento ?? 0}>
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <div className="campo">
        <label htmlFor="plazo-ampliar">Plazo</label>
        <select id="plazo-ampliar" name="plazo" defaultValue={estado?.valores?.plazo ?? plazos[0]}>
          {plazos.map((p) => <option key={p} value={p}>{p === "comprobar" ? "Para comprobar la compra" : "Para devolver el cambio"}</option>)}
        </select>
      </div>
      <div className="fila-campos">
        <div className="campo">
          <label htmlFor="fecha-ampliar">Nueva fecha</label>
          <input id="fecha-ampliar" name="fecha" type="date" defaultValue={estado?.valores?.fecha ?? ""} aria-invalid={estado?.errores?.fecha ? true : undefined} />
        </div>
        <div className="campo">
          <label htmlFor="hora-ampliar">Nueva hora</label>
          <input id="hora-ampliar" name="hora" type="time" defaultValue={estado?.valores?.hora ?? ""} />
        </div>
      </div>
      <ErrorCampo estado={estado} campo="fecha" />
      <div className="campo">
        <label htmlFor="motivo-ampliar">Motivo (obligatorio)</label>
        <textarea id="motivo-ampliar" name="motivo" maxLength={300} defaultValue={estado?.valores?.motivo ?? ""} aria-invalid={estado?.errores?.motivo ? true : undefined} />
        <ErrorCampo estado={estado} campo="motivo" />
      </div>
      <p className="sub">Solo hacia adelante. Si ya estaba vencido, el vencimiento queda en el historial junto con la ampliación.</p>
      <button className="boton" type="submit" disabled={enviando}>{enviando ? "Guardando…" : "Guardar plazo nuevo"}</button>
    </form>
  );
}

export function FormularioConfirmarAnticipo({ codigo, clave, importe }: { codigo: string; clave: string; importe: string }) {
  const [estado, accion, enviando] = useActionState(accionConfirmarAnticipo, null);
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-confirmar-anticipo">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <p>Cuenta el dinero antes de confirmar. Al confirmar, los {pesosMx(importe)} quedan a tu cargo hasta comprobar la compra.</p>
      <button className="boton boton-principal" type="submit" disabled={enviando}>Confirmo que recibí {pesosMx(importe)}</button>
    </form>
  );
}

/** Quien recibió el anticipo comprueba la compra: lo pagado al proveedor, cuándo, a quién y su comprobante. */
export function FormularioComprobarAnticipo({ codigo, clave, entregado, proveedor, desde, hoy, partidas = [], subcuentas = [] }: {
  codigo: string; clave: string; entregado: string; proveedor: string | null; desde: string; hoy: string;
  partidas?: PartidaSolicitada[]; subcuentas?: Categoria[];
}) {
  const [estado, accion, enviando] = useActionState(accionComprobarAnticipo, null);
  const [envio] = useState(() => crypto.randomUUID());
  const [gastado, setGastado] = useState(estado?.valores?.gastado ?? "");
  const g = Number(gastado.replace(/,/g, ""));
  const diferencia = Number.isFinite(g) && g > 0 ? Math.round((g - Number(entregado)) * 100) / 100 : null;
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-comprobar-anticipo">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <input type="hidden" name="envio" value={envio} />
      <h3>Comprobar el anticipo</h3>
      <div className="campos-fila">
        <div className="campo">
          <label htmlFor="gastado">Cuánto se pagó al proveedor</label>
          <div className="importe"><span aria-hidden="true">$</span>
            <input id="gastado" name="gastado" inputMode="decimal" value={gastado} onChange={(e) => setGastado(e.target.value)} aria-invalid={estado?.errores?.gastado ? true : undefined} />
          </div>
          <span className="sub" data-testid="diferencia-anticipo">
            {diferencia === null ? `Recibiste ${pesosMx(entregado)}.`
              : diferencia < 0 ? `Sobran ${pesosMx(String(-diferencia))}: los devuelves a la responsable de caja, que los cuenta y los recibe.`
              : diferencia > 0 ? `Faltan ${pesosMx(String(diferencia))}: se pide autorización por el excedente, como parte de la misma compra.`
              : "Justo lo entregado: no hay cambio."}
          </span>
          <ErrorCampo estado={estado} campo="gastado" />
        </div>
        <div className="campo">
          <label htmlFor="pagadoEl-anticipo">Fecha del pago al proveedor</label>
          <input id="pagadoEl-anticipo" name="pagadoEl" type="date" min={desde} max={hoy} defaultValue={estado?.valores?.pagadoEl ?? hoy} aria-invalid={estado?.errores?.pagadoEl ? true : undefined} />
          <span className="sub">Es la fecha del gasto.</span>
          <ErrorCampo estado={estado} campo="pagadoEl" />
        </div>
      </div>
      <div className="campo">
        <label htmlFor="aQuien-anticipo">A quién se pagó (opcional)</label>
        <input id="aQuien-anticipo" name="aQuien" maxLength={120} defaultValue={estado?.valores?.aQuien ?? proveedor ?? ""} aria-invalid={estado?.errores?.aQuien ? true : undefined} />
        <ErrorCampo estado={estado} campo="aQuien" />
      </div>
      <CamposDesglose estado={estado} partidas={partidas} subcuentas={subcuentas} importe={gastado}
        excedente={diferencia !== null && diferencia > 0 ? diferencia.toFixed(2) : "0"} />
      <label className="opcion-revision" data-testid="cambio-declarado">
        <input type="checkbox" name="cambio_declarado" value="si" defaultChecked={estado?.valores?.cambio_declarado === "si"} />
        <span>Cambió lo comprado dentro de las subcuentas solicitadas (queda «Cambio en lo comprado · por revisar», aunque el total no aumente). Una subcuenta agregada ya queda por revisar sin marcar esto. Si solo cambiaron los precios de lo mismo, no lo marques.</span>
      </label>
      <CamposComprobante estado={estado} opcional={false} />
      <button className="boton boton-principal" type="submit" disabled={enviando}>{enviando ? "Registrando…" : "Comprobar anticipo"}</button>
    </form>
  );
}

/** La responsable vigente del lugar cuenta y recibe el cambio; puede ser una parte de lo que falta. */
export function FormularioCambioAnticipo({ codigo, clave, pendiente, recibe }: { codigo: string; clave: string; pendiente: string; recibe: string }) {
  const [estado, accion, enviando] = useActionState(accionRecibirCambioAnticipo, null);
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-cambio-anticipo">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <h3>Recibir el cambio de {recibe}</h3>
      <div className="campo">
        <label htmlFor="importe-cambio">Cuánto contaste</label>
        <div className="importe"><span aria-hidden="true">$</span>
          <input id="importe-cambio" name="importe" inputMode="decimal" defaultValue={estado?.valores?.importe ?? ""} aria-invalid={estado?.errores?.importe ? true : undefined} />
        </div>
        <span className="sub">Faltan {pesosMx(pendiente)}. Si te devuelve una parte, registra lo que contaste: el anticipo sigue abierto por el resto. Entra a caja y sube el esperado una sola vez.</span>
        <ErrorCampo estado={estado} campo="importe" />
      </div>
      <button className="boton boton-principal" type="submit" disabled={enviando}>Recibir cambio</button>
    </form>
  );
}

/** Dirección decide el reembolso de lo pagado con dinero personal. Rechazar exige motivo; si falta comprobante, autorizar también. */
export function FormularioDecisionReembolso({ codigo, clave, importe, beneficiario, sinComprobante }: {
  codigo: string; clave: string; importe: string; beneficiario: string; sinComprobante: boolean;
}) {
  const [estado, accion, enviando] = useActionState(accionDecidirReembolso, null);
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-decision-reembolso">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <h3>Decidir el reembolso de {pesosMx(importe)} a {beneficiario}</h3>
      <div className="campo">
        <label htmlFor="motivo-reembolso">{sinComprobante ? "Motivo (obligatorio: falta comprobante)" : "Motivo (obligatorio para rechazar)"}</label>
        <textarea id="motivo-reembolso" name="motivo" maxLength={300} defaultValue={estado?.valores?.motivo ?? ""} aria-invalid={estado?.errores?.motivo ? true : undefined} />
        <ErrorCampo estado={estado} campo="motivo" />
      </div>
      <p className="sub">Autorizar no mueve dinero: el pago del reembolso se registra aparte, una sola vez y por lo pagado.</p>
      <p className="fila-acciones">
        <button className="boton boton-principal" type="submit" name="decision" value="autorizado" disabled={enviando}>Autorizar reembolso</button>
        <button className="boton" type="submit" name="decision" value="rechazado" disabled={enviando}>Rechazar reembolso</button>
      </p>
    </form>
  );
}

const AYUDA_REVISION: Record<ResultadoRevision, string> = {
  procede: "Queda revisado. La marca «Pagado sin autorización previa» se conserva.",
  observacion_pendiente: "Motivo obligatorio. Queda abierta hasta que la marques atendida; no se cierra sola.",
  observacion_atendida: "Motivo obligatorio. La observación queda cerrada.",
  aceptado_sin_comprobante: "Motivo obligatorio. Deja de estar pendiente el comprobante.",
  comprobante_pedido: "El pendiente sigue abierto hasta que llegue el comprobante o lo aceptes sin él.",
};

/**
 * Revisión de Dirección de un asunto (1 dic 2026): el pago sin autorización previa o la falta de comprobante, cada uno
 * aparte. No cambia importes ni dinero, ni autoriza el reembolso.
 */
export function FormularioRevision({ codigo, clave, asunto, opciones }: {
  codigo: string; clave: string; asunto: AsuntoRevision; opciones: ResultadoRevision[];
}) {
  const [estado, accion, enviando] = useActionState(accionRevisarGasto, null);
  const [resultado, setResultado] = useState(estado?.valores?.resultado ?? "");
  const conMotivo = REVISION_CON_MOTIVO.includes(resultado as ResultadoRevision);
  const id = `revision-${asunto}`;
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid={`formulario-${id}`}>
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <input type="hidden" name="asunto" value={asunto} />
      <fieldset className="campo campo-grupo" aria-invalid={estado?.errores?.resultado ? true : undefined}>
        <legend>{asunto === "autorizacion" ? "Pago sin autorización previa" : "Sin comprobante"}</legend>
        {opciones.map((o) => (
          <label key={o} className="opcion-revision">
            <input type="radio" name="resultado" value={o} checked={resultado === o} onChange={() => setResultado(o)} />
            <span>{NOMBRE_RESULTADO_REVISION[o]}<br /><span className="sub">{AYUDA_REVISION[o]}</span></span>
          </label>
        ))}
        <ErrorCampo estado={estado} campo="resultado" />
      </fieldset>
      <div className="campo">
        <label htmlFor={`motivo-${id}`}>{conMotivo ? "Motivo (obligatorio)" : "Motivo (opcional)"}</label>
        <textarea id={`motivo-${id}`} name="motivo" maxLength={300} defaultValue={estado?.valores?.motivo ?? ""} aria-invalid={estado?.errores?.motivo ? true : undefined} />
        <ErrorCampo estado={estado} campo="motivo" />
      </div>
      <button className="boton boton-principal" type="submit" disabled={enviando}>{enviando ? "Guardando…" : "Guardar revisión"}</button>
    </form>
  );
}

/**
 * Dirección decide si un faltante sugerido está relacionado con el pago de un turno cerrado (1 dic 2026). Coincidir en
 * importe no demuestra una relación; decidir no cambia importes ni cierra la diferencia.
 */
export function FormularioRelacion({ codigo, clave, clase, caso, claveDiferencia }: {
  codigo: string; clave: string; clase: string; caso: string; claveDiferencia: string;
}) {
  const [estado, accion, enviando] = useActionState(accionRelacionarDiferencia, null);
  const id = `relacion-${claveDiferencia}`;
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid={`formulario-${id}`}>
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <input type="hidden" name="clase" value={clase} />
      <input type="hidden" name="caso" value={caso} />
      <fieldset className="campo campo-grupo" aria-invalid={estado?.errores?.decision ? true : undefined}>
        <legend>¿Está relacionada {claveDiferencia} con este pago?</legend>
        <label className="opcion-revision"><input type="radio" name="decision" value="relacionado" defaultChecked={estado?.valores?.decision === "relacionado"} /><span>Relacionado con {claveDiferencia}</span></label>
        <label className="opcion-revision"><input type="radio" name="decision" value="sin_relacion" defaultChecked={estado?.valores?.decision === "sin_relacion"} /><span>Sin relación</span></label>
        <ErrorCampo estado={estado} campo="decision" />
      </fieldset>
      <div className="campo">
        <label htmlFor={`motivo-${id}`}>Motivo (obligatorio)</label>
        <textarea id={`motivo-${id}`} name="motivo" maxLength={300} defaultValue={estado?.valores?.motivo ?? ""} aria-invalid={estado?.errores?.motivo ? true : undefined} />
        <ErrorCampo estado={estado} campo="motivo" />
      </div>
      <button className="boton" type="submit" disabled={enviando}>{enviando ? "Guardando…" : "Guardar decisión"}</button>
    </form>
  );
}

/** Posible compra dividida (5 dic 2026): quien tiene facultad suficiente para el total decide, con motivo. */
export function FormularioCompraDividida({ codigo, clave, total }: { codigo: string; clave: string; total: string }) {
  const [estado, accion, enviando] = useActionState(accionCompraDividida, null);
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-compra-dividida" data-intento={estado?.intento ?? 0}>
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <fieldset className="campo campo-grupo" aria-invalid={estado?.errores?.decision ? true : undefined}>
        <legend>¿Son una misma compra?</legend>
        <label className="opcion-revision"><input type="radio" name="decision" value="misma" defaultChecked={estado?.valores?.decision === "misma"} />
          <span>Misma compra<br /><span className="sub">El límite por compra se aplica al total ({total}). No cambia lo ya autorizado ni pagado.</span></span></label>
        <label className="opcion-revision"><input type="radio" name="decision" value="independientes" defaultChecked={estado?.valores?.decision === "independientes"} />
          <span>Compras independientes<br /><span className="sub">Cada solicitud se revisa sola; la explicación queda en el historial de todas.</span></span></label>
        <ErrorCampo estado={estado} campo="decision" />
      </fieldset>
      <div className="campo">
        <label htmlFor="motivo-compra">Motivo (obligatorio)</label>
        <textarea id="motivo-compra" name="motivo" maxLength={300} defaultValue={estado?.valores?.motivo ?? ""} aria-invalid={estado?.errores?.motivo ? true : undefined} />
        <ErrorCampo estado={estado} campo="motivo" />
      </div>
      <p className="sub">Vale para las versiones que ves: si después cambia el importe o el proveedor de alguna, se vuelve a revisar.</p>
      <button className="boton" type="submit" disabled={enviando}>{enviando ? "Guardando…" : "Guardar decisión"}</button>
    </form>
  );
}

const NOMBRE_ORIGEN_REEMBOLSO: Record<OrigenReembolso, string> = {
  bolsa_visitas: "Bolsa de visitas", cajon_mensualidades: "Cajón de mensualidades", transferencia: "Transferencia",
};

/** Pagar el reembolso autorizado: de la bolsa o el cajón (responsable vigente) o por transferencia. */
export function FormularioPagoReembolso({ codigo, clave, importe, beneficiario, origenes }: {
  codigo: string; clave: string; importe: string; beneficiario: string; origenes: OrigenReembolso[];
}) {
  const [estado, accion, enviando] = useActionState(accionPagarReembolso, null);
  const [origen, setOrigen] = useState(estado?.valores?.origen ?? (origenes.length === 1 ? origenes[0] : ""));
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-pago-reembolso">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <h3>Pagar el reembolso de {pesosMx(importe)} a {beneficiario}</h3>
      <fieldset className="campo campo-grupo" aria-invalid={estado?.errores?.origen ? true : undefined}>
        <legend>¿De dónde sale el reembolso?</legend>
        {origenes.map((o) => (
          <label key={o} className="opcion-revision">
            <input type="radio" name="origen" value={o} checked={origen === o} onChange={() => setOrigen(o)} />
            <span>{NOMBRE_ORIGEN_REEMBOLSO[o]}</span>
          </label>
        ))}
        <ErrorCampo estado={estado} campo="origen" />
      </fieldset>
      {origen === "transferencia" ? (
        <div className="campos-fila">
          <div className="campo">
            <label htmlFor="cuenta-reembolso">Cuenta de origen (nombre corto)</label>
            <input id="cuenta-reembolso" name="cuenta" maxLength={40} defaultValue={estado?.valores?.cuenta ?? ""} aria-invalid={estado?.errores?.cuenta ? true : undefined} />
            <span className="sub">Sin números de cuenta ni de tarjeta.</span>
            <ErrorCampo estado={estado} campo="cuenta" />
          </div>
          <div className="campo">
            <label htmlFor="referencia-reembolso">Referencia de la operación</label>
            <input id="referencia-reembolso" name="referencia" maxLength={60} defaultValue={estado?.valores?.referencia ?? ""} aria-invalid={estado?.errores?.referencia ? true : undefined} />
            <ErrorCampo estado={estado} campo="referencia" />
          </div>
        </div>
      ) : null}
      <p className="sub">
        {origen === "transferencia" ? "No toca efectivo." : origen ? "Sale de caja una sola vez como «Reembolso» y baja el esperado (en el cajón se registra; su esperado espera a Open Desk)." : ""}
        {" "}Es por lo pagado con dinero personal; no es un gasto nuevo.
      </p>
      <button className="boton boton-principal" type="submit" disabled={enviando}>{enviando ? "Registrando…" : "Pagar reembolso"}</button>
    </form>
  );
}

export function FormularioConfirmarReembolso({ codigo, clave, importe }: { codigo: string; clave: string; importe: string }) {
  const [estado, accion, enviando] = useActionState(accionConfirmarReembolso, null);
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-confirmar-reembolso">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <button className="boton boton-principal" type="submit" disabled={enviando}>Confirmo que recibí el reembolso de {pesosMx(importe)}</button>
    </form>
  );
}

/** Después de un rechazo, quien puso el dinero lo presenta de nuevo con lo que corrigió. */
export function FormularioPresentarReembolso({ codigo, clave }: { codigo: string; clave: string }) {
  const [estado, accion, enviando] = useActionState(accionPresentarReembolso, null);
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-presentar-reembolso">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <h3>Presentar de nuevo el reembolso</h3>
      <div className="campo">
        <label htmlFor="nota-reembolso">Qué corregiste o qué información agregas</label>
        <textarea id="nota-reembolso" name="nota" maxLength={300} defaultValue={estado?.valores?.nota ?? ""} aria-invalid={estado?.errores?.nota ? true : undefined} />
        <span className="sub">Si faltaba el comprobante, agrégalo primero en «Pago». El rechazo anterior se conserva.</span>
        <ErrorCampo estado={estado} campo="nota" />
      </div>
      <button className="boton boton-principal" type="submit" disabled={enviando}>Presentar de nuevo</button>
    </form>
  );
}

const fechaTurno = new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/**
 * Registrar un gasto que ya se pagó (PR 8): sucursal que paga, con quién pagó, de dónde salió, fecha, motivo y
 * comprobante. No es aprobarlo: queda «Pagado sin autorización previa · por revisar · Dirección». Efectivo del turno
 * abierto: sale ahora, una vez; de un turno cerrado: sin salida, ligado a ese turno.
 */
export function FormularioGastoPagado({ codigo, sucursalId, categorias, opciones, varias = false }: {
  codigo: string; sucursalId: string; categorias: Categoria[]; opciones: OpcionesGastoPagado; varias?: boolean;
}) {
  const [estado, accion, enviando] = useActionState(accionRegistrarGastoPagado, null);
  const [envio] = useState(() => crypto.randomUUID());
  const router = useRouter();
  const [origen, setOrigen] = useState(estado?.valores?.origen ?? "");
  const [turno, setTurno] = useState(estado?.valores?.turno ?? "");
  const efectivo = origen === "bolsa_visitas" || origen === "cajon_mensualidades";
  const t = opciones.turnos.find((x) => x.id === turno);
  const responsable = t && !t.cerrado ? t.responsables.find((r) => r.lugar === origen) : undefined;
  const personas = efectivo && t?.cerrado
    ? t.responsables.filter((r) => r.lugar === origen).map((r) => ({ id: r.usuarioId, nombre: r.nombre }))
    : opciones.personas;
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-gasto-pagado">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="envio" value={envio} />
      <p className="aviso aviso-info">Registrar no es aprobar ni autorizar un reembolso: queda «Pagado sin autorización previa · por revisar · Dirección».</p>
      <CamposVersion estado={estado} categorias={categorias} prefijo="ya-" varias={varias} />
      <div className="campo">
        <label htmlFor="paga-ya">Sucursal que pagó</label>
        <select id="paga-ya" name="paga" value={opciones.pagaId} aria-invalid={estado?.errores?.paga ? true : undefined}
          onChange={(e) => router.replace(`/sucursales/${codigo}/gastos?paga=${e.target.value}#ya-pagado`, { scroll: false })}>
          {opciones.sucursalesPaga.map((x) => <option key={x.id} value={x.id}>{x.id === sucursalId ? `${x.nombre} (esta sucursal)` : x.nombre}</option>)}
        </select>
        <span className="sub">El gasto se carga a esta sucursal; el dinero salió de la que pagó.</span>
        <ErrorCampo estado={estado} campo="paga" />
      </div>
      <fieldset className="campo campo-grupo" aria-invalid={estado?.errores?.origen ? true : undefined}>
        <legend>¿De dónde salió el dinero?</legend>
        {opciones.origenes.map((o) => (
          <label key={o} className="opcion-revision">
            <input type="radio" name="origen" value={o} checked={origen === o} onChange={() => setOrigen(o)} />
            <span>{NOMBRE_ORIGEN[o]}</span>
          </label>
        ))}
        <ErrorCampo estado={estado} campo="origen" />
      </fieldset>
      {efectivo ? (
        <div className="campo">
          <label htmlFor="turno">Turno del que salió</label>
          <select id="turno" name="turno" value={turno} onChange={(e) => setTurno(e.target.value)} aria-invalid={estado?.errores?.turno ? true : undefined}>
            <option value="">Elige el turno…</option>
            {opciones.turnos.map((x) => (
              <option key={x.id} value={x.id}>{x.cerrado ? `${fechaTurno.format(x.abierto)} – ${fechaTurno.format(x.cerrado)} (cerrado)` : `Turno abierto (desde ${fechaTurno.format(x.abierto)})`}</option>
            ))}
          </select>
          <span className="sub" data-testid="efecto-turno">
            {!t ? "Turno abierto: la salida se registra ahora, una sola vez, y baja el esperado. Turno cerrado: se conservan sus registros y no se descuenta del actual."
              : t.cerrado ? "Turno cerrado: se conservan sus registros y no se descuenta del turno actual."
              : `Turno abierto: la salida se registra ahora, una sola vez, y baja el esperado. Responsable del lugar: ${responsable?.nombre ?? "nadie (no se puede registrar)"}.`}
          </span>
          <ErrorCampo estado={estado} campo="turno" />
        </div>
      ) : null}
      <div className="campos-fila">
        <div className="campo">
          <label htmlFor="pagadoPor">Quién pagó</label>
          <select id="pagadoPor" name="pagadoPor" defaultValue={estado?.valores?.pagadoPor ?? ""} aria-invalid={estado?.errores?.pagadoPor ? true : undefined}>
            <option value="">Elige a la persona…</option>
            {personas.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
          </select>
          {efectivo && t?.cerrado ? <span className="sub">Responsables de ese lugar en ese turno.</span>
            : origen === "dinero_personal" ? <span className="sub">Queda pendiente de reembolso para esta persona.</span> : null}
          <ErrorCampo estado={estado} campo="pagadoPor" />
        </div>
        <div className="campo">
          <label htmlFor="pagadoEl-ya">Fecha del pago</label>
          <input id="pagadoEl-ya" name="pagadoEl" type="date" max={opciones.hoy} defaultValue={estado?.valores?.pagadoEl ?? opciones.hoy} aria-invalid={estado?.errores?.pagadoEl ? true : undefined} />
          <ErrorCampo estado={estado} campo="pagadoEl" />
        </div>
        {origen === "transferencia" || origen === "tarjeta" || origen === "dinero_personal" ? <CampoHora estado={estado} id="hora-ya" /> : null}
      </div>
      {origen === "transferencia" || origen === "tarjeta" ? (
        <div className="campos-fila">
          <div className="campo">
            <label htmlFor="cuenta-ya">{origen === "tarjeta" ? "Tarjeta (nombre corto)" : "Cuenta de origen (nombre corto)"}</label>
            <input id="cuenta-ya" name="cuenta" maxLength={40} defaultValue={estado?.valores?.cuenta ?? ""} aria-invalid={estado?.errores?.cuenta ? true : undefined} />
            <span className="sub">Sin números de cuenta ni de tarjeta.</span>
            <ErrorCampo estado={estado} campo="cuenta" />
          </div>
          <div className="campo">
            <label htmlFor="referencia-ya">{origen === "transferencia" ? "Referencia de la operación" : "Referencia del voucher (opcional)"}</label>
            <input id="referencia-ya" name="referencia" maxLength={60} defaultValue={estado?.valores?.referencia ?? ""} aria-invalid={estado?.errores?.referencia ? true : undefined} />
            <ErrorCampo estado={estado} campo="referencia" />
          </div>
        </div>
      ) : null}
      <div className="campo">
        <label htmlFor="motivoPagado">Por qué se pagó sin pedir autorización antes (obligatorio)</label>
        <textarea id="motivoPagado" name="motivoPagado" maxLength={300} defaultValue={estado?.valores?.motivoPagado ?? ""} aria-invalid={estado?.errores?.motivoPagado ? true : undefined} />
        <ErrorCampo estado={estado} campo="motivoPagado" />
      </div>
      <CamposComprobante estado={estado} opcional={false} />
      <button className="boton boton-principal" type="submit" disabled={enviando}>{enviando ? "Registrando…" : "Registrar gasto ya pagado"}</button>
    </form>
  );
}

/** Revisión posterior de un «Cambio en lo comprado» (21 dic 2026). No es autorización previa ni mueve dinero. */
export function FormularioRevisionCambio({ codigo, clave }: { codigo: string; clave: string }) {
  const [estado, accion, enviando] = useActionState(accionRevisarCambio, null);
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-revision-cambio">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <div className="campo">
        <label htmlFor="motivo-cambio">Motivo de la revisión (obligatorio)</label>
        <textarea id="motivo-cambio" name="motivo" rows={2} maxLength={300} defaultValue={estado?.valores?.motivo ?? ""} aria-invalid={estado?.errores?.motivo ? true : undefined} />
        <span className="sub">Darlo por revisado no lo convierte en autorización previa, no suma de nuevo ni mueve dinero. Si solo fue un error de clasificación, la reclasificación la hace Dirección.</span>
        <ErrorCampo estado={estado} campo="motivo" />
      </div>
      <button className="boton boton-principal" type="submit" disabled={enviando}>{enviando ? "Guardando…" : "Dar por revisado"}</button>
    </form>
  );
}

/**
 * Clasificación de lo declarado sin acceso (21 dic 2026, 10:31): una subcuenta por línea, sin modificar lo declarado.
 * No autoriza el excedente ni su reembolso.
 */
export function FormularioClasificarDesglose({ codigo, clave, lineas, subcuentas }: { codigo: string; clave: string; lineas: LineaCompra[]; subcuentas: Categoria[] }) {
  const [estado, accion, enviando] = useActionState(accionClasificarDesglose, null);
  const pendientes = lineas.filter((l) => !l.codigo);
  const [elegidas, setElegidas] = useState<Record<number, string>>(() => Object.fromEntries(pendientes.map((l) => [l.orden, estado?.valores?.[`clasificar_${l.orden}_categoria`] ?? ""])));
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-clasificar">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <h3>Clasificar lo declarado</h3>
      {pendientes.map((l) => {
        const sub = subcuentas.find((c) => c.clave === elegidas[l.orden]);
        return (
          <div className="campos-fila" key={l.orden} data-testid={`clasificar-${l.orden}`}>
            <div className="campo">
              <label htmlFor={`clasificar-${l.orden}`}>«{l.descripcion}» · {pesosMx(l.importe)} · afecta {Number(l.excedente) > 0
                ? `la parte del anticipo (${pesosMx(String(Number(l.importe) - Number(l.excedente)))}) y la del excedente (${pesosMx(l.excedente)}, de su bolsillo)`
                : `la parte del anticipo (${pesosMx(l.importe)})`}</label>
              <select id={`clasificar-${l.orden}`} name={`clasificar_${l.orden}_categoria`} value={elegidas[l.orden]} onChange={(e) => setElegidas({ ...elegidas, [l.orden]: e.target.value })}>
                <option value="">Elige la subcuenta…</option>
                {subcuentas.map((c) => <option key={c.clave} value={c.clave}>{c.nombre}{c.requierePeriodo ? " · requiere periodo" : ""}</option>)}
              </select>
            </div>
            {sub?.requierePeriodo ? (
              <>
                <div className="campo">
                  <label htmlFor={`clasificar-${l.orden}-desde`}>Periodo: desde</label>
                  <input id={`clasificar-${l.orden}-desde`} name={`clasificar_${l.orden}_desde`} type="date" defaultValue={estado?.valores?.[`clasificar_${l.orden}_desde`] ?? ""} />
                </div>
                <div className="campo">
                  <label htmlFor={`clasificar-${l.orden}-hasta`}>Hasta</label>
                  <input id={`clasificar-${l.orden}-hasta`} name={`clasificar_${l.orden}_hasta`} type="date" defaultValue={estado?.valores?.[`clasificar_${l.orden}_hasta`] ?? ""} />
                </div>
              </>
            ) : null}
          </div>
        );
      })}
      <ErrorCampo estado={estado} campo="clasificacion" />
      <p className="sub">No modifica lo declarado ni lo pagado; tampoco autoriza el excedente ni su reembolso. Si algo no coincide, pide una aclaración.</p>
      <button className="boton boton-principal" type="submit" disabled={enviando}>{enviando ? "Guardando…" : "Guardar clasificación"}</button>
    </form>
  );
}

/**
 * Aclaraciones de lo declarado (21 dic 2026, 11:24): una pregunta concreta para quien declaró (la ve y la responde; sin
 * subcuentas ni datos de otros egresos) o una nota interna (solo para quien tiene acceso).
 */
export function FormularioAclararDesglose({ codigo, clave, lineas }: { codigo: string; clave: string; lineas: LineaCompra[] }) {
  const [estado, accion, enviando] = useActionState(accionAclararDesglose, null);
  const [tipo, setTipo] = useState(estado?.valores?.tipo === "nota" ? "nota" : "pregunta");
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-aclarar">
      <Aviso estado={estado} />
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      <fieldset className="campo campo-grupo">
        <legend>Aclaración</legend>
        <label className="opcion-revision"><input type="radio" name="tipo" value="pregunta" checked={tipo === "pregunta"} onChange={() => setTipo("pregunta")} />
          <span>Pregunta a quien lo declaró (la ve y la responde)</span></label>
        <label className="opcion-revision"><input type="radio" name="tipo" value="nota" checked={tipo === "nota"} onChange={() => setTipo("nota")} />
          <span>Nota interna (solo quien tiene acceso)</span></label>
      </fieldset>
      {tipo === "pregunta" ? (
        <div className="campo">
          <label htmlFor="orden-aclaracion">Sobre qué línea</label>
          <select id="orden-aclaracion" name="orden" defaultValue={estado?.valores?.orden ?? ""}>
            <option value="">Sobre todo lo declarado</option>
            {lineas.filter((l) => l.descripcion).map((l) => <option key={l.orden} value={l.orden}>«{l.descripcion}» · {pesosMx(l.importe)}</option>)}
          </select>
        </div>
      ) : null}
      <div className="campo">
        <label htmlFor="texto-aclaracion">{tipo === "pregunta" ? "Pregunta" : "Nota interna"}</label>
        <textarea id="texto-aclaracion" name="texto" rows={2} maxLength={300} defaultValue={estado?.valores?.texto ?? ""} />
        {tipo === "pregunta" ? (
          <p className="aviso aviso-error" data-testid="aviso-pregunta-visible">
            Este texto lo recibirá tal cual la persona que declaró, que no tiene acceso a lo restringido. No escribas subcuentas, cuentas, montos de otros egresos
            ni nada que no sepa ya. La plataforma revisa algunos nombres y claves, pero esa revisión es solo una ayuda: no detecta todo lo sensible.
          </p>
        ) : null}
        <span className="sub">{tipo === "pregunta"
          ? "Concreta y sobre lo que declaró, por ejemplo: «¿Los $200 corresponden a dos garrafones o incluyen otro artículo?»."
          : "Queda en el historial; quien lo declaró no la ve."}</span>
        <ErrorCampo estado={estado} campo="texto" />
      </div>
      <button className="boton" type="submit" disabled={enviando}>{tipo === "pregunta" ? "Enviar pregunta" : "Guardar nota interna"}</button>
    </form>
  );
}

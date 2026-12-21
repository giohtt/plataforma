import Link from "next/link";
import { CabeceraMarca } from "@/components/CabeceraMarca";
import {
  FormularioAvisarError, FormularioComprobarObligacion, FormularioResponderPregunta, FormularioConfirmarRecepcion, FormularioConfirmarReembolsoObligacion, FormularioRecibirCambioObligacion,
  FormularioRegistrarExcedente,
} from "@/components/Obligaciones";
import { obtenerBaseDatos } from "@/lib/db";
import { misObligaciones, type Obligacion } from "@/lib/obligaciones";
import { requerirSesion } from "@/lib/sesion-servidor";

/**
 * «Mis obligaciones» (8 dic 2026, 15:22; solo datos ficticios): lo que esta persona debe cumplir o recibir de egresos
 * restringidos que no puede consultar. Sin concepto, proveedor, subcuenta, clave ni enlace al gasto.
 */
const pesos = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });
const hora = new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Mexico_City" });
const LUGAR = { bolsa_visitas: "bolsa de visitas", cajon_mensualidades: "cajón de mensualidades" } as const;
const TITULO: Record<Obligacion["paso"], string> = {
  confirmar_recepcion: "Anticipo por confirmar", comprobar: "Anticipo por comprobar", devolver_cambio: "Cambio por devolver",
  recibir_cambio: "Cambio por recibir", confirmar_reembolso: "Reembolso por confirmar",
  excedente_por_autorizar: "Excedente por autorizar", registrar_excedente: "Excedente por registrar", responder_pregunta: "Pregunta sobre lo que registraste",
};
const AVISO: Record<string, string> = {
  recibido: "Quedó confirmado que recibiste el anticipo. Ahora está a tu cargo hasta comprobarlo.",
  comprobado: "Anticipo comprobado.",
  comprobado_excedente: "Anticipo comprobado. La diferencia que cubriste con dinero personal quedó pedida como otra solicitud de la misma compra: falta que la autorice quien tiene acceso.",
  excedente_registrado: "Quedó registrado que pagaste el excedente con dinero personal. El reembolso se decide aparte.",
  comprobado_cambio: "Anticipo comprobado. El cambio queda por devolver: entra a caja cuando la responsable lo cuente y lo reciba.",
  cambio_recibido: "Cambio recibido: entró a caja una sola vez.",
  reembolso_recibido: "Quedó confirmado que recibiste el reembolso. No se registró otro pago.",
  respondida: "Tu respuesta quedó registrada. Lo que habías registrado no cambia.",
  error_avisado: "Aviso enviado a Dirección. No cambia importes ni detiene los plazos.",
};

export default async function PaginaObligaciones({ searchParams }: { searchParams: Promise<{ aviso?: string }> }) {
  const sesion = await requerirSesion();
  const lista = await misObligaciones(obtenerBaseDatos()!, sesion.usuarioId);
  const { aviso } = await searchParams;
  return (
    <main className="contenedor">
      <CabeceraMarca titulo="Mis obligaciones" subtitulo={sesion.nombre} />
      <p className="fila-acciones"><Link href="/">← Inicio</Link></p>
      {aviso && AVISO[aviso] ? <p className="aviso aviso-ok" role="status">{AVISO[aviso]}</p> : null}
      <p className="sub">
        De egresos de acceso restringido: aquí cumples lo que te corresponde sin ver el egreso. Si algo no cuadra, usa «Hay un error en esta obligación».
      </p>
      {!lista.length ? <p className="aviso aviso-info" data-testid="sin-obligaciones">No tienes obligaciones pendientes.</p> : null}
      {lista.map((o) => (
        <section key={o.referencia} id={o.referencia} className="tarjeta" data-testid="obligacion" data-referencia={o.referencia} aria-labelledby={`t-${o.referencia}`}>
          <h2 id={`t-${o.referencia}`} className="titulo-seccion">
            {TITULO[o.paso]} · <span className="mono" data-testid="referencia-obligacion">{o.referencia}</span>
            {o.vencido ? <> · <span className="aviso-error" data-testid="obligacion-vencida">Vencido</span></> : null}
          </h2>
          <p className="sub">Obligación de un egreso restringido. No se muestra el egreso.</p>
          <dl className="datos" data-testid="datos-obligacion">
            <dt>{o.tipo === "reembolso" ? "Reembolso" : "Anticipo entregado"}</dt><dd>{pesos.format(Number(o.importe))} · {hora.format(o.entregadoEn)}</dd>
            {o.pendiente ? <><dt>Cambio pendiente</dt><dd data-testid="obligacion-pendiente">{pesos.format(Number(o.pendiente))}</dd></> : null}
            <dt>Sucursal que paga</dt><dd>{o.sucursalPaga}{o.lugar ? ` · ${LUGAR[o.lugar]}` : ""}</dd>
            {o.paso === "recibir_cambio" ? <><dt>Lo entrega</dt><dd data-testid="obligacion-entrega">{o.contraparte}</dd></> : null}
            {o.paso === "devolver_cambio" ? <><dt>A quién</dt><dd>A la responsable vigente de la {o.lugar ? LUGAR[o.lugar] : "caja"}, que lo cuenta y lo recibe</dd></> : null}
            {o.paso === "confirmar_reembolso" && o.contraparte ? <><dt>Lo pagó</dt><dd>{o.contraparte}</dd></> : null}
            {o.comprobarAntes && (o.paso === "confirmar_recepcion" || o.paso === "comprobar") ? <><dt>Comprobar antes de</dt><dd>{hora.format(o.comprobarAntes)}</dd></> : null}
            {o.devolverAntes && (o.paso === "devolver_cambio" || o.paso === "recibir_cambio") ? <><dt>Devolver antes de</dt><dd>{hora.format(o.devolverAntes)}</dd></> : null}
          </dl>
          {o.paso === "confirmar_recepcion" ? <FormularioConfirmarRecepcion referencia={o.referencia} importe={o.importe} /> : null}
          {o.paso === "comprobar" ? <FormularioComprobarObligacion referencia={o.referencia} entregado={o.importe} desde={o.desde} hoy={o.hoy} variasPartidas={o.variasPartidas} /> : null}
          {o.paso === "devolver_cambio" ? (
            <p className="aviso aviso-info" data-testid="obligacion-devolver">
              Entrega {pesos.format(Number(o.pendiente))} a la responsable vigente. Entra a caja cuando ella lo cuente y lo reciba (puede ser en partes).
            </p>
          ) : null}
          {o.paso === "recibir_cambio" ? <FormularioRecibirCambioObligacion referencia={o.referencia} pendiente={o.pendiente!} entrega={o.contraparte ?? ""} /> : null}
          {o.paso === "excedente_por_autorizar" ? (
            <p className="aviso aviso-info" data-testid="obligacion-excedente-por-autorizar">
              Declaraste que cubriste {pesos.format(Number(o.excedente))} con dinero personal. Falta que lo autorice quien tiene acceso y facultad; después registras ese pago aquí.
            </p>
          ) : null}
          {o.paso === "registrar_excedente" ? <FormularioRegistrarExcedente referencia={o.referencia} importe={o.excedente!} /> : null}
          {o.paso === "confirmar_reembolso" ? <FormularioConfirmarReembolsoObligacion referencia={o.referencia} importe={o.importe} /> : null}
          {o.preguntas.length ? (
            <div data-testid="obligacion-preguntas">
              <h3>Preguntas sobre lo que registraste</h3>
              {o.preguntas.map((q) => (
                <div key={q.id} className="tarjeta-interna" data-testid="obligacion-pregunta">
                  {q.linea ? <p className="sub">Sobre: «{q.linea.descripcion}» · {pesos.format(Number(q.linea.importe))}</p> : null}
                  <p><strong>{q.pregunta}</strong> <span className="sub">· {hora.format(q.en)}</span></p>
                  {q.respuesta
                    ? <p data-testid="obligacion-respuesta">Respondiste: «{q.respuesta.texto}» · {hora.format(q.respuesta.en)}</p>
                    : <FormularioResponderPregunta referencia={o.referencia} pregunta={q.id} />}
                </div>
              ))}
              <p className="sub">Tu respuesta queda registrada y no reemplaza lo que registraste.</p>
            </div>
          ) : null}
          {o.avisos.length ? (
            <ul className="lista-simple" data-testid="avisos-obligacion">
              {o.avisos.map((a, i) => (
                <li key={i}>Avisaste: «{a.nota}» · {hora.format(a.en)}{a.revision ? ` · Revisado por Dirección: «${a.revision.nota}»` : " · por revisar · Dirección"}</li>
              ))}
            </ul>
          ) : null}
          <FormularioAvisarError referencia={o.referencia} />
        </section>
      ))}
    </main>
  );
}

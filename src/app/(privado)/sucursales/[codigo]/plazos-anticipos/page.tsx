import Link from "next/link";
import { notFound } from "next/navigation";
import { FormularioPlazos } from "@/components/PlazosAnticipo";
import { obtenerBaseDatos } from "@/lib/db";
import { pantallaPlazos } from "@/lib/plazos-anticipo";
import { requerirSesion } from "@/lib/sesion-servidor";

export const metadata = { title: "Plazos de anticipos · Fitnessland" };

const fechaHora = new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", dateStyle: "medium", timeStyle: "short" });

/** Regla de la sucursal (5 dic 2026): plazos de anticipos en horas, solo Dirección; sin plazos no se entregan anticipos. */
export default async function PlazosAnticipos({ params, searchParams }: PageProps<"/sucursales/[codigo]/plazos-anticipos">) {
  const sesion = await requerirSesion();
  const { codigo } = await params;
  const { aviso } = await searchParams;
  const p = await pantallaPlazos(obtenerBaseDatos()!, sesion.usuarioId, codigo);
  if (!p) notFound();
  return (
    <main className="contenedor contenedor-medio">
      <p className="sub"><Link href={`/sucursales/${p.codigo}`}>← {p.nombre}</Link></p>
      <h1 className="cabecera-titulo">Plazos de anticipos · {p.nombre}</h1>
      <p className="sub">Solo datos ficticios. Regla de la sucursal que paga. Los configura Dirección, en horas; no hay plazos por omisión.</p>
      {aviso === "guardado" ? <p className="aviso aviso-ok" role="status">Plazos guardados con tu motivo. Aplican a los anticipos que se entreguen desde ahora.</p> : null}
      <section className="tarjeta" aria-labelledby="t-vigentes" data-testid="plazos-vigentes">
        <h2 id="t-vigentes" className="titulo-seccion">Vigentes</h2>
        {p.vigente ? (
          <dl className="datos-expediente">
            <dt>Para comprobar la compra</dt><dd data-testid="vigente-comprobar">{p.vigente.horasComprobar} horas desde la entrega</dd>
            <dt>Para devolver el cambio</dt><dd data-testid="vigente-cambio">{p.vigente.horasCambio} horas desde la comprobación</dd>
            <dt>Desde</dt><dd>{fechaHora.format(p.vigente.en)} · {p.vigente.por}</dd>
          </dl>
        ) : <p className="aviso aviso-info" data-testid="sin-plazos">Sin plazos configurados: en esta sucursal no se entregan anticipos nuevos.</p>}
        <p className="sub">Al vencer, el anticipo se marca «Vencido» y se avisa a Dirección, a quien autorizó y a quien recibió el dinero. No se cobra ni se descuenta nada automáticamente.</p>
      </section>
      {p.puedeConfigurar ? (
        <section className="tarjeta" aria-labelledby="t-cambiar">
          <h2 id="t-cambiar" className="titulo-seccion">{p.vigente ? "Cambiar los plazos" : "Configurar los plazos"}</h2>
          <FormularioPlazos codigo={p.codigo} />
        </section>
      ) : null}
      <section className="tarjeta" aria-labelledby="t-historial" data-testid="historial-plazos">
        <h2 id="t-historial" className="titulo-seccion">Historial</h2>
        {p.historial.length ? (
          <table className="tabla-simple">
            <thead><tr><th>Fecha y hora</th><th>Plazos</th><th>Motivo</th><th>Cuenta</th></tr></thead>
            <tbody>
              {p.historial.map((h, i) => (
                <tr key={i}><td>{fechaHora.format(h.en)}</td><td>{h.horasComprobar} h · {h.horasCambio} h</td><td>{h.motivo}</td><td>{h.por}</td></tr>
              ))}
            </tbody>
          </table>
        ) : <p className="sub">Todavía no hay cambios.</p>}
        <p className="sub">El historial no se edita ni se borra.</p>
      </section>
    </main>
  );
}

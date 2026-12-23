import Link from "next/link";
import { obtenerBaseDatos } from "@/lib/db";
import { pendientesClasificacion, type PendienteClasificacion } from "@/lib/reclasificacion";
import { requerirSesion } from "@/lib/sesion-servidor";

export const metadata = { title: "Pendientes de clasificación y revisión · Fitnessland" };

const pesos = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });
const fechaHora = new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", dateStyle: "medium", timeStyle: "short" });

function Lista({ items, testid, vacio }: { items: PendienteClasificacion[]; testid: string; vacio: string }) {
  if (!items.length) return <p className="sub" data-testid={`${testid}-vacio`}>{vacio}</p>;
  return (
    <table className="tabla" data-testid={testid}>
      <thead><tr><th>Clave</th><th>Sucursal</th><th>Concepto</th><th>Qué falta</th><th>Desde</th><th className="importe-celda">Importe</th></tr></thead>
      <tbody>
        {items.map((x, i) => (
          <tr key={`${x.clave}-${i}`} data-testid={`${testid}-fila`}>
            <td data-etiqueta="Clave"><Link href={`/sucursales/${x.sucursal}/gastos/${x.clave}`}>{x.clave}</Link></td>
            <td data-etiqueta="Sucursal">{x.sucursalNombre}</td>
            <td data-etiqueta="Concepto">{x.concepto}</td>
            <td data-etiqueta="Qué falta">{x.que}</td>
            <td data-etiqueta="Desde">{fechaHora.format(x.desde)}</td>
            <td className="importe-celda" data-etiqueta="Importe">{pesos.format(Number(x.importe))}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Pendientes de clasificación y revisión (Dirección; 22 dic 2026). No son «Mis obligaciones» (anticipos, cambio y
 * reembolsos a cargo de cada quien). Solo aparecen los egresos que esta persona puede consultar y clasificar.
 */
export default async function PendientesClasificacionPagina() {
  const sesion = await requerirSesion();
  const p = await pendientesClasificacion(obtenerBaseDatos()!, sesion.usuarioId);
  return (
    <main className="contenedor contenedor-amplio">
      <p className="sub"><Link href="/">← Inicio</Link></p>
      <h1 className="cabecera-titulo">Pendientes de clasificación y revisión</h1>
      <p className="sub">Para Dirección con acceso completo y alcance en las sucursales del egreso. Cada uno se atiende desde su gasto.</p>
      <section className="tarjeta" aria-labelledby="t-por-clasificar">
        <h2 id="t-por-clasificar" className="titulo-seccion">Por clasificar ({p.porClasificar.length})</h2>
        <p className="sub">Lo declarado sin clasificación y lo registrado en «Otros · por clasificar».</p>
        <Lista items={p.porClasificar} testid="por-clasificar" vacio="Nada por clasificar." />
      </section>
      <section className="tarjeta" aria-labelledby="t-por-revisar">
        <h2 id="t-por-revisar" className="titulo-seccion">Por revisar ({p.porRevisar.length})</h2>
        <p className="sub">Cambios en lo comprado sin revisión. Reclasificar no resuelve esta revisión ni autoriza un excedente o reembolso.</p>
        <Lista items={p.porRevisar} testid="por-revisar" vacio="Nada por revisar." />
      </section>
      {p.revisaOtra.length ? (
        <section className="tarjeta" aria-labelledby="t-revisa-otra">
          <h2 id="t-revisa-otra" className="titulo-seccion">Lo revisa otra persona ({p.revisaOtra.length})</h2>
          <p className="sub">Tienes acceso a estos gastos, pero no te toca revisarlos (por ejemplo, porque pagaste, registraste o recibiste el anticipo, o falta facultad). No son tareas tuyas.</p>
          <Lista items={p.revisaOtra} testid="revisa-otra" vacio="" />
        </section>
      ) : null}
    </main>
  );
}

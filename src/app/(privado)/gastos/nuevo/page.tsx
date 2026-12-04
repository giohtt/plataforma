import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { obtenerBaseDatos } from "@/lib/db";
import { atajosGasto, rutaFormularioGasto, type AtajoGasto } from "@/lib/gastos";
import { requerirSesion } from "@/lib/sesion-servidor";

export const metadata = { title: "Elegir sucursal · Fitnessland" };

const TITULO: Record<AtajoGasto, string> = { solicitud: "Solicitar gasto", "ya-pagado": "Registrar gasto ya pagado" };

/**
 * Atajo del inicio (aprobado el 4 dic 2026): con varias sucursales, primero se elige la sucursal y se abre su formulario.
 * Solo lista las sucursales donde la persona ya puede hacerlo; no cambia permisos ni reglas.
 */
export default async function ElegirSucursalGasto({ searchParams }: PageProps<"/gastos/nuevo">) {
  const sesion = await requerirSesion();
  const { tipo: t } = await searchParams;
  const tipo: AtajoGasto | null = t === "solicitud" || t === "ya-pagado" ? t : null;
  if (!tipo) notFound();
  const atajos = await atajosGasto(obtenerBaseDatos()!, sesion.usuarioId);
  const sucursales = tipo === "solicitud" ? atajos.solicitar : atajos.yaPagado;
  if (!sucursales.length) notFound();
  if (sucursales.length === 1) redirect(rutaFormularioGasto(tipo, sucursales[0].codigo));
  return (
    <main className="contenedor">
      <p className="sub"><Link href="/">← Inicio</Link></p>
      <h1 className="cabecera-titulo">{TITULO[tipo]}</h1>
      <p className="sub">Elige la sucursal del gasto (la beneficiada). Si paga otra sucursal, lo indicas en el formulario. Solo datos ficticios.</p>
      <ul className="rejilla-sucursales" data-testid="elegir-sucursal-gasto">
        {sucursales.map((s) => (
          <li key={s.id}>
            <Link className="tarjeta-sucursal" href={rutaFormularioGasto(tipo, s.codigo)} data-codigo={s.codigo}>
              <span className="tarjeta-sucursal-texto"><strong>{s.nombre}</strong>{s.inactiva ? <span className="sub" data-testid="sucursal-inactiva">Inactiva</span> : null}</span>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}

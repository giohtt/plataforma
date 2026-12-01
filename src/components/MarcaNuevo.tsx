import type { MarcaGasto } from "@/lib/gastos";

/**
 * Marca «Nuevo para ti» / «Actualizado» de un gasto (1 dic 2026): solo la ve la persona a la que le aplica, se quita al
 * abrir el gasto y vuelve cuando otra persona registra algo nuevo. No es una autorización.
 */
export function MarcaNuevo({ marca, paso }: { marca: MarcaGasto | null; paso: string | null }) {
  if (!marca) return null;
  return (
    <span className="marca-nuevo" data-testid={`marca-${marca}`}>
      {marca === "nuevo" ? "Nuevo para ti" : "Actualizado"}
      {marca === "actualizado" && paso ? <span className="marca-nuevo-paso"> · {paso}</span> : null}
    </span>
  );
}

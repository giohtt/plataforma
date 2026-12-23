"use client";

import { useActionState, useState } from "react";
import { accionReclasificar } from "@/app/acciones-reclasificacion";
import type { Categoria } from "@/lib/gastos";
import { NOMBRE_PARTE, type LineaReclasificable } from "@/lib/reclasificacion";

const pesos = (v: string) => new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(Number(v));
const periodo = (p: { desde: string; hasta: string } | null) => (p ? ` · periodo ${p.desde} a ${p.hasta}` : "");

/**
 * Reclasificar lo comprado (Dirección, 22 dic 2026): primero la vista previa (mismo importe, quién gana o pierde acceso)
 * y después la confirmación. No cambia importes, fechas, proveedor, autorizaciones ni dinero.
 */
export function FormularioReclasificar({ codigo, clave, lineas, subcuentas }: { codigo: string; clave: string; lineas: LineaReclasificable[]; subcuentas: Categoria[] }) {
  const [estado, accion, enviando] = useActionState(accionReclasificar, null);
  const v = estado?.valores ?? {};
  const campo = (l: Pick<LineaReclasificable, "parte" | "orden">) => `${l.parte === "excedente" ? "excedente" : "linea"}_${l.orden}`;
  const [elegidas, setElegidas] = useState<Record<string, string>>(() => Object.fromEntries(lineas.map((l) => [campo(l), v[`${campo(l)}_categoria`] ?? ""])));
  // «Volver a editar» oculta la vista previa de este intento (el siguiente envío calcula otra).
  const [editarEn, setEditarEn] = useState<number | null>(null);
  const previa = estado?.previa && editarEn !== estado.intento ? estado.previa : null;
  const cambiaAcceso = previa ? previa.pierden.length > 0 || previa.ganan.length > 0 : false;
  return (
    <form action={accion} className="formulario" noValidate key={estado?.intento ?? 0} data-testid="formulario-reclasificar">
      <h3>Reclasificar lo comprado</h3>
      {estado?.error ? <p className="aviso aviso-error" role="alert" data-testid="error-reclasificar">{estado.error}</p> : null}
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="clave" value={clave} />
      {previa ? (
        <div data-testid="previa-reclasificar">
          <p className="aviso aviso-info">Vista previa: todavía no se guarda nada.</p>
          <ul className="lista-simple">
            {previa.lineas.map((l) => (
              <li key={campo(l)} data-testid={`previa-${campo(l)}`}><b>{NOMBRE_PARTE[l.parte]}{l.descripcion ? ` de «${l.descripcion}»` : ""}</b> · {pesos(l.importe)}: {l.antes.codigo} · {l.antes.ruta}{periodo(l.antes.periodo)} → <b>{l.despues.codigo} · {l.despues.ruta}{periodo(l.despues.periodo)}</b></li>
            ))}
          </ul>
          <p className="sub" data-testid="previa-total">Total pagado: {pesos(previa.total)}, sin cambio. El mismo importe pasa de una subcuenta a otra; no se suma de nuevo ni cambia fechas, proveedor, autorizaciones ni dinero.</p>
          {cambiaAcceso ? (
            <div className="aviso aviso-error" data-testid="previa-acceso">
              <p><b>Cambia quién puede consultar este egreso.</b></p>
              {previa.pierden.length ? <p>Pierden acceso: {previa.pierden.join(", ")}.</p> : null}
              {previa.ganan.length ? <p>Ganan acceso: {previa.ganan.join(", ")}.</p> : null}
              {previa.advertencia ? <p data-testid="previa-advertencia"><b>{previa.advertencia}</b></p> : null}
              <p className="sub">Los permisos y restricciones vigentes protegen también las consultas con cortes anteriores.</p>
              <label className="casilla"><input type="checkbox" name="confirmo_acceso" value="si" data-testid="confirmo-acceso" />
                {previa.ganan.length ? " Revisé quién gana o pierde acceso y confirmo que podrán consultar también el historial y las clasificaciones anteriormente restringidas" : " Revisé quién pierde acceso y lo confirmo"}</label>
            </div>
          ) : <p className="sub" data-testid="previa-sin-acceso">No cambia quién puede consultar este egreso.</p>}
          <p className="sub">No resuelve la revisión de un «Cambio en lo comprado» ni autoriza un excedente o reembolso.</p>
          {Object.entries(v).map(([k, x]) => <input key={k} type="hidden" name={k} value={x} />)}
          <input type="hidden" name="huella" value={previa.huella} />
          <button className="boton boton-principal" type="submit" name="paso" value="confirmar" disabled={enviando}>{enviando ? "Guardando…" : "Confirmar reclasificación"}</button>{" "}
          <button className="boton" type="button" onClick={() => setEditarEn(estado?.intento ?? 0)}>Volver a editar</button>
        </div>
      ) : (
        <>
          {lineas.map((l) => {
            const k = campo(l);
            const sub = subcuentas.find((c) => c.clave === elegidas[k]);
            return (
              <div className="campos-fila" key={k} data-testid={`reclasificar-${k}`}>
                <div className="campo">
                  <label htmlFor={`reclasificar-${k}`}>{NOMBRE_PARTE[l.parte]}{l.descripcion ? ` de «${l.descripcion}»` : ""} · {pesos(l.importe)} · {l.codigo} · {l.ruta}{periodo(l.periodo)}{l.reclasificada ? " (reclasificada)" : ""}</label>
                  <select id={`reclasificar-${k}`} name={`${k}_categoria`} value={elegidas[k]} onChange={(e) => setElegidas({ ...elegidas, [k]: e.target.value })}>
                    <option value="">Sin cambio</option>
                    {subcuentas.filter((c) => c.clave !== l.categoria || c.requierePeriodo).map((c) => <option key={c.clave} value={c.clave}>{c.nombre}{c.requierePeriodo ? " · requiere periodo" : ""}</option>)}
                  </select>
                </div>
                {sub?.requierePeriodo ? (
                  <>
                    <div className="campo">
                      <label htmlFor={`reclasificar-${k}-desde`}>Periodo: desde</label>
                      <input id={`reclasificar-${k}-desde`} name={`${k}_desde`} type="date" defaultValue={v[`${k}_desde`] ?? ""} />
                    </div>
                    <div className="campo">
                      <label htmlFor={`reclasificar-${k}-hasta`}>Hasta</label>
                      <input id={`reclasificar-${k}-hasta`} name={`${k}_hasta`} type="date" defaultValue={v[`${k}_hasta`] ?? ""} />
                    </div>
                  </>
                ) : null}
              </div>
            );
          })}
          <div className="campo">
            <label htmlFor="motivo-reclasificar">Motivo (obligatorio)</label>
            <textarea id="motivo-reclasificar" name="motivo" rows={2} maxLength={300} defaultValue={v.motivo ?? ""} />
          </div>
          <p className="sub">Corrige una clasificación equivocada de lo realmente comprado; solo cambia el importe de cada parte que elijas. Si de verdad se compró algo distinto, no es una reclasificación: va en la revisión de «Cambio en lo comprado».
            Pasar algo a una cuenta restringida (por ejemplo, remuneraciones) solo procede si siempre fue eso y se registró mal; respeta la separación y el periodo, y la vista previa muestra quién gana o pierde acceso.
            Se conserva la clasificación anterior en el historial; cada reporte usa la que corresponde a su corte.</p>
          <button className="boton boton-principal" type="submit" name="paso" value="previa" disabled={enviando}>{enviando ? "Calculando…" : "Ver vista previa"}</button>
        </>
      )}
    </form>
  );
}

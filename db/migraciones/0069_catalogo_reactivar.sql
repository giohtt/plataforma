-- 0069 · Bloque 6, decisión 9 (acordado el 7 dic 2026, 14:39; solo datos ficticios): reactivar en el catálogo de egresos.
--   - Solo Dirección general reactiva grupos, cuentas principales y subcuentas, con vista previa, motivo e historial.
--   - Se conserva el código y no cambia ningún registro anterior.
--   - Una subcuenta solo queda disponible si ella, su cuenta y su grupo están activos (subcuenta_seleccionable, 0066):
--     reactivar un grupo no reactiva por sí solo las cuentas o subcuentas que se desactivaron aparte.

alter table catalogo_cambio drop constraint catalogo_cambio_accion_check;
alter table catalogo_cambio add constraint catalogo_cambio_accion_check check (accion in ('crear', 'renombrar', 'desactivar', 'reactivar'));
alter table catalogo_cambio drop constraint cambio_nombres;
alter table catalogo_cambio add constraint cambio_nombres check (
  (accion = 'crear' and nombre_anterior is null and nombre_nuevo is not null)
  or (accion = 'renombrar' and nombre_anterior is not null and nombre_nuevo is not null and nombre_anterior <> nombre_nuevo)
  or (accion in ('desactivar', 'reactivar') and nombre_anterior is null and nombre_nuevo is null));

create or replace function catalogo_revisar_cambio(p_nivel text, p_objeto text, p_codigo text, p_prueba boolean,
                                                   p_nombre_antes text, p_nombre_despues text, p_activo_antes boolean, p_activo_despues boolean)
returns void
language plpgsql as $$
begin
  if p_nombre_antes is distinct from p_nombre_despues and p_activo_antes is distinct from p_activo_despues then
    raise exception 'Catálogo de egresos: renombrar y cambiar si está activo son cambios separados' using errcode = 'check_violation';
  end if;
  if p_nombre_antes is distinct from p_nombre_despues then
    if p_prueba then
      raise exception 'Las categorías de prueba no se renombran' using errcode = 'insufficient_privilege';
    end if;
    if not catalogo_respaldado(p_nivel, p_objeto, 'renombrar', p_codigo, p_nombre_antes, p_nombre_despues) then
      raise exception 'Catálogo de egresos: renombrar requiere a Dirección general, con motivo e historial' using errcode = 'insufficient_privilege';
    end if;
  elsif p_activo_antes is distinct from p_activo_despues then
    if p_prueba then
      raise exception 'Las categorías de prueba siguen disponibles: no se desactivan' using errcode = 'insufficient_privilege';
    end if;
    if not catalogo_respaldado(p_nivel, p_objeto, case when p_activo_despues then 'reactivar' else 'desactivar' end, p_codigo, null, null) then
      raise exception 'Catálogo de egresos: % requiere a Dirección general, con motivo e historial',
        case when p_activo_despues then 'reactivar' else 'desactivar' end using errcode = 'insufficient_privilege';
    end if;
  end if;
end $$;

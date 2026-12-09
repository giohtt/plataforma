-- 0073 · Catálogo de egresos (acordado el 7 dic 2026, 12:20 y 13:49; 8 dic, 16:48; solo datos ficticios): marcar y
-- desmarcar cuentas principales como restringidas, ahora que el ocultamiento está completo (0071 y 0072).
--   - Solo Dirección general, con vista previa (gastos que se ocultan o vuelven a verse, personas con acceso y
--     obligaciones en curso), motivo e historial. Desmarcar exige además una confirmación expresa.
--   - Marcar no cambia ningún registro: oculta los egresos de esa cuenta a quien no tiene acceso vigente; los importes
--     siguen contando en caja. Las obligaciones en curso se atienden en «Mis obligaciones».
--   - Las categorías de prueba no se marcan. Una cuenta se crea sin marcar.

alter table catalogo_cambio drop constraint catalogo_cambio_accion_check;
alter table catalogo_cambio add constraint catalogo_cambio_accion_check
  check (accion in ('crear', 'renombrar', 'desactivar', 'reactivar', 'restringir', 'quitar_restriccion'));
alter table catalogo_cambio drop constraint cambio_nombres;
alter table catalogo_cambio add constraint cambio_nombres check (
  (accion = 'crear' and nombre_anterior is null and nombre_nuevo is not null)
  or (accion = 'renombrar' and nombre_anterior is not null and nombre_nuevo is not null and nombre_anterior <> nombre_nuevo)
  or (accion in ('desactivar', 'reactivar', 'restringir', 'quitar_restriccion') and nombre_anterior is null and nombre_nuevo is null));
alter table catalogo_cambio add constraint restriccion_solo_cuentas
  check (accion not in ('restringir', 'quitar_restriccion') or nivel = 'cuenta');

create or replace function catalogo_cuenta_valida() returns trigger
language plpgsql as $$
declare
  g catalogo_grupo;
begin
  if tg_op = 'DELETE' then
    raise exception 'Catálogo de egresos: una cuenta no se borra; se desactiva' using errcode = 'insufficient_privilege';
  end if;
  select * into g from catalogo_grupo where id = coalesce(new.grupo_id, old.grupo_id);
  if tg_op = 'UPDATE' then
    if (new.id, new.grupo_id, new.codigo, new.creado_en) is distinct from (old.id, old.grupo_id, old.codigo, old.creado_en) then
      raise exception 'Catálogo de egresos: de la cuenta solo cambian el nombre, si está activa y si es restringida (no se mueve de grupo)' using errcode = 'insufficient_privilege';
    end if;
    if new.restringida is distinct from old.restringida then
      if (new.nombre, new.activa) is distinct from (old.nombre, old.activa) then
        raise exception 'Catálogo de egresos: marcar como restringida es un cambio aparte' using errcode = 'check_violation';
      end if;
      if g.de_prueba then
        raise exception 'Las categorías de prueba no se marcan como restringidas' using errcode = 'insufficient_privilege';
      end if;
      if not catalogo_respaldado('cuenta', old.id::text, case when new.restringida then 'restringir' else 'quitar_restriccion' end, old.codigo, null, null) then
        raise exception 'Catálogo de egresos: marcar o desmarcar una cuenta restringida requiere a Dirección general, con vista previa, motivo e historial'
          using errcode = 'insufficient_privilege';
      end if;
      return new;
    end if;
    perform catalogo_revisar_cambio('cuenta', old.id::text, old.codigo, g.de_prueba, old.nombre, new.nombre, old.activa, new.activa);
    return new;
  end if;
  if new.restringida then
    raise exception 'Una cuenta se crea sin marcar; se marca después, con vista previa y motivo' using errcode = 'check_violation';
  end if;
  if left(new.codigo, 2) <> g.codigo then
    raise exception 'El código de la cuenta debe empezar con el de su grupo (%)', g.codigo using errcode = 'check_violation';
  end if;
  if not g.de_prueba then
    if not g.activo then
      raise exception 'El grupo está desactivado: no se le agregan cuentas' using errcode = 'check_violation';
    end if;
    if not new.activa or not catalogo_respaldado('cuenta', new.id::text, 'crear', new.codigo, null, new.nombre) then
      raise exception 'Catálogo de egresos: crear una cuenta requiere a Dirección general, con motivo e historial' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end $$;

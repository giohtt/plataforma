-- 0075 · Catálogo de egresos, PR 6 (acordado el 20 dic 2026, 21:41; solo datos ficticios): «Va en solicitud aparte».
--   - Marca de la cuenta principal, que solo Dirección general pone o quita, con vista previa, motivo e historial. Todas
--     sus subcuentas la heredan. Al cargar el catálogo real, remuneraciones la llevará.
--   - Una solicitud puede tener varias partidas de esa misma cuenta, pero ninguna de otra, aunque también sea restringida.
--   - Es independiente de la restricción: marcar una no activa la otra.
--   - Cambiarla no reescribe lo registrado: se revisa al registrar una versión nueva (las correcciones aplican la regla
--     vigente).

alter table catalogo_cuenta add column solicitud_aparte boolean not null default false;

alter table catalogo_cambio drop constraint catalogo_cambio_accion_check;
alter table catalogo_cambio add constraint catalogo_cambio_accion_check
  check (accion in ('crear', 'renombrar', 'desactivar', 'reactivar', 'restringir', 'quitar_restriccion', 'requerir_periodo', 'quitar_periodo',
                    'marcar_aparte', 'quitar_aparte'));
alter table catalogo_cambio drop constraint cambio_nombres;
alter table catalogo_cambio add constraint cambio_nombres check (
  (accion = 'crear' and nombre_anterior is null and nombre_nuevo is not null)
  or (accion = 'renombrar' and nombre_anterior is not null and nombre_nuevo is not null and nombre_anterior <> nombre_nuevo)
  or (accion in ('desactivar', 'reactivar', 'restringir', 'quitar_restriccion', 'requerir_periodo', 'quitar_periodo', 'marcar_aparte', 'quitar_aparte')
      and nombre_anterior is null and nombre_nuevo is null));
alter table catalogo_cambio add constraint aparte_solo_cuentas
  check (accion not in ('marcar_aparte', 'quitar_aparte') or nivel = 'cuenta');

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
      raise exception 'Catálogo de egresos: de la cuenta solo cambian el nombre, si está activa, si es restringida y si va en solicitud aparte (no se mueve de grupo)' using errcode = 'insufficient_privilege';
    end if;
    if new.solicitud_aparte is distinct from old.solicitud_aparte then
      if (new.nombre, new.activa, new.restringida) is distinct from (old.nombre, old.activa, old.restringida) then
        raise exception 'Catálogo de egresos: «Va en solicitud aparte» es un cambio aparte' using errcode = 'check_violation';
      end if;
      if g.de_prueba then
        raise exception 'Las categorías de prueba no se modifican aquí' using errcode = 'insufficient_privilege';
      end if;
      if not catalogo_respaldado('cuenta', old.id::text, case when new.solicitud_aparte then 'marcar_aparte' else 'quitar_aparte' end, old.codigo, null, null) then
        raise exception 'Catálogo de egresos: «Va en solicitud aparte» requiere a Dirección general, con vista previa, motivo e historial'
          using errcode = 'insufficient_privilege';
      end if;
      return new;
    end if;
    if new.restringida is distinct from old.restringida then
      if (new.nombre, new.activa, new.solicitud_aparte) is distinct from (old.nombre, old.activa, old.solicitud_aparte) then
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
  if new.restringida or new.solicitud_aparte then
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

create or replace function partidas_de_la_version() returns trigger
language plpgsql as $$
declare
  suma numeric;
begin
  if not exists (select 1 from gasto_partida where gasto_id = new.gasto_id and version = new.version) then
    insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta)
    values (new.gasto_id, new.version, 1, new.categoria, new.importe, '', '', '');
  end if;
  select sum(importe) into suma from gasto_partida where gasto_id = new.gasto_id and version = new.version;
  if suma <> new.importe then
    raise exception 'Las partidas deben sumar exactamente el importe (% de %)', suma, new.importe using errcode = 'check_violation';
  end if;
  if not exists (select 1 from gasto_partida where gasto_id = new.gasto_id and version = new.version and orden = 1 and categoria = new.categoria) then
    raise exception 'La primera partida es la subcuenta de la solicitud' using errcode = 'check_violation';
  end if;
  if (select count(distinct cu.restringida) from gasto_partida p join categoria_gasto s on s.clave = p.categoria
      join catalogo_cuenta cu on cu.id = s.cuenta_id where p.gasto_id = new.gasto_id and p.version = new.version) > 1 then
    raise exception 'No se mezclan partidas de cuentas restringidas con otras: van en una solicitud aparte' using errcode = 'check_violation';
  end if;
  -- «Va en solicitud aparte» (20 dic 2026): si alguna partida es de una cuenta marcada, todas son de esa misma cuenta
  -- (varias subcuentas de ella, sí; de otra cuenta, no, aunque también sea restringida).
  if exists (select 1 from gasto_partida p join categoria_gasto s on s.clave = p.categoria join catalogo_cuenta cu on cu.id = s.cuenta_id
             where p.gasto_id = new.gasto_id and p.version = new.version and cu.solicitud_aparte)
     and (select count(distinct s.cuenta_id) from gasto_partida p join categoria_gasto s on s.clave = p.categoria
          where p.gasto_id = new.gasto_id and p.version = new.version) > 1 then
    raise exception 'Esa cuenta va en una solicitud aparte: sus partidas no se mezclan con las de otra cuenta' using errcode = 'check_violation';
  end if;
  return null;
end $$;

-- 0074 · Catálogo de egresos, PR 5 (acordado el 7 dic 2026 y el 17 dic, 14:14; solo datos ficticios): partidas de cada
-- versión de un gasto, con el código, el nombre y la ruta con que se registraron, y el periodo que cubren.
--   - Cada versión de un gasto tiene sus partidas, que suman exactamente su importe. Por ahora, UNA sola partida por
--     versión: varias partidas quedan bloqueadas hasta que el pago y la comprobación de anticipos conserven el desglose
--     real (PR 6). Los límites y la compra dividida siguen revisando la compra completa, como hoy.
--   - Periodo que cubre: fecha inicial y final (la inicial igual o anterior a la final); puede ser futuro (una renta
--     anticipada). Es un dato aparte de la fecha del pago: no calcula por sí solo el gasto de cada mes.
--   - «Requiere periodo» es una marca de la subcuenta que Dirección general indica al crearla o cambia después, con vista
--     previa, motivo e historial. No modifica ni invalida versiones anteriores: se exige al registrar una versión nueva.
--   - Los gastos existentes quedan con una partida por su importe, con sus nombres de entonces y sin periodo.
--   - No se mezclan partidas de cuentas restringidas con otras; con varias cuentas restringidas, consultar el gasto exige
--     acceso a todas (egreso_visible ya revisa cada cuenta; ahora también las de las partidas).

alter table categoria_gasto add column requiere_periodo boolean not null default false;

alter table catalogo_cambio drop constraint catalogo_cambio_accion_check;
alter table catalogo_cambio add constraint catalogo_cambio_accion_check
  check (accion in ('crear', 'renombrar', 'desactivar', 'reactivar', 'restringir', 'quitar_restriccion', 'requerir_periodo', 'quitar_periodo'));
alter table catalogo_cambio drop constraint cambio_nombres;
alter table catalogo_cambio add constraint cambio_nombres check (
  (accion = 'crear' and nombre_anterior is null and nombre_nuevo is not null)
  or (accion = 'renombrar' and nombre_anterior is not null and nombre_nuevo is not null and nombre_anterior <> nombre_nuevo)
  or (accion in ('desactivar', 'reactivar', 'restringir', 'quitar_restriccion', 'requerir_periodo', 'quitar_periodo')
      and nombre_anterior is null and nombre_nuevo is null));
alter table catalogo_cambio add constraint periodo_solo_subcuentas
  check (accion not in ('requerir_periodo', 'quitar_periodo') or nivel = 'subcuenta');

create or replace function categoria_gasto_valida() returns trigger
language plpgsql as $$
declare
  cu catalogo_cuenta;
  g  catalogo_grupo;
begin
  if tg_op = 'DELETE' then
    raise exception 'Catálogo de egresos: una subcuenta no se borra; se desactiva' using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'UPDATE' then
    if (new.clave, new.de_prueba) is distinct from (old.clave, old.de_prueba)
       or new.cuenta_id is distinct from old.cuenta_id or new.codigo is distinct from old.codigo then
      raise exception 'Catálogo de egresos: de la subcuenta solo cambian el nombre, si está activa y si requiere periodo (no se mueve de cuenta)'
        using errcode = 'insufficient_privilege';
    end if;
    if new.requiere_periodo is distinct from old.requiere_periodo then
      if (new.nombre, new.activa) is distinct from (old.nombre, old.activa) then
        raise exception 'Catálogo de egresos: «Requiere periodo» es un cambio aparte' using errcode = 'check_violation';
      end if;
      if old.de_prueba then
        raise exception 'Las categorías de prueba no se modifican aquí' using errcode = 'insufficient_privilege';
      end if;
      if not catalogo_respaldado('subcuenta', old.clave, case when new.requiere_periodo then 'requerir_periodo' else 'quitar_periodo' end, old.codigo, null, null) then
        raise exception 'Catálogo de egresos: cambiar «Requiere periodo» requiere a Dirección general, con vista previa, motivo e historial'
          using errcode = 'insufficient_privilege';
      end if;
      return new;
    end if;
    perform catalogo_revisar_cambio('subcuenta', old.clave, old.codigo, old.de_prueba, old.nombre, new.nombre, old.activa, new.activa);
    return new;
  end if;
  if new.cuenta_id is null or new.codigo is null then
    raise exception 'La subcuenta necesita su cuenta principal y su código' using errcode = 'check_violation';
  end if;
  select * into cu from catalogo_cuenta where id = new.cuenta_id;
  select * into g from catalogo_grupo where id = cu.grupo_id;
  if left(new.codigo, 5) <> cu.codigo then
    raise exception 'El código de la subcuenta debe empezar con el de su cuenta (%)', cu.codigo using errcode = 'check_violation';
  end if;
  if new.de_prueba <> g.de_prueba then
    raise exception 'Las categorías de prueba solo van en el grupo de pruebas, y solo ahí' using errcode = 'check_violation';
  end if;
  if new.requiere_periodo and (new.de_prueba
       or not catalogo_respaldado('subcuenta', new.clave, 'requerir_periodo', new.codigo, null, null)) then
    raise exception 'Catálogo de egresos: «Requiere periodo» requiere a Dirección general, con motivo e historial' using errcode = 'insufficient_privilege';
  end if;
  if not g.de_prueba then
    if not (cu.activa and g.activo) then
      raise exception 'La cuenta o su grupo están desactivados: no se les agregan subcuentas' using errcode = 'check_violation';
    end if;
    if not new.activa or not catalogo_respaldado('subcuenta', new.clave, 'crear', new.codigo, null, new.nombre) then
      raise exception 'Catálogo de egresos: crear una subcuenta requiere a Dirección general, con motivo e historial' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end $$;

-- Partidas: una fila por subcuenta de cada versión. El código, el nombre y la ruta se toman del catálogo al registrarla
-- (no los escribe quien la registra) y no cambian después.
create table gasto_partida (
  id            uuid primary key default gen_random_uuid(),
  gasto_id      uuid not null,
  version       int not null,
  orden         smallint not null check (orden >= 1),
  categoria     text not null references categoria_gasto (clave),
  importe       numeric(12, 2) not null check (importe > 0),
  periodo_desde date,
  periodo_hasta date,
  codigo        text not null,
  nombre        text not null,
  ruta          text not null,
  en            timestamptz not null default now(),
  foreign key (gasto_id, version) references gasto_version (gasto_id, version),
  unique (gasto_id, version, orden),
  constraint periodo_completo check ((periodo_desde is null) = (periodo_hasta is null)),
  constraint periodo_en_orden check (periodo_desde is null or periodo_desde <= periodo_hasta)
);
create index gasto_partida_de on gasto_partida (gasto_id);
create index gasto_partida_categoria on gasto_partida (categoria);

-- Los gastos existentes: una partida por versión, por su importe, con los nombres que tenían entonces y sin periodo.
insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta, en)
select v.gasto_id, v.version, 1, v.categoria, v.importe, s.codigo,
       nombre_subcuenta_al(v.categoria, v.en),
       nombre_catalogo_al('grupo', g.id::text, g.nombre, v.en) || ' › ' || nombre_catalogo_al('cuenta', cu.id::text, cu.nombre, v.en)
         || ' › ' || nombre_subcuenta_al(v.categoria, v.en),
       v.en
from gasto_version v join categoria_gasto s on s.clave = v.categoria
join catalogo_cuenta cu on cu.id = s.cuenta_id join catalogo_grupo g on g.id = cu.grupo_id;

create function gasto_partida_valida() returns trigger
language plpgsql as $$
declare
  s  categoria_gasto;
  cu catalogo_cuenta;
  g  catalogo_grupo;
  v  gasto_version;
  x  gasto;
begin
  if tg_op <> 'INSERT' then
    raise exception 'Una partida no se modifica ni se borra: se registra una versión nueva' using errcode = 'insufficient_privilege';
  end if;
  select * into v from gasto_version where gasto_id = new.gasto_id and version = new.version;
  select * into s from categoria_gasto where clave = new.categoria;
  select * into cu from catalogo_cuenta where id = s.cuenta_id;
  select * into g from catalogo_grupo where id = cu.grupo_id;
  new.codigo := s.codigo;
  new.nombre := s.nombre;
  new.ruta := g.nombre || ' › ' || cu.nombre || ' › ' || s.nombre;
  new.en := now();
  if s.requiere_periodo and new.periodo_desde is null then
    raise exception 'La subcuenta «%» requiere el periodo que cubre (fecha inicial y final)', s.nombre using errcode = 'check_violation';
  end if;
  if new.categoria <> v.categoria then
    -- Partidas además de la principal (la de la versión ya se revisó al registrarla).
    if not subcuenta_seleccionable(new.categoria) then
      raise exception 'La subcuenta «%» no está disponible', s.nombre using errcode = 'check_violation';
    end if;
    select * into x from gasto where id = new.gasto_id;
    if cu.restringida and not (acceso_restringido_en(v.registrada_por, cu.id, x.sucursal_id) and acceso_restringido_en(v.registrada_por, cu.id, x.sucursal_paga_id)) then
      raise exception 'La subcuenta no está disponible: es restringida y no tienes acceso vigente a ella' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end $$;
create trigger gasto_partida_valida before insert or update or delete on gasto_partida for each row execute function gasto_partida_valida();
create trigger gasto_partida_sin_vaciar before truncate on gasto_partida for each statement execute function impedir_modificacion();

-- Por ahora, una sola partida por versión (varias, con el PR 6 del desglose real al pagar).
create function una_partida_por_ahora() returns trigger
language plpgsql as $$
begin
  if exists (select 1 from gasto_partida where gasto_id = new.gasto_id and version = new.version) then
    raise exception 'Varias partidas en una solicitud todavía no están disponibles: falta el desglose real al pagar y al comprobar anticipos'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
create trigger una_partida_por_ahora before insert on gasto_partida for each row execute function una_partida_por_ahora();

-- Al confirmar la operación: cada versión nueva tiene sus partidas. Si quien la registró no las dio, queda una partida
-- por su importe y su subcuenta (sin periodo; si la subcuenta lo requiere, se rechaza). Las partidas suman exactamente el
-- importe, la primera es la subcuenta de la versión y no se mezclan cuentas restringidas con otras.
create function partidas_de_la_version() returns trigger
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
  return null;
end $$;
create constraint trigger partidas_de_la_version after insert on gasto_version
  deferrable initially deferred for each row execute function partidas_de_la_version();

-- Visibilidad y restricción: también las cuentas de las partidas.
create or replace function gasto_restringido(p_gasto uuid) returns boolean
language sql stable as $$
  select exists (select 1 from catalogo_cuenta where restringida)
     and exists (select 1 from (select v.categoria from gasto_version v where v.gasto_id = p_gasto
                                union select p.categoria from gasto_partida p where p.gasto_id = p_gasto) x
                 join categoria_gasto c on c.clave = x.categoria join catalogo_cuenta cu on cu.id = c.cuenta_id
                 where cu.restringida)
$$;
create or replace function egreso_visible(p_usuario uuid, p_gasto uuid) returns boolean
language sql stable as $$
  select not exists (select 1 from catalogo_cuenta where restringida)
      or not exists (
           select 1 from gasto g
           join (select v.gasto_id, v.categoria from gasto_version v where v.gasto_id = p_gasto
                 union select p.gasto_id, p.categoria from gasto_partida p where p.gasto_id = p_gasto) x on x.gasto_id = g.id
           join categoria_gasto c on c.clave = x.categoria
           join catalogo_cuenta cu on cu.id = c.cuenta_id
           where g.id = p_gasto and cu.restringida
             and not (acceso_restringido_en(p_usuario, cu.id, g.sucursal_id) and acceso_restringido_en(p_usuario, cu.id, g.sucursal_paga_id)))
$$;

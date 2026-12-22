-- 0080 · Catálogo de egresos, PR 8: reclasificación por Dirección (acordado el 21 dic 2026, 11:24 y el 22 dic, 10:20;
-- solo datos ficticios).
--   - Reclasificar corrige la subcuenta de lo realmente comprado (el desglose real de un pago ya registrado). No cambia
--     importes, fechas de pago, proveedor, autorizaciones ni movimientos de dinero: cada línea conserva su importe.
--   - Lo hace Dirección con acceso completo al egreso y alcance vigente en las dos sucursales, sin otro permiso.
--   - Motivo obligatorio. Se registra aparte y no modifica ni borra el registro anterior; el historial muestra
--     «Reclasificó» (distinto de «Clasificó lo declarado»).
--   - Cada consulta usa la clasificación vigente a su corte. La descarga de un reporte no cierra el periodo (el cierre de
--     periodos queda pendiente de diseño).
--   - La nueva subcuenta: activa; con su periodo si lo requiere; sin mezclar cuentas restringidas con otras ni cuentas
--     de «solicitud aparte» (remuneraciones) con otras; con acceso de quien reclasifica a todas las partidas en ambas
--     sucursales.
--   - Restricción: la clasificación anterior sigue protegiendo el egreso (también en cortes anteriores). Pasar a otra
--     cuenta restringida exige, para consultarlo, acceso también a la nueva: quien no lo tenga pierde acceso.
--   - No resuelve por sí sola la revisión de un «Cambio en lo comprado» ni autoriza un excedente o reembolso.

create table reclasificacion_partida (
  id            uuid primary key default gen_random_uuid(),
  -- Varias líneas del mismo pago se reclasifican juntas (una sola operación, un solo motivo).
  operacion     uuid not null,
  pago_id       uuid not null,
  orden         integer not null,
  categoria     text not null references categoria_gasto (clave),
  periodo_desde date,
  periodo_hasta date,
  codigo        text not null,
  nombre        text not null,
  ruta          text not null,
  -- Lo que tenía justo antes (para el historial; no se recalcula).
  antes_codigo  text not null,
  antes_nombre  text not null,
  antes_ruta    text not null,
  motivo        text not null check (length(btrim(motivo)) between 5 and 300),
  por           uuid not null references usuario (id),
  en            timestamptz not null default now(),
  foreign key (pago_id, orden) references pago_partida (pago_id, orden),
  unique (operacion, pago_id, orden),
  check ((periodo_desde is null) = (periodo_hasta is null)),
  check (periodo_desde <= periodo_hasta)
);
create index reclasificacion_partida_linea on reclasificacion_partida (pago_id, orden, en);
comment on table reclasificacion_partida is
  'Reclasificación de lo realmente comprado (22 dic 2026). No cambia importes ni dinero; no se modifica ni se borra.';

-- Clasificación de una línea del desglose real vigente a un corte: la última reclasificación hasta entonces o la original.
create function partida_al(p_pago uuid, p_orden integer, p_corte timestamptz,
                           out categoria text, out codigo text, out nombre text, out ruta text,
                           out periodo_desde date, out periodo_hasta date, out reclasificada boolean)
language sql stable as $$
  select coalesce(r.categoria, x.categoria), coalesce(r.codigo, x.codigo), coalesce(r.nombre, x.nombre), coalesce(r.ruta, x.ruta),
         case when r.id is null then x.periodo_desde else r.periodo_desde end,
         case when r.id is null then x.periodo_hasta else r.periodo_hasta end,
         r.id is not null
  from pago_partida x
  left join lateral (select * from reclasificacion_partida y where y.pago_id = x.pago_id and y.orden = x.orden and y.en <= p_corte
                     order by y.en desc, y.id desc limit 1) r on true
  where x.pago_id = p_pago and x.orden = p_orden
$$;

-- Quién reclasifica: igual que clasificar (acceso completo y Dirección en las dos sucursales).
create function puede_reclasificar(p_usuario uuid, p_gasto uuid) returns boolean
language sql stable as $$
  select exists (
    select 1 from gasto g
    where g.id = p_gasto and egreso_visible(p_usuario, g.id)
      and exists (select 1 from perfiles_en_sucursal(p_usuario, g.sucursal_id) r where r = 'direccion')
      and exists (select 1 from perfiles_en_sucursal(p_usuario, g.sucursal_paga_id) r where r = 'direccion'))
$$;

create function reclasificacion_valida() returns trigger
language plpgsql as $$
declare
  p  pago_gasto;
  x  gasto;
  d  record;
  a  record;
begin
  if tg_op <> 'INSERT' then
    raise exception 'Una reclasificación no se modifica ni se borra: se registra otra' using errcode = 'insufficient_privilege';
  end if;
  select * into p from pago_gasto where id = new.pago_id;
  select * into x from gasto where id = p.gasto_id;
  if not puede_reclasificar(new.por, x.id) then
    raise exception 'Reclasificar requiere acceso completo y Dirección en las dos sucursales' using errcode = 'insufficient_privilege';
  end if;
  select * into d from datos_subcuenta(new.categoria);
  if not subcuenta_seleccionable(new.categoria) then
    raise exception 'La subcuenta «%» no está disponible', d.nombre using errcode = 'check_violation';
  end if;
  if d.requiere_periodo and new.periodo_desde is null then
    raise exception 'La subcuenta «%» requiere el periodo que cubre (fecha inicial y final)', d.nombre using errcode = 'check_violation';
  end if;
  if not d.requiere_periodo then
    new.periodo_desde := null;
    new.periodo_hasta := null;
  end if;
  if d.restringida and not (acceso_restringido_en(new.por, d.cuenta_id, x.sucursal_id) and acceso_restringido_en(new.por, d.cuenta_id, x.sucursal_paga_id)) then
    raise exception 'La subcuenta no está disponible: es restringida y no tienes acceso vigente a ella' using errcode = 'insufficient_privilege';
  end if;
  select * into a from partida_al(new.pago_id, new.orden, now());
  if a.categoria = new.categoria and a.periodo_desde is not distinct from new.periodo_desde and a.periodo_hasta is not distinct from new.periodo_hasta then
    raise exception 'Esa línea ya tiene esa subcuenta' using errcode = 'check_violation';
  end if;
  new.codigo := d.codigo;
  new.nombre := d.nombre;
  new.ruta := d.ruta;
  new.antes_codigo := a.codigo;
  new.antes_nombre := a.nombre;
  new.antes_ruta := a.ruta;
  new.en := now();
  return new;
end $$;
create trigger reclasificacion_valida before insert or update or delete on reclasificacion_partida for each row execute function reclasificacion_valida();
create trigger reclasificacion_sin_vaciar before truncate on reclasificacion_partida for each statement execute function impedir_modificacion();

-- Al terminar la operación: las líneas del pago, con su clasificación vigente, cumplen la separación (restringidas y
-- «solicitud aparte») igual que al registrar el pago. Los importes no cambian, así que la suma sigue exacta.
create function reclasificacion_separada() returns trigger
language plpgsql as $$
declare
  p     pago_gasto;
  restr boolean;
begin
  select * into p from pago_gasto where id = new.pago_id;
  select bool_or(cu.restringida) into restr from gasto_partida gp join categoria_gasto s on s.clave = gp.categoria
    join catalogo_cuenta cu on cu.id = s.cuenta_id where gp.gasto_id = p.gasto_id and gp.version = p.version;
  if exists (select 1 from pago_partida pp cross join lateral partida_al(pp.pago_id, pp.orden, 'infinity') e
             join categoria_gasto s on s.clave = e.categoria join catalogo_cuenta cu on cu.id = s.cuenta_id
             where pp.pago_id = p.id and cu.restringida and not restr) then
    raise exception 'No se pasa a una cuenta restringida lo de un gasto que no lo era: se registra como gasto ya pagado restringido'
      using errcode = 'check_violation';
  end if;
  if exists (select 1 from pago_partida pp cross join lateral partida_al(pp.pago_id, pp.orden, 'infinity') e
             join categoria_gasto s on s.clave = e.categoria join catalogo_cuenta cu on cu.id = s.cuenta_id
             where pp.pago_id = p.id and not cu.restringida and restr) then
    raise exception 'No se mezclan partidas de cuentas restringidas con otras: van en una solicitud aparte' using errcode = 'check_violation';
  end if;
  if exists (select 1 from (select gp.categoria from gasto_partida gp where gp.gasto_id = p.gasto_id and gp.version = p.version
                            union select e.categoria from pago_partida pp cross join lateral partida_al(pp.pago_id, pp.orden, 'infinity') e where pp.pago_id = p.id) c
             join categoria_gasto s on s.clave = c.categoria join catalogo_cuenta cu on cu.id = s.cuenta_id where cu.solicitud_aparte)
     and (select count(distinct s.cuenta_id) from (select e.categoria from pago_partida pp cross join lateral partida_al(pp.pago_id, pp.orden, 'infinity') e where pp.pago_id = p.id) c
          join categoria_gasto s on s.clave = c.categoria) > 1 then
    raise exception 'Esa cuenta va en una solicitud aparte: sus partidas no se mezclan con las de otra cuenta' using errcode = 'check_violation';
  end if;
  return null;
end $$;
create constraint trigger reclasificacion_separada after insert on reclasificacion_partida
  deferrable initially deferred for each row execute function reclasificacion_separada();

-- Visibilidad y restricción: también las subcuentas a las que se reclasificó (la anterior sigue protegiendo).
create or replace function gasto_restringido(p_gasto uuid) returns boolean
language sql stable as $$
  select exists (select 1 from catalogo_cuenta where restringida)
     and exists (select 1 from (select v.categoria from gasto_version v where v.gasto_id = p_gasto
                                union select p.categoria from gasto_partida p where p.gasto_id = p_gasto
                                union select pp.categoria from pago_partida pp join pago_gasto pg on pg.id = pp.pago_id where pg.gasto_id = p_gasto
                                union select r.categoria from reclasificacion_partida r join pago_gasto pg on pg.id = r.pago_id where pg.gasto_id = p_gasto
                                union select coalesce(l.categoria, c.categoria) from anticipo_gasto a join linea_comprobada l on l.anticipo_id = a.id
                                      left join clasificacion_linea c on c.anticipo_id = l.anticipo_id and c.orden = l.orden where a.gasto_id = p_gasto) x
                 join categoria_gasto c on c.clave = x.categoria join catalogo_cuenta cu on cu.id = c.cuenta_id
                 where cu.restringida)
$$;
create or replace function egreso_visible(p_usuario uuid, p_gasto uuid) returns boolean
language sql stable as $$
  select not exists (select 1 from catalogo_cuenta where restringida)
      or not exists (
           select 1 from gasto g
           join (select v.gasto_id, v.categoria from gasto_version v where v.gasto_id = p_gasto
                 union select p.gasto_id, p.categoria from gasto_partida p where p.gasto_id = p_gasto
                 union select pg.gasto_id, pp.categoria from pago_partida pp join pago_gasto pg on pg.id = pp.pago_id where pg.gasto_id = p_gasto
                 union select pg.gasto_id, r.categoria from reclasificacion_partida r join pago_gasto pg on pg.id = r.pago_id where pg.gasto_id = p_gasto
                 union select a.gasto_id, coalesce(l.categoria, c.categoria) from anticipo_gasto a join linea_comprobada l on l.anticipo_id = a.id
                       left join clasificacion_linea c on c.anticipo_id = l.anticipo_id and c.orden = l.orden where a.gasto_id = p_gasto) x
             on x.gasto_id = g.id
           join categoria_gasto c on c.clave = x.categoria
           join catalogo_cuenta cu on cu.id = c.cuenta_id
           where g.id = p_gasto and cu.restringida
             and not (acceso_restringido_en(p_usuario, cu.id, g.sucursal_id) and acceso_restringido_en(p_usuario, cu.id, g.sucursal_paga_id)))
$$;

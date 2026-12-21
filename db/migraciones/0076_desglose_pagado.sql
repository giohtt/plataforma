-- 0076 · Catálogo de egresos, PR 6 (acordado el 7 dic 2026 y el 21 dic 2026, 09:30; solo datos ficticios):
-- desglose real de lo pagado.
--   - Cada pago (directo, al comprobar un anticipo o de un gasto ya pagado) tiene su desglose real, que suma exactamente
--     lo pagado. No hay reparto proporcional automático.
--   - Con una sola partida solicitada, todo lo pagado va a esa subcuenta (se registra sola).
--   - Con varias: si se paga el mismo importe, se propone el desglose solicitado y quien paga lo confirma; con un importe
--     distinto, quien paga lo captura del comprobante. (La aplicación pide la confirmación; aquí se guarda cómo se hizo.)
--   - Una línea de una subcuenta que no estaba en lo solicitado es un «Cambio en lo comprado · por revisar». Una
--     reducción de precio comprando lo mismo no lo es.
--   - No se agrega una partida restringida a un gasto que no lo era (ni una no restringida a uno restringido); tampoco
--     se rompe «Va en solicitud aparte».
--   - La revisión posterior la hace, con motivo, quien tiene acceso completo y facultad suficiente para la compra completa
--     en todas las sucursales involucradas; nunca quien pagó o recibió el anticipo, salvo Dirección con lo propio. No es
--     autorización previa, no suma de nuevo ni mueve dinero.
--   - Varias partidas siguen bloqueadas (una_partida_por_ahora) hasta verificar todo el circuito.

alter table pago_gasto add column desglose text not null default 'unica_partida'
  check (desglose in ('unica_partida', 'propuesto_confirmado', 'capturado', 'igual_al_registrado'));
comment on column pago_gasto.desglose is
  'Cómo se obtuvo el desglose real: una sola partida; propuesto y confirmado por quien pagó (mismo importe); capturado del comprobante; o el mismo de un gasto ya pagado.';

create table pago_partida (
  pago_id       uuid not null references pago_gasto (id),
  orden         integer not null check (orden between 1 and 50),
  -- Partida solicitada a la que corresponde (de la versión pagada). null: subcuenta que no estaba en lo solicitado.
  partida_orden integer,
  categoria     text not null references categoria_gasto (clave),
  importe       numeric(12, 2) not null check (importe > 0),
  periodo_desde date,
  periodo_hasta date,
  codigo        text not null,
  nombre        text not null,
  ruta          text not null,
  en            timestamptz not null default now(),
  primary key (pago_id, orden),
  unique (pago_id, partida_orden),
  check ((periodo_desde is null) = (periodo_hasta is null)),
  check (periodo_desde <= periodo_hasta)
);
comment on table pago_partida is 'Desglose real de cada pago (21 dic 2026). Suma exactamente lo pagado; no se modifica ni se borra.';

-- Cada línea: si corresponde a una partida solicitada, toma su subcuenta y su periodo; si no, es una subcuenta nueva,
-- que debe estar disponible, con periodo si lo requiere y con acceso de quien registra si es restringida. Guarda el
-- código, el nombre y la ruta con que se registró.
create function pago_partida_valida() returns trigger
language plpgsql as $$
declare
  p  pago_gasto;
  gp gasto_partida;
  s  categoria_gasto;
  cu catalogo_cuenta;
  g  catalogo_grupo;
  x  gasto;
begin
  if tg_op <> 'INSERT' then
    raise exception 'El desglose de un pago no se modifica ni se borra' using errcode = 'insufficient_privilege';
  end if;
  select * into p from pago_gasto where id = new.pago_id;
  select * into x from gasto where id = p.gasto_id;
  if new.partida_orden is not null then
    select * into gp from gasto_partida where gasto_id = p.gasto_id and version = p.version and orden = new.partida_orden;
    if gp is null then
      raise exception 'Esa partida no está en lo solicitado' using errcode = 'check_violation';
    end if;
    new.categoria := gp.categoria;
    new.periodo_desde := gp.periodo_desde;
    new.periodo_hasta := gp.periodo_hasta;
  end if;
  select * into s from categoria_gasto where clave = new.categoria;
  select * into cu from catalogo_cuenta where id = s.cuenta_id;
  select * into g from catalogo_grupo where id = cu.grupo_id;
  if new.partida_orden is not null then
    new.codigo := gp.codigo;
    new.nombre := gp.nombre;
    new.ruta := gp.ruta;
  else
    if exists (select 1 from gasto_partida where gasto_id = p.gasto_id and version = p.version and categoria = new.categoria) then
      raise exception 'Esa subcuenta ya está en lo solicitado: va en su partida' using errcode = 'check_violation';
    end if;
    if not subcuenta_seleccionable(new.categoria) then
      raise exception 'La subcuenta «%» no está disponible', s.nombre using errcode = 'check_violation';
    end if;
    if s.requiere_periodo and new.periodo_desde is null then
      raise exception 'La subcuenta «%» requiere el periodo que cubre (fecha inicial y final)', s.nombre using errcode = 'check_violation';
    end if;
    if cu.restringida and not (acceso_restringido_en(p.registrado_por, cu.id, x.sucursal_id) and acceso_restringido_en(p.registrado_por, cu.id, x.sucursal_paga_id)) then
      raise exception 'La subcuenta no está disponible: es restringida y no tienes acceso vigente a ella' using errcode = 'insufficient_privilege';
    end if;
    new.codigo := s.codigo;
    new.nombre := s.nombre;
    new.ruta := g.nombre || ' › ' || cu.nombre || ' › ' || s.nombre;
  end if;
  new.en := now();
  return new;
end $$;
create trigger pago_partida_valida before insert or update or delete on pago_partida for each row execute function pago_partida_valida();
create trigger pago_partida_sin_vaciar before truncate on pago_partida for each statement execute function impedir_modificacion();

-- Al confirmar la operación: cada pago tiene su desglose. Con una sola partida solicitada y sin desglose dado, todo va a
-- ella. Con varias, el desglose es obligatorio. Suma exactamente lo pagado; no cambia la restricción del gasto ni rompe
-- «Va en solicitud aparte».
create function desglose_del_pago() returns trigger
language plpgsql as $$
declare
  v      gasto_version;
  n      integer;
  suma   numeric;
  restr  boolean;
begin
  select * into v from gasto_version where gasto_id = new.gasto_id and version = new.version;
  -- La versión ya pagada tiene sus partidas (si se registró en esta misma operación, se crean aquí como lo haría su revisión).
  if not exists (select 1 from gasto_partida where gasto_id = new.gasto_id and version = new.version) then
    insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta)
    values (new.gasto_id, new.version, 1, v.categoria, v.importe, '', '', '');
  end if;
  if not exists (select 1 from pago_partida where pago_id = new.id) then
    select count(*) into n from gasto_partida where gasto_id = new.gasto_id and version = new.version;
    if n > 1 then
      raise exception 'Falta el desglose real del pago: con varias partidas se confirma o se captura del comprobante' using errcode = 'check_violation';
    end if;
    insert into pago_partida (pago_id, orden, partida_orden, categoria, importe, codigo, nombre, ruta)
    values (new.id, 1, 1, v.categoria, new.importe, '', '', '');
  elsif new.desglose = 'unica_partida' then
    raise exception 'Un desglose dado no es «una sola partida»' using errcode = 'check_violation';
  end if;
  select sum(importe) into suma from pago_partida where pago_id = new.id;
  if suma <> new.importe then
    raise exception 'El desglose real debe sumar exactamente lo pagado (% de %)', suma, new.importe using errcode = 'check_violation';
  end if;
  -- Restringido o no, según lo solicitado; lo pagado no lo cambia.
  select bool_or(cu.restringida) into restr from gasto_partida gp join categoria_gasto s on s.clave = gp.categoria
    join catalogo_cuenta cu on cu.id = s.cuenta_id where gp.gasto_id = new.gasto_id and gp.version = new.version;
  if exists (select 1 from pago_partida pp join categoria_gasto s on s.clave = pp.categoria join catalogo_cuenta cu on cu.id = s.cuenta_id
             where pp.pago_id = new.id and cu.restringida and not restr) then
    raise exception 'No se agrega una partida restringida a un gasto que no lo era: regístrala como gasto ya pagado restringido'
      using errcode = 'check_violation';
  end if;
  if exists (select 1 from pago_partida pp join categoria_gasto s on s.clave = pp.categoria join catalogo_cuenta cu on cu.id = s.cuenta_id
             where pp.pago_id = new.id and not cu.restringida and restr) then
    raise exception 'No se mezclan partidas de cuentas restringidas con otras: van en una solicitud aparte' using errcode = 'check_violation';
  end if;
  -- «Va en solicitud aparte»: entre lo solicitado y lo pagado, una cuenta marcada no se junta con otra.
  if exists (select 1 from (select categoria from gasto_partida where gasto_id = new.gasto_id and version = new.version
                            union select categoria from pago_partida where pago_id = new.id) c
             join categoria_gasto s on s.clave = c.categoria join catalogo_cuenta cu on cu.id = s.cuenta_id where cu.solicitud_aparte)
     and (select count(distinct s.cuenta_id) from (select categoria from gasto_partida where gasto_id = new.gasto_id and version = new.version
                                                   union select categoria from pago_partida where pago_id = new.id) c
          join categoria_gasto s on s.clave = c.categoria) > 1 then
    raise exception 'Esa cuenta va en una solicitud aparte: sus partidas no se mezclan con las de otra cuenta' using errcode = 'check_violation';
  end if;
  return null;
end $$;
create constraint trigger desglose_del_pago after insert on pago_gasto
  deferrable initially deferred for each row execute function desglose_del_pago();

-- Desglose de los pagos ya registrados: una línea por su importe, con la clasificación de su partida.
alter table pago_partida disable trigger pago_partida_valida;
insert into pago_partida (pago_id, orden, partida_orden, categoria, importe, periodo_desde, periodo_hasta, codigo, nombre, ruta, en)
select p.id, 1, 1, gp.categoria, p.importe, gp.periodo_desde, gp.periodo_hasta, gp.codigo, gp.nombre, gp.ruta, p.en
from pago_gasto p join gasto_partida gp on gp.gasto_id = p.gasto_id and gp.version = p.version and gp.orden = 1;
alter table pago_partida enable trigger pago_partida_valida;

-- Visibilidad y restricción: también las cuentas de lo pagado.
create or replace function gasto_restringido(p_gasto uuid) returns boolean
language sql stable as $$
  select exists (select 1 from catalogo_cuenta where restringida)
     and exists (select 1 from (select v.categoria from gasto_version v where v.gasto_id = p_gasto
                                union select p.categoria from gasto_partida p where p.gasto_id = p_gasto
                                union select pp.categoria from pago_partida pp join pago_gasto pg on pg.id = pp.pago_id where pg.gasto_id = p_gasto) x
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
                 union select pg.gasto_id, pp.categoria from pago_partida pp join pago_gasto pg on pg.id = pp.pago_id where pg.gasto_id = p_gasto) x
             on x.gasto_id = g.id
           join categoria_gasto c on c.clave = x.categoria
           join catalogo_cuenta cu on cu.id = c.cuenta_id
           where g.id = p_gasto and cu.restringida
             and not (acceso_restringido_en(p_usuario, cu.id, g.sucursal_id) and acceso_restringido_en(p_usuario, cu.id, g.sucursal_paga_id)))
$$;

-- «Cambio en lo comprado» de un pago: alguna línea de una subcuenta que no estaba en lo solicitado.
create function cambio_en_lo_comprado(p_pago uuid) returns boolean
language sql stable as $$
  select exists (select 1 from pago_partida where pago_id = p_pago and partida_orden is null)
$$;

create table revision_cambio_compra (
  pago_id  uuid primary key references pago_gasto (id),
  gasto_id uuid not null references gasto (id),
  motivo   text not null check (length(btrim(motivo)) between 5 and 300),
  por      uuid not null references usuario (id),
  en       timestamptz not null default now()
);
comment on table revision_cambio_compra is
  'Revisión posterior de un «Cambio en lo comprado» ya pagado (21 dic 2026). No es autorización previa, no suma de nuevo ni mueve dinero.';

-- Quién puede revisarlo: acceso completo al egreso y facultad suficiente para la compra completa en todas las sucursales
-- involucradas; nunca quien pagó, registró el pago o recibió el anticipo, salvo Dirección (en ambas sucursales) con lo propio.
create function impedimento_revision_cambio(p_usuario uuid, p_pago uuid) returns text
language plpgsql stable as $$
declare
  p pago_gasto;
  g gasto;
  f record;
  x uuid;
  total numeric;
begin
  select * into p from pago_gasto where id = p_pago;
  if p is null then
    return 'no_encontrado';
  end if;
  select * into g from gasto where id = p.gasto_id;
  if not cambio_en_lo_comprado(p_pago) then
    return 'sin_cambio';
  end if;
  if exists (select 1 from revision_cambio_compra where pago_id = p_pago) then
    return 'ya_revisado';
  end if;
  if not egreso_visible(p_usuario, g.id) then
    return 'no_encontrado';
  end if;
  if p_usuario in (p.pagado_por, p.registrado_por)
     or exists (select 1 from anticipo_gasto a where a.gasto_id = g.id and a.recibe = p_usuario) then
    if not (exists (select 1 from perfiles_en_sucursal(p_usuario, g.sucursal_id) r where r = 'direccion')
            and exists (select 1 from perfiles_en_sucursal(p_usuario, g.sucursal_paga_id) r where r = 'direccion')) then
      return 'propio';
    end if;
  end if;
  total := total_compra_gasto(g.id);
  foreach x in array array[g.sucursal_id, g.sucursal_paga_id] loop
    select * into f from facultad_gasto(p_usuario, x);
    if f.facultad_id is null then
      return 'sin_facultad';
    end if;
    if not f.sin_limite and total > f.limite_monto then
      return 'limite';
    end if;
  end loop;
  return null;
end $$;

create function revision_cambio_valida() returns trigger
language plpgsql as $$
declare
  impedimento text;
begin
  if tg_op <> 'INSERT' then
    raise exception 'Una revisión no se modifica ni se borra' using errcode = 'insufficient_privilege';
  end if;
  impedimento := impedimento_revision_cambio(new.por, new.pago_id);
  if impedimento is not null then
    raise exception 'No puede revisar este cambio en lo comprado (%)', impedimento using errcode = 'insufficient_privilege';
  end if;
  new.gasto_id := (select gasto_id from pago_gasto where id = new.pago_id);
  new.en := now();
  return new;
end $$;
create trigger a0_revision_cambio_valida before insert or update or delete on revision_cambio_compra
  for each row execute function revision_cambio_valida();
create trigger revision_cambio_sin_vaciar before truncate on revision_cambio_compra for each statement execute function impedir_modificacion();

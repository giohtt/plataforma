-- 0077 · Catálogo de egresos, PR 6 (acordado el 21 dic 2026, 10:31; solo datos ficticios):
--   1. Excedente con varias partidas: quien registra captura el desglose real de la compra completa y señala qué parte
--      de cada línea es excedente; la parte del excedente suma exactamente la diferencia (sin reparto proporcional). El
--      desglose completo se conserva para consultar la compra; cada importe se suma una sola vez entre el gasto original
--      y el excedente (no se copian las partidas completas en ambos).
--   2. Varias partidas desde «Mis obligaciones»: quien recibió el anticipo, sin acceso, declara lo que compró (descripción,
--      importe y la parte que puso de su bolsillo). Alguien con acceso completo asigna las subcuentas sin modificar lo
--      declarado; las discrepancias quedan para aclaración, con historial. Mientras falte clasificar, lo pagado sí entra
--      en el total como «Desglose por clasificar»; al clasificar no se duplica. Clasificar no autoriza el excedente ni
--      su reembolso.
--   3. Una partida que supera lo solicitado sin superar el total: se registra el desglose real y se muestra la
--      variación; no es por sí sola «Cambio en lo comprado» (se calcula al consultar; aquí no cambia nada).
-- Varias partidas siguen bloqueadas (una_partida_por_ahora).

alter table pago_gasto drop constraint pago_gasto_desglose_check;
alter table pago_gasto add constraint pago_gasto_desglose_check
  check (desglose in ('unica_partida', 'propuesto_confirmado', 'capturado', 'igual_al_registrado', 'por_clasificar', 'clasificado'));
comment on column pago_gasto.desglose is
  'Cómo se obtuvo el desglose real: una sola partida; propuesto y confirmado; capturado; igual al registrado; por clasificar (declarado sin acceso; sus líneas llegan al clasificar); o clasificado.';

-- Desglose de la compra completa al comprobar un anticipo con varias partidas: con acceso, con su subcuenta; sin acceso
-- («Mis obligaciones»), con la descripción de lo que compró y sin subcuenta (por clasificar). `excedente`: la parte de la
-- línea que pagó con dinero personal (va al excedente; el resto, al gasto original).
create table linea_comprobada (
  anticipo_id   uuid not null references anticipo_gasto (id),
  orden         integer not null check (orden between 1 and 50),
  descripcion   text check (descripcion is null or length(btrim(descripcion)) between 2 and 120),
  importe       numeric(12, 2) not null check (importe > 0),
  excedente     numeric(12, 2) not null default 0 check (excedente >= 0 and excedente <= importe),
  partida_orden integer,
  categoria     text references categoria_gasto (clave),
  periodo_desde date,
  periodo_hasta date,
  codigo        text,
  nombre        text,
  ruta          text,
  en            timestamptz not null default now(),
  primary key (anticipo_id, orden),
  check (descripcion is not null or categoria is not null),
  check (partida_orden is null or categoria is not null),
  check ((periodo_desde is null) = (periodo_hasta is null)),
  check (periodo_desde <= periodo_hasta)
);
comment on table linea_comprobada is 'Desglose de la compra completa al comprobar un anticipo (21 dic 2026). No se modifica ni se borra.';

-- Subcuenta asignada después a una línea declarada sin acceso. No modifica lo declarado.
create table clasificacion_linea (
  anticipo_id   uuid not null,
  orden         integer not null,
  categoria     text not null references categoria_gasto (clave),
  periodo_desde date,
  periodo_hasta date,
  codigo        text not null,
  nombre        text not null,
  ruta          text not null,
  por           uuid not null references usuario (id),
  en            timestamptz not null default now(),
  primary key (anticipo_id, orden),
  foreign key (anticipo_id, orden) references linea_comprobada (anticipo_id, orden),
  check ((periodo_desde is null) = (periodo_hasta is null)),
  check (periodo_desde <= periodo_hasta)
);
comment on table clasificacion_linea is 'Clasificación de lo declarado sin acceso (21 dic 2026). No se modifica ni se borra.';

-- Discrepancias entre lo declarado y lo que se clasifica (acordado el 21 dic 2026, 11:24):
--   - Notas internas: solo para quien tiene acceso; pueden mencionar subcuentas. Quien declaró no las ve.
--   - Preguntas: concretas, sobre su propia declaración (puede señalar una línea); las ve quien declaró y las responde.
--     La respuesta queda registrada y no reemplaza lo declarado.
create table nota_interna_desglose (
  id          uuid primary key default gen_random_uuid(),
  anticipo_id uuid not null references anticipo_gasto (id),
  nota        text not null check (length(btrim(nota)) between 5 and 300),
  por         uuid not null references usuario (id),
  en          timestamptz not null default now()
);
create table pregunta_desglose (
  id          uuid primary key default gen_random_uuid(),
  anticipo_id uuid not null references anticipo_gasto (id),
  orden       integer,
  pregunta    text not null check (length(btrim(pregunta)) between 5 and 300),
  por         uuid not null references usuario (id),
  en          timestamptz not null default now(),
  foreign key (anticipo_id, orden) references linea_comprobada (anticipo_id, orden)
);
create table respuesta_desglose (
  pregunta_id uuid primary key references pregunta_desglose (id),
  respuesta   text not null check (length(btrim(respuesta)) between 2 and 300),
  por         uuid not null references usuario (id),
  en          timestamptz not null default now()
);
-- Quien pagó (o comprobó el anticipo) declara que se compró algo distinto o adicional, aunque el total no aumente.
alter table pago_gasto add column cambio_declarado boolean not null default false;

-- Desglose completo capturado al pedir un excedente antes de pagar (solo para consultar la compra).
create table linea_excedente_previo (
  excedente_gasto_id uuid not null references gasto (id),
  orden         integer not null check (orden between 1 and 50),
  partida_orden integer,
  categoria     text not null references categoria_gasto (clave),
  importe       numeric(12, 2) not null check (importe > 0),
  excedente     numeric(12, 2) not null default 0 check (excedente >= 0 and excedente <= importe),
  periodo_desde date,
  periodo_hasta date,
  codigo        text not null,
  nombre        text not null,
  ruta          text not null,
  en            timestamptz not null default now(),
  primary key (excedente_gasto_id, orden)
);

-- Quién clasifica: acceso completo al egreso y Dirección en las dos sucursales (la reclasificación ya es de Dirección).
create function puede_clasificar_desglose(p_usuario uuid, p_anticipo uuid) returns boolean
language sql stable as $$
  select exists (
    select 1 from anticipo_gasto a join gasto g on g.id = a.gasto_id
    where a.id = p_anticipo and egreso_visible(p_usuario, g.id)
      and exists (select 1 from perfiles_en_sucursal(p_usuario, g.sucursal_id) r where r = 'direccion')
      and exists (select 1 from perfiles_en_sucursal(p_usuario, g.sucursal_paga_id) r where r = 'direccion'))
$$;

-- Nombre, código y ruta de una subcuenta, y si requiere periodo.
create function datos_subcuenta(p_categoria text, out codigo text, out nombre text, out ruta text, out requiere_periodo boolean, out cuenta_id uuid, out restringida boolean)
language sql stable as $$
  select s.codigo, s.nombre, g.nombre || ' › ' || cu.nombre || ' › ' || s.nombre, s.requiere_periodo, cu.id, cu.restringida
  from categoria_gasto s join catalogo_cuenta cu on cu.id = s.cuenta_id join catalogo_grupo g on g.id = cu.grupo_id
  where s.clave = p_categoria
$$;

create function linea_comprobada_valida() returns trigger
language plpgsql as $$
declare
  a  anticipo_gasto;
  x  gasto;
  gp gasto_partida;
  d  record;
begin
  if tg_op <> 'INSERT' then
    raise exception 'El desglose de la compra no se modifica ni se borra' using errcode = 'insufficient_privilege';
  end if;
  select * into a from anticipo_gasto where id = new.anticipo_id;
  select * into x from gasto where id = a.gasto_id;
  if new.partida_orden is not null then
    select * into gp from gasto_partida where gasto_id = a.gasto_id and version = a.version and orden = new.partida_orden;
    if gp is null then
      raise exception 'Esa partida no está en lo solicitado' using errcode = 'check_violation';
    end if;
    new.categoria := gp.categoria;
    new.periodo_desde := gp.periodo_desde;
    new.periodo_hasta := gp.periodo_hasta;
    new.codigo := gp.codigo;
    new.nombre := gp.nombre;
    new.ruta := gp.ruta;
  elsif new.categoria is not null then
    select * into d from datos_subcuenta(new.categoria);
    if not subcuenta_seleccionable(new.categoria) then
      raise exception 'La subcuenta «%» no está disponible', d.nombre using errcode = 'check_violation';
    end if;
    if d.requiere_periodo and new.periodo_desde is null then
      raise exception 'La subcuenta «%» requiere el periodo que cubre (fecha inicial y final)', d.nombre using errcode = 'check_violation';
    end if;
    if d.restringida and not (acceso_restringido_en(a.recibe, d.cuenta_id, x.sucursal_id) and acceso_restringido_en(a.recibe, d.cuenta_id, x.sucursal_paga_id)) then
      raise exception 'La subcuenta no está disponible: es restringida y no tienes acceso vigente a ella' using errcode = 'insufficient_privilege';
    end if;
    new.codigo := d.codigo;
    new.nombre := d.nombre;
    new.ruta := d.ruta;
  else
    new.codigo := null;
    new.nombre := null;
    new.ruta := null;
    new.periodo_desde := null;
    new.periodo_hasta := null;
  end if;
  new.en := now();
  return new;
end $$;
create trigger linea_comprobada_valida before insert or update or delete on linea_comprobada for each row execute function linea_comprobada_valida();
create trigger linea_comprobada_sin_vaciar before truncate on linea_comprobada for each statement execute function impedir_modificacion();

create function clasificacion_linea_valida() returns trigger
language plpgsql as $$
declare
  l linea_comprobada;
  a anticipo_gasto;
  x gasto;
  d record;
begin
  if tg_op <> 'INSERT' then
    raise exception 'Una clasificación no se modifica ni se borra (la reclasificación es de Dirección)' using errcode = 'insufficient_privilege';
  end if;
  select * into l from linea_comprobada where anticipo_id = new.anticipo_id and orden = new.orden;
  if l.categoria is not null then
    raise exception 'Esa línea ya tiene su subcuenta' using errcode = 'check_violation';
  end if;
  if not puede_clasificar_desglose(new.por, new.anticipo_id) then
    raise exception 'Clasificar el desglose requiere acceso completo y Dirección en las dos sucursales' using errcode = 'insufficient_privilege';
  end if;
  select * into a from anticipo_gasto where id = new.anticipo_id;
  select * into x from gasto where id = a.gasto_id;
  select * into d from datos_subcuenta(new.categoria);
  if not subcuenta_seleccionable(new.categoria) then
    raise exception 'La subcuenta «%» no está disponible', d.nombre using errcode = 'check_violation';
  end if;
  if d.requiere_periodo and new.periodo_desde is null then
    raise exception 'La subcuenta «%» requiere el periodo que cubre (fecha inicial y final)', d.nombre using errcode = 'check_violation';
  end if;
  if d.restringida and not (acceso_restringido_en(new.por, d.cuenta_id, x.sucursal_id) and acceso_restringido_en(new.por, d.cuenta_id, x.sucursal_paga_id)) then
    raise exception 'La subcuenta no está disponible: es restringida y no tienes acceso vigente a ella' using errcode = 'insufficient_privilege';
  end if;
  new.codigo := d.codigo;
  new.nombre := d.nombre;
  new.ruta := d.ruta;
  new.en := now();
  return new;
end $$;
create trigger clasificacion_linea_valida before insert or update or delete on clasificacion_linea for each row execute function clasificacion_linea_valida();
create trigger clasificacion_linea_sin_vaciar before truncate on clasificacion_linea for each statement execute function impedir_modificacion();

create function nota_o_pregunta_valida() returns trigger
language plpgsql as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'Una aclaración no se modifica ni se borra' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from linea_comprobada l where l.anticipo_id = new.anticipo_id and l.descripcion is not null) then
    raise exception 'Solo se aclara lo declarado sin acceso' using errcode = 'check_violation';
  end if;
  if not puede_clasificar_desglose(new.por, new.anticipo_id) then
    raise exception 'Clasificar el desglose requiere acceso completo y Dirección en las dos sucursales' using errcode = 'insufficient_privilege';
  end if;
  new.en := now();
  return new;
end $$;
create trigger nota_interna_desglose_valida before insert or update or delete on nota_interna_desglose for each row execute function nota_o_pregunta_valida();
create trigger nota_interna_desglose_sin_vaciar before truncate on nota_interna_desglose for each statement execute function impedir_modificacion();
create trigger pregunta_desglose_valida before insert or update or delete on pregunta_desglose for each row execute function nota_o_pregunta_valida();
create trigger pregunta_desglose_sin_vaciar before truncate on pregunta_desglose for each statement execute function impedir_modificacion();

-- Solo quien recibió el anticipo responde; una vez; no reemplaza lo declarado.
create function respuesta_desglose_valida() returns trigger
language plpgsql as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'Una respuesta no se modifica ni se borra' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from pregunta_desglose q join anticipo_gasto a on a.id = q.anticipo_id where q.id = new.pregunta_id and a.recibe = new.por) then
    raise exception 'Solo responde quien recibió el anticipo' using errcode = 'insufficient_privilege';
  end if;
  new.en := now();
  return new;
end $$;
create trigger respuesta_desglose_valida before insert or update or delete on respuesta_desglose for each row execute function respuesta_desglose_valida();
create trigger respuesta_desglose_sin_vaciar before truncate on respuesta_desglose for each statement execute function impedir_modificacion();

create function linea_excedente_previo_valida() returns trigger
language plpgsql as $$
declare
  d record;
begin
  if tg_op <> 'INSERT' then
    raise exception 'El desglose de la compra no se modifica ni se borra' using errcode = 'insufficient_privilege';
  end if;
  select * into d from datos_subcuenta(new.categoria);
  new.codigo := d.codigo;
  new.nombre := d.nombre;
  new.ruta := d.ruta;
  new.en := now();
  return new;
end $$;
create trigger linea_excedente_previo_valida before insert or update or delete on linea_excedente_previo for each row execute function linea_excedente_previo_valida();
create trigger linea_excedente_previo_sin_vaciar before truncate on linea_excedente_previo for each statement execute function impedir_modificacion();

-- Revisión común del desglose de un pago: suma exacta, restricción y «Va en solicitud aparte».
create function revisar_desglose_pago(p_pago uuid) returns void
language plpgsql as $$
declare
  p     pago_gasto;
  suma  numeric;
  restr boolean;
begin
  select * into p from pago_gasto where id = p_pago;
  select sum(importe) into suma from pago_partida where pago_id = p.id;
  if suma <> p.importe then
    raise exception 'El desglose real debe sumar exactamente lo pagado (% de %)', suma, p.importe using errcode = 'check_violation';
  end if;
  select bool_or(cu.restringida) into restr from gasto_partida gp join categoria_gasto s on s.clave = gp.categoria
    join catalogo_cuenta cu on cu.id = s.cuenta_id where gp.gasto_id = p.gasto_id and gp.version = p.version;
  if exists (select 1 from pago_partida pp join categoria_gasto s on s.clave = pp.categoria join catalogo_cuenta cu on cu.id = s.cuenta_id
             where pp.pago_id = p.id and cu.restringida and not restr) then
    raise exception 'No se agrega una partida restringida a un gasto que no lo era: regístrala como gasto ya pagado restringido'
      using errcode = 'check_violation';
  end if;
  if exists (select 1 from pago_partida pp join categoria_gasto s on s.clave = pp.categoria join catalogo_cuenta cu on cu.id = s.cuenta_id
             where pp.pago_id = p.id and not cu.restringida and restr) then
    raise exception 'No se mezclan partidas de cuentas restringidas con otras: van en una solicitud aparte' using errcode = 'check_violation';
  end if;
  if exists (select 1 from (select categoria from gasto_partida where gasto_id = p.gasto_id and version = p.version
                            union select categoria from pago_partida where pago_id = p.id) c
             join categoria_gasto s on s.clave = c.categoria join catalogo_cuenta cu on cu.id = s.cuenta_id where cu.solicitud_aparte)
     and (select count(distinct s.cuenta_id) from (select categoria from gasto_partida where gasto_id = p.gasto_id and version = p.version
                                                   union select categoria from pago_partida where pago_id = p.id) c
          join categoria_gasto s on s.clave = c.categoria) > 1 then
    raise exception 'Esa cuenta va en una solicitud aparte: sus partidas no se mezclan con las de otra cuenta' using errcode = 'check_violation';
  end if;
end $$;

-- Al registrar el pago: «por clasificar» va sin líneas (llegan al clasificar); los demás, como en 0076.
create or replace function desglose_del_pago() returns trigger
language plpgsql as $$
declare
  v gasto_version;
  n integer;
begin
  select * into v from gasto_version where gasto_id = new.gasto_id and version = new.version;
  if not exists (select 1 from gasto_partida where gasto_id = new.gasto_id and version = new.version) then
    insert into gasto_partida (gasto_id, version, orden, categoria, importe, codigo, nombre, ruta)
    values (new.gasto_id, new.version, 1, v.categoria, v.importe, '', '', '');
  end if;
  if new.desglose = 'por_clasificar' then
    -- Las líneas llegan con la clasificación (otra operación), que repite esta revisión.
    if exists (select 1 from pago_partida where pago_id = new.id) then
      raise exception 'Un pago por clasificar se registra sin líneas' using errcode = 'check_violation';
    end if;
    return null;
  elsif not exists (select 1 from pago_partida where pago_id = new.id) then
    select count(*) into n from gasto_partida where gasto_id = new.gasto_id and version = new.version;
    if n > 1 then
      raise exception 'Falta el desglose real del pago: con varias partidas se confirma o se captura del comprobante' using errcode = 'check_violation';
    end if;
    insert into pago_partida (pago_id, orden, partida_orden, categoria, importe, codigo, nombre, ruta)
    values (new.id, 1, 1, v.categoria, new.importe, '', '', '');
  elsif new.desglose = 'unica_partida' then
    raise exception 'Un desglose dado no es «una sola partida»' using errcode = 'check_violation';
  end if;
  perform revisar_desglose_pago(new.id);
  return null;
end $$;

-- Líneas de un pago: en la misma operación que el pago; o, si estaba por clasificar, al completar la clasificación.
create function lineas_del_pago_al_confirmar() returns trigger
language plpgsql as $$
declare
  p pago_gasto;
begin
  select * into p from pago_gasto where id = new.pago_id;
  if p.en = now() then
    return null; -- Mismo registro del pago: lo revisa desglose_del_pago.
  end if;
  if p.desglose <> 'por_clasificar' then
    raise exception 'El desglose de un pago no se modifica después de registrarlo' using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from anticipo_comprobado k join linea_comprobada l on l.anticipo_id = k.anticipo_id
             left join clasificacion_linea c on c.anticipo_id = l.anticipo_id and c.orden = l.orden
             where (k.pago_id = p.id or k.excedente_gasto_id = p.gasto_id) and l.categoria is null and c.categoria is null) then
    raise exception 'Falta clasificar alguna línea del desglose' using errcode = 'check_violation';
  end if;
  perform revisar_desglose_pago(p.id);
  return null;
end $$;
create constraint trigger lineas_del_pago_al_confirmar after insert on pago_partida
  deferrable initially deferred for each row execute function lineas_del_pago_al_confirmar();

-- Las líneas de un pago por clasificar o clasificado no se comparan con lo solicitado (son lo declarado, clasificado).
create or replace function pago_partida_valida() returns trigger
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
    if p.desglose not in ('por_clasificar', 'clasificado') then
      new.periodo_desde := gp.periodo_desde;
      new.periodo_hasta := gp.periodo_hasta;
    end if;
  end if;
  select * into s from categoria_gasto where clave = new.categoria;
  select * into cu from catalogo_cuenta where id = s.cuenta_id;
  select * into g from catalogo_grupo where id = cu.grupo_id;
  if new.partida_orden is not null and p.desglose not in ('por_clasificar', 'clasificado') then
    new.codigo := gp.codigo;
    new.nombre := gp.nombre;
    new.ruta := gp.ruta;
  else
    if new.partida_orden is null and p.desglose not in ('por_clasificar', 'clasificado')
       and exists (select 1 from gasto_partida where gasto_id = p.gasto_id and version = p.version and categoria = new.categoria) then
      raise exception 'Esa subcuenta ya está en lo solicitado: va en su partida' using errcode = 'check_violation';
    end if;
    if new.partida_orden is null and not subcuenta_seleccionable(new.categoria) then
      raise exception 'La subcuenta «%» no está disponible', s.nombre using errcode = 'check_violation';
    end if;
    if s.requiere_periodo and new.periodo_desde is null then
      raise exception 'La subcuenta «%» requiere el periodo que cubre (fecha inicial y final)', s.nombre using errcode = 'check_violation';
    end if;
    if new.partida_orden is null and p.desglose not in ('por_clasificar', 'clasificado') and cu.restringida
       and not (acceso_restringido_en(p.registrado_por, cu.id, x.sucursal_id) and acceso_restringido_en(p.registrado_por, cu.id, x.sucursal_paga_id)) then
      raise exception 'La subcuenta no está disponible: es restringida y no tienes acceso vigente a ella' using errcode = 'insufficient_privilege';
    end if;
    new.codigo := s.codigo;
    new.nombre := s.nombre;
    new.ruta := g.nombre || ' › ' || cu.nombre || ' › ' || s.nombre;
  end if;
  new.en := now();
  return new;
end $$;

-- «Cambio en lo comprado» al corte: una línea de una subcuenta que no estaba en lo solicitado, en lo pagado del gasto o
-- en el desglose de la compra comprobada (clasificado al corte). El excedente de un anticipo no se marca aparte: va con
-- su compra.
create function cambio_al(p_pago uuid, p_corte timestamptz) returns boolean
language sql stable as $$
  select exists (select 1 from pago_gasto where id = p_pago and cambio_declarado)
      or (exists (select 1 from pago_partida where pago_id = p_pago and partida_orden is null and en <= p_corte)
          and not exists (select 1 from pago_gasto pg join anticipo_comprobado k on k.excedente_gasto_id = pg.gasto_id where pg.id = p_pago))
      or exists (select 1 from anticipo_comprobado k join pago_gasto pg on pg.id = k.pago_id
                 join linea_comprobada l on l.anticipo_id = k.anticipo_id
                 left join clasificacion_linea c on c.anticipo_id = l.anticipo_id and c.orden = l.orden and c.en <= p_corte
                 where k.pago_id = p_pago and coalesce(l.categoria, c.categoria) is not null
                   and coalesce(l.categoria, c.categoria) not in (select gp.categoria from gasto_partida gp where gp.gasto_id = pg.gasto_id and gp.version = pg.version))
$$;
create or replace function cambio_en_lo_comprado(p_pago uuid) returns boolean
language sql stable as $$ select cambio_al(p_pago, 'infinity') $$;

-- Visibilidad y restricción: también lo declarado y clasificado de la compra.
create or replace function gasto_restringido(p_gasto uuid) returns boolean
language sql stable as $$
  select exists (select 1 from catalogo_cuenta where restringida)
     and exists (select 1 from (select v.categoria from gasto_version v where v.gasto_id = p_gasto
                                union select p.categoria from gasto_partida p where p.gasto_id = p_gasto
                                union select pp.categoria from pago_partida pp join pago_gasto pg on pg.id = pp.pago_id where pg.gasto_id = p_gasto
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
                 union select a.gasto_id, coalesce(l.categoria, c.categoria) from anticipo_gasto a join linea_comprobada l on l.anticipo_id = a.id
                       left join clasificacion_linea c on c.anticipo_id = l.anticipo_id and c.orden = l.orden where a.gasto_id = p_gasto) x
             on x.gasto_id = g.id
           join categoria_gasto c on c.clave = x.categoria
           join catalogo_cuenta cu on cu.id = c.cuenta_id
           where g.id = p_gasto and cu.restringida
             and not (acceso_restringido_en(p_usuario, cu.id, g.sucursal_id) and acceso_restringido_en(p_usuario, cu.id, g.sucursal_paga_id)))
$$;

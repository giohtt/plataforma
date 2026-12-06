-- 0065 · Bloque 6 (decidido el 5 dic 2026, 17:49–18:13; solo datos ficticios): plazos de los anticipos.
--   - Por sucursal (la que paga), en horas, solo Dirección vigente en esa sucursal; sin cantidades por omisión. Cada
--     cambio con motivo e historial (nada se edita ni se borra) y solo aplica a las entregas posteriores.
--   - Sin plazos configurados en la sucursal no se entregan anticipos nuevos.
--   - Al entregar queda la fecha y hora para comprobar; al comprobar, la de devolver el cambio (si lo hay).
--   - Dirección puede ampliar el plazo de un anticipo, con motivo e historial; si deja de estar vencido, se conservan
--     el vencimiento y la ampliación.
--   - A quien tenga un anticipo vencido (por comprobar o cambio por devolver) no se le entrega otro.
--   - Los anticipos ya entregados conservan sus condiciones: quedan «Sin plazo» y no vencen solos.
--   - Nada se cobra ni se descuenta automáticamente.

create table plazo_anticipo_sucursal (
  id              uuid primary key default gen_random_uuid(),
  sucursal_id     uuid not null references sucursal (id),
  horas_comprobar integer not null check (horas_comprobar between 1 and 720),
  horas_cambio    integer not null check (horas_cambio between 1 and 720),
  motivo          text not null check (char_length(btrim(motivo)) between 5 and 300),
  por             uuid not null references usuario (id),
  en              timestamptz not null default now()
);
create index plazo_anticipo_de on plazo_anticipo_sucursal (sucursal_id, en desc);

create function plazo_anticipo_vigente(p_sucursal uuid)
returns table (id uuid, horas_comprobar integer, horas_cambio integer, por uuid, en timestamptz)
language sql stable as $$
  select p.id, p.horas_comprobar, p.horas_cambio, p.por, p.en from plazo_anticipo_sucursal p
  where p.sucursal_id = p_sucursal order by p.en desc, p.id desc limit 1
$$;

create function plazo_anticipo_valido() returns trigger
language plpgsql as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'plazo_anticipo_sucursal: no se edita ni se borra' using errcode = 'insufficient_privilege';
  end if;
  if not direccion_vigente_en(new.por, false, new.sucursal_id) then
    raise exception 'Solo Dirección (vigente en esa sucursal) configura los plazos de anticipos' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger plazo_anticipo_valido before insert or update or delete on plazo_anticipo_sucursal
  for each row execute function plazo_anticipo_valido();
create trigger plazo_anticipo_sin_vaciar before truncate on plazo_anticipo_sucursal
  for each statement execute function impedir_modificacion();

-- Condiciones de cada anticipo al entregarlo. Los anteriores a esta migración quedan sin plazo (null).
alter table anticipo_gasto add column plazo_id uuid references plazo_anticipo_sucursal (id);
alter table anticipo_gasto add column comprobar_antes timestamptz;
alter table anticipo_gasto add column horas_cambio integer;
alter table anticipo_gasto add constraint anticipo_plazo_completo
  check ((plazo_id is null) = (comprobar_antes is null) and (plazo_id is null) = (horas_cambio is null));

-- Ampliaciones de un anticipo: solo hacia adelante, sobre el plazo vigente, con motivo. Nada se edita ni se borra.
create table ampliacion_plazo_anticipo (
  id          uuid primary key default gen_random_uuid(),
  anticipo_id uuid not null references anticipo_gasto (id),
  plazo       text not null check (plazo in ('comprobar', 'cambio')),
  anterior    timestamptz not null,
  nuevo       timestamptz not null,
  motivo      text not null check (char_length(btrim(motivo)) between 5 and 300),
  por         uuid not null references usuario (id),
  en          timestamptz not null default now(),
  constraint ampliacion_hacia_adelante check (nuevo > anterior)
);
create index ampliacion_plazo_de on ampliacion_plazo_anticipo (anticipo_id, en);

-- Estado de los plazos de un anticipo a un momento (ahora, o el corte de un reporte): solo lo registrado hasta ese
-- momento. Sin plazo: todo null y nunca vence.
create function plazo_anticipo_al(p_anticipo uuid, p_momento timestamptz)
returns table (comprobar_antes timestamptz, devolver_antes timestamptz, por_comprobar boolean, por_devolver numeric,
               vencido_comprobar boolean, vencido_cambio boolean)
language sql stable as $$
  with a as (select * from anticipo_gasto where id = p_anticipo),
       k as (select * from anticipo_comprobado where anticipo_id = p_anticipo and en <= p_momento),
       c as (select
               coalesce((select x.nuevo from ampliacion_plazo_anticipo x where x.anticipo_id = p_anticipo and x.plazo = 'comprobar'
                         and x.en <= p_momento order by x.en desc limit 1), (select comprobar_antes from a)) as comprobar,
               coalesce((select x.nuevo from ampliacion_plazo_anticipo x where x.anticipo_id = p_anticipo and x.plazo = 'cambio'
                         and x.en <= p_momento order by x.en desc limit 1),
                        (select k.en + make_interval(hours => a.horas_cambio) from k, a where k.cambio > 0)) as devolver,
               (select k.cambio from k) - coalesce((select sum(x.importe) from anticipo_cambio x where x.anticipo_id = p_anticipo and x.en <= p_momento), 0) as falta)
  select c.comprobar, c.devolver, not exists (select 1 from k), greatest(coalesce(c.falta, 0), 0),
         not exists (select 1 from k) and c.comprobar is not null and p_momento > c.comprobar,
         coalesce(c.falta, 0) > 0 and c.devolver is not null and p_momento > c.devolver
  from c
$$;

-- Anticipos vencidos a cargo de una persona (para no entregarle otro).
create function anticipos_vencidos_de(p_usuario uuid) returns setof uuid
language sql stable as $$
  select a.id from anticipo_gasto a cross join lateral plazo_anticipo_al(a.id, now()) p
  where a.recibe = p_usuario and (p.vencido_comprobar or p.vencido_cambio)
$$;

-- Al entregar: con plazos configurados en la sucursal que paga, y sin anticipos vencidos de quien recibe.
create function anticipo_plazo_al_entregar() returns trigger
language plpgsql as $$
declare
  p record;
  v text;
begin
  select * into p from plazo_anticipo_vigente((select sucursal_paga_id from gasto where id = new.gasto_id));
  if p.id is null then
    raise exception 'Sin plazos de anticipos configurados en la sucursal no se entregan anticipos' using errcode = 'check_violation';
  end if;
  select g.clave into v from anticipos_vencidos_de(new.recibe) x(id) join anticipo_gasto a on a.id = x.id join gasto g on g.id = a.gasto_id
  order by g.clave limit 1;
  if v is not null then
    raise exception 'Quien recibe tiene un anticipo vencido (%): no se le entrega otro', v using errcode = 'check_violation';
  end if;
  new.plazo_id := p.id;
  new.comprobar_antes := now() + make_interval(hours => p.horas_comprobar);
  new.horas_cambio := p.horas_cambio;
  return new;
end;
$$;
create trigger anticipo_plazo_al_entregar before insert on anticipo_gasto
  for each row execute function anticipo_plazo_al_entregar();

create function ampliacion_plazo_valida() returns trigger
language plpgsql as $$
declare
  a record;
  p record;
begin
  if tg_op <> 'INSERT' then
    raise exception 'ampliacion_plazo_anticipo: no se edita ni se borra' using errcode = 'insufficient_privilege';
  end if;
  select an.*, g.sucursal_paga_id into a from anticipo_gasto an join gasto g on g.id = an.gasto_id where an.id = new.anticipo_id for update of an;
  if not direccion_vigente_en(new.por, false, a.sucursal_paga_id) then
    raise exception 'Solo Dirección (vigente en la sucursal que paga) amplía el plazo de un anticipo' using errcode = 'insufficient_privilege';
  end if;
  select * into p from plazo_anticipo_al(new.anticipo_id, now());
  if new.plazo = 'comprobar' and (p.comprobar_antes is null or not p.por_comprobar or new.anterior <> p.comprobar_antes) then
    raise exception 'Solo se amplía el plazo vigente para comprobar, mientras falte comprobar' using errcode = 'check_violation';
  end if;
  if new.plazo = 'cambio' and (p.devolver_antes is null or p.por_devolver <= 0 or new.anterior <> p.devolver_antes) then
    raise exception 'Solo se amplía el plazo vigente para devolver el cambio, mientras falte cambio' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger ampliacion_plazo_valida before insert or update or delete on ampliacion_plazo_anticipo
  for each row execute function ampliacion_plazo_valida();
create trigger ampliacion_plazo_sin_vaciar before truncate on ampliacion_plazo_anticipo
  for each statement execute function impedir_modificacion();

-- Vencimientos que ocurrieron (para el historial y los avisos): cada plazo que llegó a su hora sin cumplirse y sin
-- haberse ampliado antes. Se conservan aunque después se amplíe.
create function vencimientos_anticipo(p_anticipo uuid)
returns table (plazo text, en timestamptz)
language sql stable as $$
  with a as (select * from anticipo_gasto where id = p_anticipo),
       k as (select * from anticipo_comprobado where anticipo_id = p_anticipo),
       plazos as (
         select 'comprobar'::text as plazo, (select comprobar_antes from a) as hora
         union all select 'cambio', (select k.en + make_interval(hours => a.horas_cambio) from k, a where k.cambio > 0)
         union all select x.plazo, x.nuevo from ampliacion_plazo_anticipo x where x.anticipo_id = p_anticipo
       )
  select p.plazo, p.hora from plazos p
  where p.hora is not null and p.hora < now()
    -- No se amplió antes de vencer.
    and not exists (select 1 from ampliacion_plazo_anticipo x where x.anticipo_id = p_anticipo and x.plazo = p.plazo
                    and x.anterior = p.hora and x.en <= p.hora)
    -- A esa hora seguía pendiente.
    and case when p.plazo = 'comprobar' then not exists (select 1 from k where k.en <= p.hora)
             else (select k.cambio from k) > coalesce((select sum(x.importe) from anticipo_cambio x where x.anticipo_id = p_anticipo and x.en <= p.hora), 0) end
$$;

-- Avisos: «Actualizado» al vencer, para Dirección (de la sucursal que paga) y para quien autorizó, si aún no abrió el
-- gasto después del vencimiento. Quien recibió el dinero lo ve en su inicio.
create or replace function marca_gasto(p_usuario uuid, p_gasto uuid) returns text
language sql stable as $$
  select case
    when not marca_nuevo_aplica(p_usuario, p_gasto) then null
    when greatest(x.en, w.en) is null then null
    when v.visto_en is null then 'nuevo'
    when greatest(x.en, w.en) > v.visto_en then 'actualizado'
  end
  from (select 1) uno
  left join lateral (select en from ultimo_paso_ajeno(p_gasto, p_usuario)) x on true
  left join lateral (select max(z.en) as en from anticipo_gasto a cross join lateral vencimientos_anticipo(a.id) z
                     join gasto g on g.id = a.gasto_id
                     where a.gasto_id = p_gasto
                       and (exists (select 1 from perfiles_en_sucursal(p_usuario, g.sucursal_paga_id) r where r = 'direccion')
                            or exists (select 1 from decision_gasto d where d.gasto_id = a.gasto_id and d.version = a.version
                                       and d.decision = 'autorizado' and d.por = p_usuario))) w on true
  left join gasto_visto v on v.usuario_id = p_usuario and v.gasto_id = p_gasto
$$;

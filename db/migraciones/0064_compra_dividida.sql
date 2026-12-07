-- 0064 · Bloque 6 (decidido el 5 dic 2026, 15:25–16:41; solo datos ficticios): posible compra dividida.
--   - Se conservan la pregunta «¿Es parte de una compra ya solicitada?», la suma de las partes y el límite diario.
--   - Alerta (sin ligar nada sola): solicitudes del mismo día local, con el mismo proveedor (nombre completo normalizado;
--     nunca vacío ni genérico) que comparten la sucursal que paga o la beneficiada, y que no están ya en la misma compra.
--   - Mientras quede una pareja sin resolver, la solicitud no se puede autorizar (rechazar sigue sus reglas).
--   - Resuelve, con motivo, quien tenga facultad suficiente para el total y en todas las sucursales involucradas:
--     «Misma compra» (el límite por compra se aplica al total) o «Compras independientes» (queda la explicación).
--   - La decisión vale para las versiones revisadas: si cambia el importe o el proveedor de alguna, se reevalúa.
--   - Lo ya autorizado o pagado no se toca. El acumulado diario de quien autoriza no cambia: suma solo lo que autoriza.

-- Proveedor comparable: sin mayúsculas, acentos ni espacios de más. Vacío o genérico (nombre completo) → null.
create function proveedor_comparable(p text) returns text
language sql immutable as $$
  select case when n is null or n = '' or n = any (array['varios', 'proveedor', 'sin proveedor', 'n/a', 'publico en general',
                                                         'mostrador', 'tienda']) then null else n end
  from (select lower(btrim(regexp_replace(translate(p, 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'), '\s+', ' ', 'g'))) as n) x
$$;

-- Versión vigente de un gasto y si esa versión fue rechazada.
create function version_vigente_gasto(p_gasto uuid)
returns table (version integer, importe numeric, proveedor text, rechazada boolean)
language sql stable as $$
  select v.version, v.importe, proveedor_comparable(v.proveedor),
         exists (select 1 from decision_gasto d where d.gasto_id = v.gasto_id and d.version = v.version and d.decision = 'rechazado')
  from gasto_version v where v.gasto_id = p_gasto order by v.version desc limit 1
$$;

-- Decisiones sobre parejas de solicitudes. Inmutables. Una decisión vale para las dos versiones revisadas.
create table compra_dividida_decision (
  id            uuid primary key default gen_random_uuid(),
  lote          uuid not null,
  gasto_id      uuid not null references gasto (id),
  gasto_version integer not null,
  otro_id       uuid not null references gasto (id),
  otro_version  integer not null,
  decision      text not null check (decision in ('misma', 'independientes')),
  motivo        text not null check (char_length(btrim(motivo)) between 5 and 300),
  -- Total revisado al decidir (cada solicitud una vez, en su versión vigente, sin rechazadas).
  total         numeric(12, 2) not null check (total > 0),
  por           uuid not null references usuario (id),
  en            timestamptz not null default now(),
  foreign key (gasto_id, gasto_version) references gasto_version (gasto_id, version),
  foreign key (otro_id, otro_version) references gasto_version (gasto_id, version),
  constraint compra_dividida_pareja check (gasto_id <> otro_id)
);
create index compra_dividida_de on compra_dividida_decision (gasto_id);
create index compra_dividida_otro on compra_dividida_decision (otro_id);

-- Decisiones que siguen valiendo entre dos gastos (en cualquier orden): las dos versiones siguen vigentes.
create function decision_compra_vigente(p_a uuid, p_b uuid)
returns table (id uuid, decision text, motivo text, por uuid, en timestamptz)
language sql stable as $$
  select d.id, d.decision, d.motivo, d.por, d.en from compra_dividida_decision d
  where ((d.gasto_id = p_a and d.otro_id = p_b) or (d.gasto_id = p_b and d.otro_id = p_a))
    and d.gasto_version = (select version from version_vigente_gasto(d.gasto_id))
    and d.otro_version = (select version from version_vigente_gasto(d.otro_id))
  order by d.en desc limit 1
$$;

-- La compra: el gasto, sus partes declaradas (misma compra original) y lo resuelto «Misma compra», sin repetir ninguno.
create function gastos_de_la_compra(p_gasto uuid) returns setof uuid
language sql stable as $$
  with recursive c(id) as (
    select p_gasto
    union
    select x.id from c cross join lateral (
      select g2.id from gasto g1 join gasto g2 on coalesce(g2.compra_de, g2.id) = coalesce(g1.compra_de, g1.id) where g1.id = c.id
      union
      select case when d.gasto_id = c.id then d.otro_id else d.gasto_id end
      from compra_dividida_decision d
      where (d.gasto_id = c.id or d.otro_id = c.id) and d.decision = 'misma'
        and d.gasto_version = (select version from version_vigente_gasto(d.gasto_id))
        and d.otro_version = (select version from version_vigente_gasto(d.otro_id))
    ) x
  )
  select id from c
$$;

-- Total de la compra: cada solicitud una vez, en su versión vigente, sin las rechazadas.
create or replace function total_compra_gasto(p_gasto uuid) returns numeric
language sql stable as $$
  select coalesce(sum(v.importe), 0)
  from gastos_de_la_compra(p_gasto) c(id) cross join lateral version_vigente_gasto(c.id) v
  where not v.rechazada
$$;

-- Posibles partes de la misma compra que no están ya en ella (mismo día local, mismo proveedor comparable, alguna
-- sucursal en común), con la decisión vigente si la hay. Nada de esto liga solo.
create function posible_compra_dividida(p_gasto uuid)
returns table (otro_id uuid, detectada_en timestamptz, decision_id uuid, decision text)
language sql stable as $$
  with g as (
    select g.*, v.version, v.proveedor, v.rechazada, dia_en_sucursal(g.sucursal_id, g.solicitado_en) as dia,
           (select x.en from gasto_version x where x.gasto_id = g.id and x.version = v.version) as version_en
    from gasto g cross join lateral version_vigente_gasto(g.id) v where g.id = p_gasto
  ), compra as (
    -- Solo las partes declaradas (misma compra original); lo resuelto «Misma compra» sigue apareciendo como revisado.
    select h.id from gasto h, g where coalesce(h.compra_de, h.id) = coalesce(g.compra_de, g.id)
  )
  select h.id, greatest(g.version_en, (select x.en from gasto_version x where x.gasto_id = h.id and x.version = hv.version)),
         d.id, d.decision
  from g join gasto h on h.id <> g.id
  cross join lateral version_vigente_gasto(h.id) hv
  left join lateral decision_compra_vigente(g.id, h.id) d on true
  where g.proveedor is not null and not g.rechazada
    and hv.proveedor = g.proveedor and not hv.rechazada
    and dia_en_sucursal(h.sucursal_id, h.solicitado_en) = g.dia
    and (h.sucursal_id in (g.sucursal_id, g.sucursal_paga_id) or h.sucursal_paga_id in (g.sucursal_id, g.sucursal_paga_id))
    and h.id not in (select id from compra)
$$;

create function compra_dividida_pendiente(p_gasto uuid) returns boolean
language sql stable as $$
  select exists (select 1 from posible_compra_dividida(p_gasto) p where p.decision_id is null)
$$;

-- Total y sucursales que se revisan al resolver: la compra de la solicitud y la de cada posible parte sin resolver.
create function revision_compra_dividida(p_gasto uuid)
returns table (total numeric, sucursales uuid[])
language sql stable as $$
  with ids as (
    select gastos_de_la_compra(p_gasto) as id
    union
    select gastos_de_la_compra(p.otro_id) from posible_compra_dividida(p_gasto) p where p.decision_id is null
  )
  select coalesce(sum(v.importe) filter (where not v.rechazada), 0),
         array(select distinct s from ids i join gasto g on g.id = i.id, unnest(array[g.sucursal_id, g.sucursal_paga_id]) s)
  from ids i cross join lateral version_vigente_gasto(i.id) v
$$;

-- ¿Puede esta persona resolver la alerta? Facultad suficiente para el total en todas las sucursales involucradas.
create function puede_resolver_compra_dividida(p_usuario uuid, p_gasto uuid) returns boolean
language sql stable as $$
  select compra_dividida_pendiente(p_gasto) and not exists (
    select 1 from revision_compra_dividida(p_gasto) r, unnest(r.sucursales) s
    where not exists (select 1 from facultad_gasto(p_usuario, s) f where f.facultad_id is not null and (f.sin_limite or f.limite_monto >= r.total)))
$$;

create function compra_dividida_decision_valida() returns trigger
language plpgsql as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'compra_dividida_decision: no se edita ni se borra' using errcode = 'insufficient_privilege';
  end if;
  perform 1 from gasto where id = new.gasto_id for update;
  if new.gasto_version <> (select version from version_vigente_gasto(new.gasto_id))
     or new.otro_version <> (select version from version_vigente_gasto(new.otro_id)) then
    raise exception 'La decisión es sobre las versiones vigentes' using errcode = 'serialization_failure';
  end if;
  if not exists (select 1 from posible_compra_dividida(new.gasto_id) p where p.otro_id = new.otro_id and p.decision_id is null) then
    raise exception 'No hay una posible compra dividida sin resolver entre esas solicitudes' using errcode = 'check_violation';
  end if;
  if not puede_resolver_compra_dividida(new.por, new.gasto_id) then
    raise exception 'Resuelve quien tenga facultad suficiente para el total y en todas las sucursales involucradas' using errcode = 'check_violation';
  end if;
  if new.total <> (select total from revision_compra_dividida(new.gasto_id)) then
    raise exception 'El total revisado cambió' using errcode = 'serialization_failure';
  end if;
  return new;
end;
$$;
create trigger compra_dividida_decision_valida before insert or update or delete on compra_dividida_decision
  for each row execute function compra_dividida_decision_valida();
create trigger compra_dividida_decision_sin_vaciar before truncate on compra_dividida_decision
  for each statement execute function impedir_modificacion();

-- Autorizar exige que no quede ninguna posible compra dividida sin resolver (rechazar conserva sus reglas).
create or replace function decision_gasto_valida() returns trigger
language plpgsql as $$
declare
  v record;
  f record;
  v_imp text;
begin
  if tg_op <> 'INSERT' then
    raise exception 'decision_gasto: no se edita ni se borra' using errcode = 'insufficient_privilege';
  end if;
  perform 1 from gasto where id = new.gasto_id for update;
  perform 1 from usuario where id = new.por for update;
  select version, importe into v from gasto_version where gasto_id = new.gasto_id order by version desc limit 1;
  if new.version <> v.version or new.importe <> v.importe then
    raise exception 'La decisión es sobre la versión vigente de la solicitud' using errcode = 'serialization_failure';
  end if;
  v_imp := impedimento_decision_gasto(new.por, new.gasto_id);
  if v_imp is not null then
    raise exception 'No puede decidir este gasto: %', v_imp using errcode = 'check_violation';
  end if;
  if new.decision = 'autorizado' and compra_dividida_pendiente(new.gasto_id) then
    raise exception 'Primero se resuelve la posible compra dividida' using errcode = 'check_violation';
  end if;
  select * into f from facultad_gasto(new.por, (select sucursal_id from gasto where id = new.gasto_id));
  if new.facultad_id is distinct from f.facultad_id or new.sin_limite <> f.sin_limite
     or new.limite_monto is distinct from f.limite_monto or new.limite_diario is distinct from f.limite_diario then
    raise exception 'La decisión registra la facultad vigente con la que se tomó' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- Historial de un gasto: cada detección (una por pareja y versiones) y cada decisión posterior, distinguidas. Sirve
-- para la pantalla y para las descargas con detalle (que aplican su corte).
create function eventos_compra_dividida(p_gasto uuid)
returns table (en timestamptz, texto text, por uuid, orden integer)
language sql stable as $$
  with parejas as (
    -- Detecciones vigentes y las de cada decisión (con las versiones que se revisaron).
    select p.otro_id, p.detectada_en from posible_compra_dividida(p_gasto) p
    union
    select case when d.gasto_id = p_gasto then d.otro_id else d.gasto_id end,
           greatest((select x.en from gasto_version x where x.gasto_id = d.gasto_id and x.version = d.gasto_version),
                    (select x.en from gasto_version x where x.gasto_id = d.otro_id and x.version = d.otro_version))
    from compra_dividida_decision d where p_gasto in (d.gasto_id, d.otro_id)
  )
  select p.detectada_en, 'Posible compra dividida detectada con ' || h.clave || ' (mismo día y proveedor): solo es una alerta, no liga nada',
         null::uuid, 0
  from parejas p join gasto h on h.id = p.otro_id
  union all
  select d.en, case when d.decision = 'misma' then 'Decisión: misma compra con ' || h.clave || ' · total revisado $' || to_char(d.total, 'FM999,999,990.00')
                    else 'Decisión: compras independientes de ' || h.clave end || ' · «' || d.motivo || '»',
         d.por, 1
  from compra_dividida_decision d join gasto h on h.id = case when d.gasto_id = p_gasto then d.otro_id else d.gasto_id end
  where p_gasto in (d.gasto_id, d.otro_id)
$$;

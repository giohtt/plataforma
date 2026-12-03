-- Bloque 6: diferencias relacionadas con el pago de un turno cerrado (decidido el 1 dic 2026, 15:59; solo datos
-- ficticios).
--
-- - Desde un pago en efectivo registrado después del cierre de su turno (pago_gasto.turno_cerrado_id), la plataforma
--   SUGIERE los faltantes del mismo lugar de efectivo (bolsa o cajón de la sucursal que pagó) registrados desde el pago
--   hasta el siguiente cierre: diferencias de cambio de turno o de cierre (por clave TEN-D#) y faltantes al retirar.
-- - Coincidir en importe no demuestra una relación: no se liga nada automáticamente.
-- - Dirección decide «Relacionado» o «Sin relación», con motivo, desde su cuenta. Relacionar no cambia importes, no
--   cierra la diferencia ni toca su revisión o resolución; queda en el historial del gasto y de la diferencia.
-- - Ningún caso existente (como TEN-D4) se modifica.

-- Ventana de búsqueda del pago: desde el pago (el día declarado, no antes de que abriera su turno) hasta el siguiente
-- cierre de la sucursal (incluido; si aún no hay cierre, hasta ahora).
create function ventana_pago_turno_cerrado(p_pago uuid)
returns table (lugar_id uuid, desde timestamptz, hasta timestamptz)
language sql stable as $$
  with p as (
    select l.id as lugar_id, greatest(t.abierto_en, (p.pagado_el::timestamp at time zone s.zona_horaria)) as desde, s.id as sucursal_id
    from pago_gasto p join gasto g on g.id = p.gasto_id join turno t on t.id = p.turno_cerrado_id
    join sucursal s on s.id = g.sucursal_paga_id join lugar_efectivo l on l.sucursal_id = s.id and l.tipo = p.origen
    where p.id = p_pago and p.turno_cerrado_id is not null)
  select p.lugar_id, p.desde,
         coalesce((select min(e.creada_en) from entrega_turno e join turno t on t.id = e.turno_id
                   where t.sucursal_id = p.sucursal_id and e.tipo = 'cierre' and e.creada_en >= p.desde), now())
  from p
$$;

-- Faltantes sugeridos para un pago de turno cerrado (solo sugerencias; nada se liga solo).
create function faltantes_sugeridos(p_pago uuid)
returns table (clase text, caso_id uuid, clave text, importe numeric, registrado timestamptz)
language sql stable as $$
  with v as (select * from ventana_pago_turno_cerrado(p_pago))
  select 'turno', d.id, k.clave, d.importe, d.registrada_en
  from v join diferencia_efectivo d on d.lugar_id = v.lugar_id join entrega_turno e on e.id = d.entrega_id
  join clave_diferencia k on k.clase = 'turno' and k.caso_id = d.id
  where d.importe < 0 and e.creada_en >= v.desde and e.creada_en <= v.hasta
  union all
  select 'retiro_esperado', x.id, k.clave, x.importe, x.registrada_en
  from v join diferencia_retiro x on x.lugar_id = v.lugar_id
  join clave_diferencia k on k.clase = 'retiro_esperado' and k.caso_id = x.id
  where x.importe < 0 and x.registrada_en >= v.desde and x.registrada_en <= v.hasta
$$;

create table relacion_gasto_diferencia (
  id        uuid primary key default gen_random_uuid(),
  pago_id   uuid not null references pago_gasto (id),
  clase     text not null check (clase in ('turno', 'retiro_esperado')),
  caso_id   uuid not null,
  decision  text not null check (decision in ('relacionado', 'sin_relacion')),
  motivo    text not null check (char_length(btrim(motivo)) between 5 and 300),
  por       uuid not null references usuario (id),
  en        timestamptz not null default now(),
  -- Una decisión por pago y caso: no se cambia ni se borra.
  unique (pago_id, clase, caso_id)
);
create trigger relacion_gasto_diferencia_inmutable before update or delete on relacion_gasto_diferencia
  for each row execute function impedir_modificacion();
create trigger relacion_gasto_diferencia_sin_vaciar before truncate on relacion_gasto_diferencia
  for each statement execute function impedir_modificacion();

create function relacion_gasto_diferencia_valida() returns trigger
language plpgsql as $$
declare
  v_paga uuid;
begin
  select g.sucursal_paga_id into v_paga from pago_gasto p join gasto g on g.id = p.gasto_id where p.id = new.pago_id;
  if v_paga is null
     or not exists (select 1 from perfiles_en_sucursal(new.por, v_paga) r where r = 'direccion')
     or not tiene_permiso(new.por, 'gasto.consultar', v_paga) then
    raise exception 'Solo Dirección decide si una diferencia está relacionada con un pago, desde su cuenta' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from faltantes_sugeridos(new.pago_id) f where f.clase = new.clase and f.caso_id = new.caso_id) then
    raise exception 'Solo se decide sobre los faltantes sugeridos del mismo lugar, desde el pago hasta el siguiente cierre' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger relacion_gasto_diferencia_valida before insert on relacion_gasto_diferencia
  for each row execute function relacion_gasto_diferencia_valida();

-- La marca «Nuevo para ti» también cuenta estas decisiones (misma definición de 0061, más relaciones).
create or replace function ultimo_paso_ajeno(p_gasto uuid, p_usuario uuid)
returns table (en timestamptz, que text, por text)
language sql stable as $$
  select e.en, e.que, u.nombre from (
    select v.en, case when v.version = 1 then 'Solicitud' else 'Corrección' end as que, v.registrada_por as por
    from gasto_version v where v.gasto_id = p_gasto
    union all
    select d.en, case when d.decision = 'autorizado' then 'Autorizó' else 'Rechazó' end, d.por
    from decision_gasto d where d.gasto_id = p_gasto
    union all
    select y.en, 'Registró el gasto ya pagado', y.registrado_por from gasto_ya_pagado y where y.gasto_id = p_gasto
    union all
    select a.en, 'Entregó el anticipo', a.entregado_por from anticipo_gasto a where a.gasto_id = p_gasto
    union all
    select r.en, 'Confirmó que recibió el anticipo', a.recibe
    from anticipo_gasto a join anticipo_recibido r on r.anticipo_id = a.id where a.gasto_id = p_gasto
    union all
    select k.en, 'Comprobó el anticipo', a.recibe
    from anticipo_gasto a join anticipo_comprobado k on k.anticipo_id = a.id where a.gasto_id = p_gasto
    union all
    select x.en, 'Recibió cambio del anticipo', x.recibido_por
    from anticipo_gasto a join anticipo_cambio x on x.anticipo_id = a.id where a.gasto_id = p_gasto
    union all
    select p.en, 'Registró el pago', p.registrado_por from pago_gasto p where p.gasto_id = p_gasto
    union all
    select c.en, 'Registró un comprobante', c.registrado_por from comprobante_gasto c where c.gasto_id = p_gasto
    union all
    select s.en, 'Registró que no hay comprobante', s.registrado_por from sin_comprobante_gasto s where s.gasto_id = p_gasto
    union all
    select d.en, case when d.decision = 'autorizado' then 'Autorizó el reembolso' else 'Rechazó el reembolso' end, d.por
    from pago_gasto p join decision_reembolso d on d.pago_id = p.id where p.gasto_id = p_gasto
    union all
    select r.en, 'Presentó de nuevo el reembolso', r.por
    from pago_gasto p join reenvio_reembolso r on r.pago_id = p.id where p.gasto_id = p_gasto
    union all
    select r.en, 'Pagó el reembolso', r.pagado_por
    from pago_gasto p join reembolso_gasto r on r.pago_id = p.id where p.gasto_id = p_gasto
    union all
    select rr.en, 'Confirmó que recibió el reembolso', rr.por
    from pago_gasto p join reembolso_gasto r on r.pago_id = p.id join reembolso_recibido rr on rr.reembolso_id = r.id where p.gasto_id = p_gasto
    union all
    select rv.en, 'Revisó', rv.por from revision_gasto rv where rv.gasto_id = p_gasto
    union all
    select x.en, case when x.decision = 'relacionado' then 'Relacionó una diferencia' else 'Descartó una diferencia' end, x.por
    from pago_gasto p join relacion_gasto_diferencia x on x.pago_id = p.id where p.gasto_id = p_gasto
  ) e join usuario u on u.id = e.por
  where e.por <> p_usuario
  order by e.en desc
  limit 1
$$;

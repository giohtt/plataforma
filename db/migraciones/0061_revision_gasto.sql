-- Bloque 6: qué decide Dirección al revisar un gasto (decidido el 1 dic 2026, 15:59; solo datos ficticios).
--
-- - Revisa solo Dirección (perfil de Dirección en la sucursal a la que se carga el gasto) y desde su cuenta.
-- - Dos asuntos, cada uno con su propia revisión:
--     · «autorizacion»: un gasto pagado sin autorización previa (o no comprobada, o con autorización pendiente).
--       Resultados: «procede», «observacion_pendiente», «observacion_atendida». Una observación pendiente no se cierra
--       sola: Dirección la marca atendida después (o desde el principio, si ya lo está).
--     · «comprobante»: un gasto sin comprobante. Resultados: «aceptado_sin_comprobante» o «comprobante_pedido». Pedir el
--       comprobante mantiene el pendiente abierto; si llega, queda comprobado sin borrar nada.
-- - Revisar no cambia importes, dinero ni el total; no acepta por sí solo la falta de comprobante ni autoriza el
--   reembolso (cada cosa es aparte), y se conserva siempre la marca de que se pagó sin autorización previa.
-- - Todo queda en el historial: las revisiones no se editan ni se borran.

create table revision_gasto (
  id        uuid primary key default gen_random_uuid(),
  gasto_id  uuid not null references gasto (id),
  asunto    text not null check (asunto in ('autorizacion', 'comprobante')),
  resultado text not null check (
    (asunto = 'autorizacion' and resultado in ('procede', 'observacion_pendiente', 'observacion_atendida'))
    or (asunto = 'comprobante' and resultado in ('aceptado_sin_comprobante', 'comprobante_pedido'))),
  motivo    text check (motivo is null or char_length(btrim(motivo)) between 5 and 300),
  por       uuid not null references usuario (id),
  en        timestamptz not null default now(),
  -- Observaciones y aceptar sin comprobante llevan motivo.
  check (resultado in ('procede', 'comprobante_pedido') or motivo is not null)
);
create index revision_gasto_por_gasto on revision_gasto (gasto_id, asunto, en);
create trigger revision_gasto_inmutable before update or delete on revision_gasto
  for each row execute function impedir_modificacion();
create trigger revision_gasto_sin_vaciar before truncate on revision_gasto
  for each statement execute function impedir_modificacion();

-- Última revisión de un asunto al corte (null si no hay).
create function revision_al(p_gasto uuid, p_asunto text, p_corte timestamptz) returns text
language sql stable as $$
  select resultado from revision_gasto
  where gasto_id = p_gasto and asunto = p_asunto and en <= p_corte
  order by en desc, id desc limit 1
$$;

create function revision_gasto_valida() returns trigger
language plpgsql as $$
declare
  g gasto;
  previa text;
  anterior text;
begin
  select * into g from gasto where id = new.gasto_id for update;
  if not exists (select 1 from perfiles_en_sucursal(new.por, g.sucursal_id) r where r = 'direccion')
     or not tiene_permiso(new.por, 'gasto.consultar', g.sucursal_id) then
    raise exception 'Solo Dirección revisa gastos, desde su cuenta y en la sucursal a la que se carga el gasto' using errcode = 'check_violation';
  end if;
  anterior := revision_al(new.gasto_id, new.asunto, now());
  if new.asunto = 'autorizacion' then
    previa := autorizacion_previa_al(new.gasto_id, now());
    if previa is null or previa = 'comprobada' then
      raise exception 'Solo se revisa un gasto pagado sin autorización previa (o no comprobada, o pendiente)' using errcode = 'check_violation';
    end if;
    -- Cerrada (procede o atendida): no se vuelve a revisar. Una observación pendiente se cierra después.
    if anterior in ('procede', 'observacion_atendida') then
      raise exception 'Esta revisión ya quedó cerrada' using errcode = 'check_violation';
    end if;
    if anterior = 'observacion_pendiente' and new.resultado = 'observacion_pendiente' then
      raise exception 'La observación ya está pendiente' using errcode = 'check_violation';
    end if;
  else
    if comprobacion_al(new.gasto_id, now()) is distinct from 'sin_comprobante' then
      raise exception 'Solo se revisa la falta de comprobante de un gasto pagado sin comprobante' using errcode = 'check_violation';
    end if;
    if anterior = 'aceptado_sin_comprobante' then
      raise exception 'La falta de comprobante ya se aceptó' using errcode = 'check_violation';
    end if;
    if anterior = 'comprobante_pedido' and new.resultado = 'comprobante_pedido' then
      raise exception 'El comprobante ya se pidió' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
create trigger revision_gasto_valida before insert on revision_gasto
  for each row execute function revision_gasto_valida();

-- La marca «Nuevo para ti» también cuenta las revisiones de otra persona (misma definición de 0060, más revisiones).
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
  ) e join usuario u on u.id = e.por
  where e.por <> p_usuario
  order by e.en desc
  limit 1
$$;

-- Si Dirección pidió el comprobante, quien registró el pago (o quien solicitó el gasto) puede registrarlo aunque antes
-- se haya registrado «sin comprobante»: queda comprobado y se conservan el «sin comprobante» y la revisión. Mismas reglas
-- de 0049 en lo demás.
create or replace function comprobante_gasto_valido() returns trigger
language plpgsql as $$
declare
  p record;
begin
  if tg_op <> 'INSERT' then
    raise exception '%: no se edita ni se borra', tg_table_name using errcode = 'insufficient_privilege';
  end if;
  select pg.registrado_por, g.solicitado_por into p from pago_gasto pg join gasto g on g.id = pg.gasto_id where pg.gasto_id = new.gasto_id;
  if p is null then
    raise exception 'El comprobante se registra después del pago' using errcode = 'check_violation';
  end if;
  if new.registrado_por not in (p.registrado_por, p.solicitado_por) then
    raise exception 'Registra el comprobante quien registró el pago o quien solicitó el gasto' using errcode = 'check_violation';
  end if;
  if tg_table_name = 'sin_comprobante_gasto' and exists (select 1 from comprobante_gasto c where c.gasto_id = new.gasto_id) then
    raise exception 'Este gasto ya tiene comprobante' using errcode = 'check_violation';
  end if;
  if tg_table_name = 'comprobante_gasto' and exists (select 1 from sin_comprobante_gasto c where c.gasto_id = new.gasto_id)
     and revision_al(new.gasto_id, 'comprobante', now()) is distinct from 'comprobante_pedido' then
    raise exception 'Este gasto quedó «sin comprobante» para revisión de Dirección' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

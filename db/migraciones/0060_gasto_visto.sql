-- Bloque 6: marca «Nuevo para ti» en la bandeja de gastos (decidido el 1 dic 2026, 15:59).
--
-- - La tienen Dirección, Gestión administrativa y los Encargados, cada quien dentro de su alcance (perfil en la
--   sucursal a la que se carga el gasto o en la que paga, y consulta de gastos vigente ahí). Administración y Recepción
--   no la tienen.
-- - Se quita al abrir el gasto (no al ver la lista) y vuelve como «Actualizado» cuando otra persona registra algo nuevo
--   en ese gasto. Lo que hace la propia persona no la marca. No hay «Marcar todo como visto».
-- - Se guarda aparte: no cambia el gasto, su dinero ni su historial. Ver no es autorizar.

create table gasto_visto (
  usuario_id uuid not null references usuario (id),
  gasto_id   uuid not null references gasto (id),
  visto_en   timestamptz not null default now(),
  primary key (usuario_id, gasto_id)
);

-- Solo avanza: abrir otra vez el gasto actualiza la hora; nunca se borra ni retrocede.
create function gasto_visto_avanza() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'La marca de visto no se borra';
  end if;
  if tg_op = 'UPDATE' and (new.usuario_id <> old.usuario_id or new.gasto_id <> old.gasto_id or new.visto_en < old.visto_en) then
    raise exception 'La marca de visto solo avanza';
  end if;
  return new;
end;
$$;
create trigger gasto_visto_avanza before update or delete on gasto_visto
  for each row execute function gasto_visto_avanza();

-- ¿Le aplica la marca a esta persona en este gasto? Perfil de Dirección, Gestión administrativa o Encargado en la
-- sucursal beneficiada o en la que paga, con consulta de gastos vigente en esa misma sucursal.
create function marca_nuevo_aplica(p_usuario uuid, p_gasto uuid) returns boolean
language sql stable as $$
  select exists (
    select 1 from gasto g, unnest(array[g.sucursal_id, g.sucursal_paga_id]) s(id)
    where g.id = p_gasto
      and exists (select 1 from perfiles_en_sucursal(p_usuario, s.id) r where r in ('direccion', 'gestion_administrativa', 'encargado'))
      and tiene_permiso(p_usuario, 'gasto.consultar', s.id))
$$;

-- Último paso registrado por otra persona en el gasto: cuándo, qué y quién. Mismos pasos que el historial del gasto.
create function ultimo_paso_ajeno(p_gasto uuid, p_usuario uuid)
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
  ) e join usuario u on u.id = e.por
  where e.por <> p_usuario
  order by e.en desc
  limit 1
$$;

-- Marca de esta persona en el gasto: 'nuevo' (nunca lo ha abierto y otra persona registró algo), 'actualizado' (otra
-- persona registró algo después de la última vez que lo abrió) o null (sin marca, o no le aplica).
create function marca_gasto(p_usuario uuid, p_gasto uuid) returns text
language sql stable as $$
  select case
    when not marca_nuevo_aplica(p_usuario, p_gasto) then null
    when x.en is null then null
    when v.visto_en is null then 'nuevo'
    when x.en > v.visto_en then 'actualizado'
  end
  from (select 1) uno
  left join lateral (select en from ultimo_paso_ajeno(p_gasto, p_usuario)) x on true
  left join gasto_visto v on v.usuario_id = p_usuario and v.gasto_id = p_gasto
$$;

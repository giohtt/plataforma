-- «Mis obligaciones» (acordado el 8 dic 2026, 15:22; solo datos ficticios): quien debe comprobar un anticipo, devolver
-- su cambio o confirmar un reembolso puede cumplir aunque el egreso sea restringido y no tenga acceso a él, sin obtener
-- acceso al egreso. Ve una tarjeta con una referencia propia, fija y distinta de la clave del gasto; nunca el concepto,
-- el proveedor, la subcuenta ni el gasto completo. Quien tiene acceso al egreso ve su relación con la obligación.
-- No aprueba entregar anticipos restringidos nuevos (sigue pendiente).

-- Referencia propia de cada obligación: una por anticipo entregado y una por reembolso pagado. Se asigna al crearse y
-- no cambia; tampoco se borra.
create sequence obligacion_numero;
create table obligacion (
  id           uuid primary key default gen_random_uuid(),
  referencia   text not null unique,
  anticipo_id  uuid unique references anticipo_gasto (id),
  reembolso_id uuid unique references reembolso_gasto (id),
  en           timestamptz not null default now(),
  constraint obligacion_de_uno check ((anticipo_id is null) <> (reembolso_id is null))
);
create function nueva_referencia_obligacion() returns text
language sql as $$ select 'OB-' || lpad(nextval('obligacion_numero')::text, 6, '0') $$;
alter table obligacion alter column referencia set default nueva_referencia_obligacion();

insert into obligacion (anticipo_id, en)
  select id, en from anticipo_gasto order by en, id;
insert into obligacion (reembolso_id, en)
  select id, en from reembolso_gasto order by en, id;

create function obligacion_de_anticipo() returns trigger
language plpgsql as $$
begin
  insert into obligacion (anticipo_id) values (new.id);
  return new;
end $$;
create trigger obligacion_de_anticipo after insert on anticipo_gasto for each row execute function obligacion_de_anticipo();
create function obligacion_de_reembolso() returns trigger
language plpgsql as $$
begin
  insert into obligacion (reembolso_id) values (new.id);
  return new;
end $$;
create trigger obligacion_de_reembolso after insert on reembolso_gasto for each row execute function obligacion_de_reembolso();
create trigger obligacion_inmutable before update or delete on obligacion for each row execute function impedir_modificacion();
create trigger obligacion_sin_vaciar before truncate on obligacion for each statement execute function impedir_modificacion();

create function gasto_de_obligacion(p_obligacion uuid) returns uuid
language sql stable as $$
  select coalesce(
    (select a.gasto_id from obligacion o join anticipo_gasto a on a.id = o.anticipo_id where o.id = p_obligacion),
    (select p.gasto_id from obligacion o join reembolso_gasto r on r.id = o.reembolso_id join pago_gasto p on p.id = r.pago_id where o.id = p_obligacion))
$$;

-- Quién participa en una obligación: quien la debe cumplir (recibió el anticipo o puso el dinero del reembolso) y, para
-- el cambio pendiente, la responsable vigente del lugar del anticipo en el turno abierto de la sucursal que paga.
create function participa_en_obligacion(p_usuario uuid, p_obligacion uuid) returns boolean
language sql stable as $$
  select exists (select 1 from obligacion o join anticipo_gasto a on a.id = o.anticipo_id
                 where o.id = p_obligacion and a.recibe = p_usuario)
      or exists (select 1 from obligacion o join reembolso_gasto r on r.id = o.reembolso_id join pago_gasto p on p.id = r.pago_id
                 where o.id = p_obligacion and p.pagado_por = p_usuario)
      or exists (select 1 from obligacion o join anticipo_gasto a on a.id = o.anticipo_id join gasto g on g.id = a.gasto_id
                 join anticipo_comprobado k on k.anticipo_id = a.id
                 join turno t on t.sucursal_id = g.sucursal_paga_id and t.cerrado_en is null
                 join lugar_efectivo l on l.sucursal_id = g.sucursal_paga_id and l.tipo = a.lugar
                 join responsable_lugar rl on rl.turno_id = t.id and rl.lugar_id = l.id and rl.hasta is null
                 where o.id = p_obligacion and rl.usuario_id = p_usuario and a.recibe <> p_usuario
                   and k.cambio > (select coalesce(sum(x.importe), 0) from anticipo_cambio x where x.anticipo_id = a.id))
$$;

-- Cambio: quedan identificadas quien entrega (quien recibió el anticipo) y quien recibe (la responsable). Un mismo envío
-- no registra dos entradas. Las devoluciones parciales se conservan.
alter table anticipo_cambio add column entregado_por uuid references usuario (id);
alter table anticipo_cambio add column clave_envio uuid unique;
create function anticipo_cambio_entrega() returns trigger
language plpgsql as $$
declare
  v_recibe uuid;
begin
  select recibe into v_recibe from anticipo_gasto where id = new.anticipo_id;
  new.entregado_por := coalesce(new.entregado_por, v_recibe);
  if new.entregado_por <> v_recibe then
    raise exception 'El cambio lo entrega quien recibió el anticipo' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger anticipo_cambio_entrega before insert on anticipo_cambio for each row execute function anticipo_cambio_entrega();

-- El comprobante de un anticipo lo registra quien lo recibió, al comprobarlo (en esa misma operación), aunque no tenga
-- acceso al egreso. Para todo lo demás sigue haciendo falta poder consultar el egreso.
create or replace function accion_sobre_egreso() returns trigger
language plpgsql as $$
declare
  v_gasto uuid;
  v_actor uuid;
begin
  case tg_table_name
    when 'decision_gasto' then v_gasto := new.gasto_id; v_actor := new.por;
    when 'comprobante_gasto' then v_gasto := new.gasto_id; v_actor := new.registrado_por;
    when 'sin_comprobante_gasto' then v_gasto := new.gasto_id; v_actor := new.registrado_por;
    when 'revision_gasto' then v_gasto := new.gasto_id; v_actor := new.por;
    when 'gasto_ya_pagado' then v_gasto := new.gasto_id; v_actor := new.registrado_por;
    when 'gasto_visto' then v_gasto := new.gasto_id; v_actor := new.usuario_id;
    when 'compra_dividida_decision' then
      perform exigir_egreso_visible(new.por, x) from (select gastos_de_la_compra(new.gasto_id) as x
                                                      union select gastos_de_la_compra(new.otro_id)) todos;
      v_gasto := new.gasto_id; v_actor := new.por;
    when 'relacion_gasto_diferencia' then
      select p.gasto_id into v_gasto from pago_gasto p where p.id = new.pago_id; v_actor := new.por;
    when 'ampliacion_plazo_anticipo' then
      select a.gasto_id into v_gasto from anticipo_gasto a where a.id = new.anticipo_id; v_actor := new.por;
  end case;
  if tg_table_name in ('comprobante_gasto', 'sin_comprobante_gasto')
     and exists (select 1 from anticipo_gasto a join anticipo_comprobado k on k.anticipo_id = a.id
                 where a.gasto_id = v_gasto and a.recibe = v_actor and k.en = now()) then
    return new;
  end if;
  perform exigir_egreso_visible(v_actor, v_gasto);
  return new;
end $$;

-- «Hay un error en esta obligación»: lo registra quien participa, con una nota. No cambia importes ni suspende plazos.
-- Lo revisa Dirección con acceso al egreso; la revisión queda registrada. Nada se edita ni se borra.
create table aviso_obligacion (
  id            uuid primary key default gen_random_uuid(),
  obligacion_id uuid not null references obligacion (id),
  nota          text not null check (char_length(btrim(nota)) between 5 and 300),
  por           uuid not null references usuario (id),
  en            timestamptz not null default now()
);
create index aviso_obligacion_de on aviso_obligacion (obligacion_id);
create table revision_aviso_obligacion (
  aviso_id uuid primary key references aviso_obligacion (id),
  nota     text not null check (char_length(btrim(nota)) between 5 and 300),
  por      uuid not null references usuario (id),
  en       timestamptz not null default now()
);
create function aviso_obligacion_valido() returns trigger
language plpgsql as $$
begin
  if not participa_en_obligacion(new.por, new.obligacion_id) then
    raise exception 'Solo quien participa en la obligación puede avisar de un error' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
create trigger aviso_obligacion_valido before insert on aviso_obligacion for each row execute function aviso_obligacion_valido();
create function revision_aviso_valida() returns trigger
language plpgsql as $$
declare
  v_gasto uuid;
begin
  select gasto_de_obligacion(a.obligacion_id) into v_gasto from aviso_obligacion a where a.id = new.aviso_id;
  perform exigir_egreso_visible(new.por, v_gasto);
  if not exists (select 1 from gasto g, perfiles_en_sucursal(new.por, g.sucursal_paga_id) r where g.id = v_gasto and r = 'direccion') then
    raise exception 'Solo Dirección de la sucursal que paga revisa el aviso' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
create trigger a0_revision_aviso_valida before insert on revision_aviso_obligacion for each row execute function revision_aviso_valida();
create trigger aviso_obligacion_inmutable before update or delete on aviso_obligacion for each row execute function impedir_modificacion();
create trigger aviso_obligacion_sin_vaciar before truncate on aviso_obligacion for each statement execute function impedir_modificacion();
create trigger revision_aviso_inmutable before update or delete on revision_aviso_obligacion for each row execute function impedir_modificacion();
create trigger revision_aviso_sin_vaciar before truncate on revision_aviso_obligacion for each statement execute function impedir_modificacion();

-- Excedente de un anticipo (8 dic 2026, 16:03): solo quien recibió el anticipo declara lo que realmente pagó y la
-- diferencia que puso con dinero personal, aunque el egreso haya quedado restringido y no tenga acceso. Sigue el
-- circuito existente: una solicitud ligada a la compra (que autoriza quien tiene acceso y facultad), el pago con dinero
-- personal de esa misma persona y el reembolso decidido aparte. Declararlo no autoriza nada.
-- 1) La solicitud del excedente (versión 1, en la misma compra, la misma subcuenta, por quien tiene el anticipo aún sin
--    comprobar). Al terminar la operación debe quedar ligada a esa comprobación (siguiente disparador).
create or replace function gasto_version_restringida() returns trigger
language plpgsql as $$
declare
  g  gasto;
  cu uuid;
begin
  select * into g from gasto where id = new.gasto_id;
  if new.version = 1 and g.solicitado_por = new.registrada_por and g.compra_de is not null
     and exists (select 1 from anticipo_gasto a join gasto x on x.id = a.gasto_id
                 join gasto_version v on v.gasto_id = a.gasto_id and v.version = a.version
                 where coalesce(x.compra_de, x.id) = g.compra_de and a.recibe = new.registrada_por and v.categoria = new.categoria
                   and not exists (select 1 from anticipo_comprobado k where k.anticipo_id = a.id)) then
    return new;
  end if;
  perform exigir_egreso_visible(new.registrada_por, new.gasto_id);
  select c.cuenta_id into cu from categoria_gasto c join catalogo_cuenta x on x.id = c.cuenta_id where c.clave = new.categoria and x.restringida;
  if cu is not null and not (acceso_restringido_en(new.registrada_por, cu, g.sucursal_id) and acceso_restringido_en(new.registrada_por, cu, g.sucursal_paga_id)) then
    raise exception 'La subcuenta no está disponible: es restringida y no tienes acceso vigente a ella' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

-- 2) Al confirmar la operación: una versión registrada por quien no puede consultar el gasto solo vale si es el
--    excedente de su anticipo, ligado en esa misma comprobación. Así no se crean otras solicitudes ni un segundo
--    excedente.
create function excedente_ligado_al_comprobar() returns trigger
language plpgsql as $$
begin
  if not egreso_visible(new.registrada_por, new.gasto_id)
     and not exists (select 1 from anticipo_comprobado k join anticipo_gasto a on a.id = k.anticipo_id
                     where k.excedente_gasto_id = new.gasto_id and a.recibe = new.registrada_por) then
    raise exception 'No encontrada: egreso restringido sin acceso vigente' using errcode = 'insufficient_privilege';
  end if;
  return null;
end $$;
create constraint trigger excedente_ligado_al_comprobar after insert on gasto_version
  deferrable initially deferred for each row execute function excedente_ligado_al_comprobar();

-- 3) El pago del excedente: dinero personal de quien recibió el anticipo, registrado por ella misma (las demás reglas
--    del excedente siguen en pago_gasto_valido: importe, fecha del pago al proveedor). Nadie lo registra por ella.
create or replace function pago_gasto_restringido() returns trigger
language plpgsql as $$
begin
  if new.origen = 'anticipo' then
    return new;
  end if;
  if new.origen in ('bolsa_visitas', 'cajon_mensualidades') and gasto_restringido(new.gasto_id)
     and not exists (select 1 from gasto_ya_pagado y where y.gasto_id = new.gasto_id) then
    raise exception 'Pendiente: pago en efectivo de egresos restringidos (todavía no disponible)' using errcode = 'insufficient_privilege';
  end if;
  if new.origen = 'dinero_personal' and new.registrado_por = new.pagado_por
     and exists (select 1 from anticipo_comprobado k join anticipo_gasto a on a.id = k.anticipo_id
                 where k.excedente_gasto_id = new.gasto_id and a.recibe = new.registrado_por) then
    return new;
  end if;
  perform exigir_egreso_visible(new.registrado_por, new.gasto_id);
  return new;
end $$;

-- 0071 · Bloque 6, decisión 9, PR 4b del catálogo (acordado el 7 dic 2026 y el 8 dic, 13:27; solo datos ficticios):
-- qué egresos ve cada persona y qué acciones puede hacer sobre ellos.
--   - Un gasto es restringido si alguna de sus versiones usa una subcuenta de una cuenta marcada como restringida (la
--     marca de hoy: los permisos vigentes protegen también las consultas con corte anterior).
--   - Lo ve quien tiene acceso vigente a cada una de esas cuentas en la sucursal beneficiada y en la que paga (un
--     acceso parcial no revela otras cuentas ni otras sucursales). Los demás gastos los ven como hasta ahora.
--   - Toda acción que depende de consultar el gasto se rechaza si quien la hace no lo ve en ese momento (una pantalla
--     abierta antes de una revocación no sirve después). Las obligaciones ya en curso (recibir el cambio de un anticipo,
--     confirmar o comprobar un anticipo ya entregado, decidir o pagar un reembolso) siguen con sus controles actuales.
--   - Elegir una subcuenta restringida (al solicitar o corregir) exige acceso vigente a ella; el acceso de consulta no
--     concede otras acciones: siguen haciendo falta los permisos de cada una.
--   - Bloqueo temporal (8 dic 2026), hasta implementar su flujo: no se entregan anticipos nuevos ni se pagan de la bolsa o
--     del cajón los gastos restringidos. No cambia nada de lo registrado.
--   - La marca «restringida» sigue sin poder activarse (0070) hasta que el ocultamiento esté completo.

create function gasto_restringido(p_gasto uuid) returns boolean
language sql stable as $$
  select exists (select 1 from catalogo_cuenta where restringida)
     and exists (select 1 from gasto_version v join categoria_gasto c on c.clave = v.categoria join catalogo_cuenta cu on cu.id = c.cuenta_id
                 where v.gasto_id = p_gasto and cu.restringida)
$$;

create function egreso_visible(p_usuario uuid, p_gasto uuid) returns boolean
language sql stable as $$
  select not exists (select 1 from catalogo_cuenta where restringida)
      or not exists (
           select 1 from gasto g
           join gasto_version v on v.gasto_id = g.id
           join categoria_gasto c on c.clave = v.categoria
           join catalogo_cuenta cu on cu.id = c.cuenta_id
           where g.id = p_gasto and cu.restringida
             and not (acceso_restringido_en(p_usuario, cu.id, g.sucursal_id) and acceso_restringido_en(p_usuario, cu.id, g.sucursal_paga_id)))
$$;

-- Acciones que dependen de consultar el gasto: solo quien lo ve hoy.
create function exigir_egreso_visible(p_usuario uuid, p_gasto uuid) returns void
language plpgsql as $$
begin
  if p_usuario is not null and not egreso_visible(p_usuario, p_gasto) then
    raise exception 'No encontrada: egreso restringido sin acceso vigente' using errcode = 'insufficient_privilege';
  end if;
end $$;

create function accion_sobre_egreso() returns trigger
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
      -- Resolver una compra dividida exige poder consultar toda la compra: cada solicitud de ambos lados.
      perform exigir_egreso_visible(new.por, x) from (select gastos_de_la_compra(new.gasto_id) as x
                                                      union select gastos_de_la_compra(new.otro_id)) todos;
      v_gasto := new.gasto_id; v_actor := new.por;
    when 'relacion_gasto_diferencia' then
      select p.gasto_id into v_gasto from pago_gasto p where p.id = new.pago_id; v_actor := new.por;
    when 'ampliacion_plazo_anticipo' then
      select a.gasto_id into v_gasto from anticipo_gasto a where a.id = new.anticipo_id; v_actor := new.por;
  end case;
  perform exigir_egreso_visible(v_actor, v_gasto);
  return new;
end $$;

-- «a0_»: los disparadores se ejecutan por orden alfabético; estos van primero para que ningún otro mensaje de error
-- revele datos de un egreso que la persona no puede consultar.
create trigger a0_decision_gasto_visible before insert on decision_gasto for each row execute function accion_sobre_egreso();
create trigger a0_comprobante_gasto_visible before insert on comprobante_gasto for each row execute function accion_sobre_egreso();
create trigger a0_sin_comprobante_gasto_visible before insert on sin_comprobante_gasto for each row execute function accion_sobre_egreso();
create trigger a0_revision_gasto_visible before insert on revision_gasto for each row execute function accion_sobre_egreso();
create trigger a0_gasto_ya_pagado_visible before insert on gasto_ya_pagado for each row execute function accion_sobre_egreso();
create trigger a0_gasto_visto_visible before insert or update on gasto_visto for each row execute function accion_sobre_egreso();
create trigger a0_compra_dividida_decision_visible before insert on compra_dividida_decision for each row execute function accion_sobre_egreso();
create trigger a0_relacion_gasto_diferencia_visible before insert on relacion_gasto_diferencia for each row execute function accion_sobre_egreso();
create trigger a0_ampliacion_plazo_anticipo_visible before insert on ampliacion_plazo_anticipo for each row execute function accion_sobre_egreso();

-- Versiones (solicitar o corregir): quien registra debe ver el gasto, y elegir una subcuenta restringida exige acceso
-- vigente a esa cuenta en la sucursal beneficiada y en la que paga.
create function gasto_version_restringida() returns trigger
language plpgsql as $$
declare
  g  gasto;
  cu uuid;
begin
  select * into g from gasto where id = new.gasto_id;
  perform exigir_egreso_visible(new.registrada_por, new.gasto_id);
  select c.cuenta_id into cu from categoria_gasto c join catalogo_cuenta x on x.id = c.cuenta_id where c.clave = new.categoria and x.restringida;
  if cu is not null and not (acceso_restringido_en(new.registrada_por, cu, g.sucursal_id) and acceso_restringido_en(new.registrada_por, cu, g.sucursal_paga_id)) then
    raise exception 'La subcuenta no está disponible: es restringida y no tienes acceso vigente a ella' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
create trigger a0_gasto_version_restringida before insert on gasto_version for each row execute function gasto_version_restringida();

-- Pagos: el de un anticipo ya entregado (comprobarlo) es una obligación en curso; los demás exigen ver el gasto. Bloqueo
-- temporal (8 dic 2026, 14:26): un gasto restringido no se paga de la bolsa ni del cajón como entrega nueva de dinero.
-- Registrar un pago en efectivo que ya se hizo (gasto ya pagado, también de un turno cerrado) sí se permite: conserva
-- su revisión y se descuenta una sola vez, como cualquier gasto ya pagado.
create function pago_gasto_restringido() returns trigger
language plpgsql as $$
begin
  if new.origen = 'anticipo' then
    return new;
  end if;
  if new.origen in ('bolsa_visitas', 'cajon_mensualidades') and gasto_restringido(new.gasto_id)
     and not exists (select 1 from gasto_ya_pagado y where y.gasto_id = new.gasto_id) then
    raise exception 'Pendiente: pago en efectivo de egresos restringidos (todavía no disponible)' using errcode = 'insufficient_privilege';
  end if;
  perform exigir_egreso_visible(new.registrado_por, new.gasto_id);
  return new;
end $$;
create trigger a0_pago_gasto_restringido before insert on pago_gasto for each row execute function pago_gasto_restringido();

-- Bloqueo temporal: no se entregan anticipos nuevos para gastos restringidos.
create function anticipo_gasto_restringido() returns trigger
language plpgsql as $$
begin
  if gasto_restringido(new.gasto_id) then
    raise exception 'Pendiente: anticipos de egresos restringidos (todavía no disponible)' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
create trigger a0_anticipo_gasto_restringido before insert on anticipo_gasto for each row execute function anticipo_gasto_restringido();

-- ¿Puede consultar toda la compra (cada solicitud de esta compra, de las posibles partes y de las ya decididas)? Si no,
-- no se muestran datos de la compra (claves, importes ni total) y la resuelve alguien con acceso y facultad suficientes.
create function compra_visible(p_usuario uuid, p_gasto uuid) returns boolean
language sql stable as $$
  select not exists (
    select 1 from (
      select gastos_de_la_compra(p_gasto) as x
      union select gastos_de_la_compra(p.otro_id) from posible_compra_dividida(p_gasto) p
      union select gastos_de_la_compra(case when d.gasto_id = p_gasto then d.otro_id else d.gasto_id end)
            from compra_dividida_decision d where p_gasto in (d.gasto_id, d.otro_id)
    ) t where not egreso_visible(p_usuario, t.x))
$$;

-- Caja (8 dic 2026): un movimiento de efectivo de un gasto (pago, anticipo, cambio de anticipo o reembolso) que esta
-- persona no puede consultar. Su importe sigue contando para cuadrar; se muestra solo agregado («Salidas
-- restringidas»), sin conteo, clave, concepto ni persona.
create function gasto_de_movimiento(p_pago uuid, p_anticipo uuid, p_cambio uuid, p_reembolso uuid) returns uuid
language sql stable as $$
  select coalesce(
    (select gasto_id from pago_gasto where id = p_pago),
    (select gasto_id from anticipo_gasto where id = p_anticipo),
    (select a.gasto_id from anticipo_cambio c join anticipo_gasto a on a.id = c.anticipo_id where c.id = p_cambio),
    (select p.gasto_id from reembolso_gasto r join pago_gasto p on p.id = r.pago_id where r.id = p_reembolso))
$$;
create function movimiento_oculto(p_usuario uuid, p_pago uuid, p_anticipo uuid, p_cambio uuid, p_reembolso uuid) returns boolean
language sql stable as $$
  select exists (select 1 from catalogo_cuenta where restringida)
     and coalesce(p_pago, p_anticipo, p_cambio, p_reembolso) is not null
     and not egreso_visible(p_usuario, gasto_de_movimiento(p_pago, p_anticipo, p_cambio, p_reembolso))
$$;

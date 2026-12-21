-- 0078 · Catálogo de egresos, PR 6 (desbloqueo; solo datos ficticios). Habilita varias partidas por solicitud, ahora
-- que el circuito completo está programado y comprobado: solicitud, corrección, autorización, pago y anticipo con su
-- desglose real, excedente con su parte de cada línea, «Mis obligaciones» con desglose por clasificar, gasto ya pagado
-- y reportes (pantalla, Excel y PDF, con corte), con acceso restringido, «Va en solicitud aparte» e importes únicos.
-- Las demás reglas siguen en la base: las partidas suman el importe, la primera es la subcuenta de la solicitud y no se
-- mezclan restringidas con otras (partidas_de_la_version).
drop trigger una_partida_por_ahora on gasto_partida;
drop function una_partida_por_ahora();

-- Las partidas se registran junto con su versión (en la misma operación): después no se agregan a una versión ya
-- registrada, porque la suma exacta y las demás reglas se revisan al confirmar esa versión.
create function partida_con_su_version() returns trigger
language plpgsql as $$
begin
  if (select en from gasto_version where gasto_id = new.gasto_id and version = new.version) <> now() then
    raise exception 'Las partidas se registran con su versión; para cambiarlas, se registra una versión nueva' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
create trigger partida_con_su_version before insert on gasto_partida for each row execute function partida_con_su_version();

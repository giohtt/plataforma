-- 0063 · Bloque 6 (decidido el 5 dic 2026, 11:55): solo Dirección otorga y revoca facultades para autorizar gastos,
-- permanentes y delegaciones temporales. Tener el permiso de asignar roles no basta: quien otorga o revoca debe tener el
-- perfil Dirección vigente en cada sucursal afectada (o alcance general de Dirección si es «todas las sucursales»).
-- No cambia ninguna facultad ya otorgada: solo valida las nuevas altas y las nuevas revocaciones hechas por una cuenta.

create function direccion_vigente_en(p_usuario uuid, p_todas boolean, p_sucursal uuid) returns boolean
language sql stable as $$
  select case when p_todas
              then exists (select 1 from alcance_general g where g.usuario_id = p_usuario and g.rol = 'direccion'
                           and vigente(g.vigente_desde, g.vigente_hasta, g.revocado_en))
              else exists (select 1 from perfiles_en_sucursal(p_usuario, p_sucursal) r where r = 'direccion') end
$$;

create function facultad_gasto_por_direccion() returns trigger
language plpgsql as $$
begin
  if new.permiso <> 'autorizacion.gasto' then
    return new;
  end if;
  if tg_op = 'INSERT' and new.otorgada_por is not null
     and not direccion_vigente_en(new.otorgada_por, new.todas_las_sucursales, new.sucursal_id) then
    raise exception 'Solo Dirección (vigente en esa sucursal) otorga facultades para autorizar gastos' using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'UPDATE' and old.revocada_en is null and new.revocada_en is not null and new.revocada_por is not null
     and not direccion_vigente_en(new.revocada_por, new.todas_las_sucursales, new.sucursal_id) then
    raise exception 'Solo Dirección (vigente en esa sucursal) revoca facultades para autorizar gastos' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger facultad_gasto_por_direccion
  before insert or update on facultad_otorgada
  for each row execute function facultad_gasto_por_direccion();

-- 0059 · Bloque 6, PR 9: permiso independiente para descargar el reporte de gastos (pedido el 28 nov 2026, 12:18; solo
-- datos ficticios).
--   - «Descargar el reporte de gastos»: permiso individual, por sucursal o en todas, otorgado expresamente desde
--     «Usuarios, roles y permisos». NINGÚN perfil lo trae (tampoco Dirección): nadie lo tiene hasta que se le da.
--   - Descargar exige también el permiso vigente de consultar gastos en esa sucursal (se comprueba al dar el permiso, al
--     descargar y aquí, al registrar la descarga).

insert into permiso (clave, descripcion, bloque, es_autorizacion, ambito) values
  ('reporte.gastos_descargar', 'Descargar el reporte de gastos en Excel o PDF (solo donde también puede consultar gastos)', 6, false, 'sucursal');

create function descarga_reporte_gastos_valida() returns trigger language plpgsql as $$
begin
  if cardinality(new.sucursales) = 0
     or exists (select 1 from unnest(new.sucursales) s(id)
                where not tiene_permiso(new.usuario_id, 'gasto.consultar', s.id)
                   or not tiene_permiso(new.usuario_id, 'reporte.gastos_descargar', s.id)) then
    raise exception 'Solo se descarga el reporte de gastos donde se pueden consultar gastos y se tiene el permiso de descarga' using errcode = 'check_violation';
  end if;
  return new;
end; $$;
create trigger descarga_reporte_gastos_valida before insert on descarga_reporte_gastos
  for each row execute function descarga_reporte_gastos_valida();
alter table descarga_reporte_gastos add column excluidas uuid[] not null default '{}';

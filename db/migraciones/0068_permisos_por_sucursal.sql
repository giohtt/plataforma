-- 0068 · Rendimiento (aprobado por Dirección el 7 dic 2026, 17:54, opción B del PR #100; solo datos ficticios):
-- el resumen de permisos por sucursal se calcula de una sola vez, sin cambiar permisos ni reglas.
--   - permisos_por_sucursal(usuario) devuelve los pares (permiso de ámbito sucursal, sucursal) en los que
--     tiene_permiso(usuario, permiso, sucursal) es verdadero, con exactamente las mismas reglas (0004 y 0039):
--     cuenta activa; perfil vigente en la sucursal (asignación directa o alcance general) que incluye el permiso, o
--     facultad vigente en esa sucursal o en todas; y ninguna restricción vigente en esa sucursal o en todas, que
--     prevalece sobre perfiles y facultades.
--   - tiene_permiso sigue siendo la regla y no cambia; esta función solo evita llamarla una vez por cada combinación
--     de permiso y sucursal (57 × 190 ≈ 10,800 llamadas, alrededor de 1 s, en la base de pruebas). Las pruebas
--     comparan las dos, combinación por combinación.
create function permisos_por_sucursal(p_usuario uuid) returns table (permiso text, sucursal_id uuid)
language sql stable as $$
  with perfiles as (
         select a.sucursal_id, a.rol from asignacion a
         where a.usuario_id = p_usuario and vigente(a.vigente_desde, a.vigente_hasta, a.revocada_en)
         union
         select s.id, g.rol from alcance_general g cross join sucursal s
         where g.usuario_id = p_usuario and vigente(g.vigente_desde, g.vigente_hasta, g.revocado_en)),
       candidatos as (
         select pf.sucursal_id, rp.permiso from perfiles pf join rol_permiso rp on rp.rol = pf.rol
         union
         select s.id, f.permiso from facultad_otorgada f join sucursal s on s.id = f.sucursal_id or f.todas_las_sucursales
         where f.usuario_id = p_usuario and vigente(f.vigente_desde, f.vigente_hasta, f.revocada_en))
  select c.permiso, c.sucursal_id
  from candidatos c
  join permiso p on p.clave = c.permiso and p.ambito = 'sucursal'
  where exists (select 1 from usuario u where u.id = p_usuario and u.activo)
    and not exists (select 1 from restriccion_permiso r
                    where r.usuario_id = p_usuario and r.permiso = c.permiso
                      and (r.todas_las_sucursales or r.sucursal_id = c.sucursal_id)
                      and vigente(r.vigente_desde, r.vigente_hasta, r.revocada_en))
$$;

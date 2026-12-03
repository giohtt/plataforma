-- Revisión de fusiones de fichas (solo lectura: no cambia nada). 3 dic 2026.
--
-- Falla corregida en #88: si el primer intento de unir fichas daba error (sin motivo o sin marcar «Entiendo…»), los
-- botones regresaban a sus valores iniciales mientras la vista previa mostraba lo elegido. En ese caso, la fusión
-- quedaba SIEMPRE así: activa la ficha desde la que se abrió la fusión y cada dato con su valor inicial
-- (nombre de esa ficha; teléfono y procedencia de esa ficha si los tenía, si no de la otra).
--
-- «Descartada»: con certeza la falla NO la afectó (lo guardado no coincide con los valores iniciales).
-- «Posible coincidencia»: lo guardado coincide con el patrón de la falla. Eso NO demuestra que la elección haya sido
--   incorrecta: también pudo ser exactamente lo que se eligió. Revísala con su motivo y con quien la hizo.
-- La consulta no cambia ninguna ficha.
-- No muestra teléfonos.
select f.en at time zone 'America/Mexico_City' as cuando,
       u.nombre as quien,
       s.codigo as sucursal,
       f.datos_activo->>'nombre' as ficha_activa,
       f.datos_absorbido->>'nombre' as ficha_unida,
       f.campos_tomados->>'nombre' as nombre_de,
       f.campos_tomados->>'telefono' as telefono_de,
       f.campos_tomados->>'estado_procedencia' as procedencia_de,
       f.motivo,
       case when f.campos_tomados->>'nombre' = 'activa'
             and f.campos_tomados->>'telefono' = case when f.datos_activo->>'telefono' is not null then 'activa'
                                                       when f.datos_absorbido->>'telefono' is not null then 'unida' else 'activa' end
             and f.campos_tomados->>'estado_procedencia' = case when f.datos_activo->>'estado_procedencia' is not null then 'activa'
                                                                 when f.datos_absorbido->>'estado_procedencia' is not null then 'unida' else 'activa' end
            then 'Posible coincidencia' else 'Descartada' end as resultado
from visitante_fusion f
join usuario u on u.id = f.usuario_id
join sucursal s on s.id = f.sucursal_id
order by f.en;

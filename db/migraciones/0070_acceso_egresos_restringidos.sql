-- 0070 · Bloque 6, decisión 9, PR 4a del catálogo (acordado el 7 dic 2026, 12:20–13:49, y el 8 dic, 13:27; solo datos
-- ficticios): permiso «Consultar egresos restringidos».
--   - Ningún perfil lo recibe automáticamente, tampoco Dirección. Solo Dirección con alcance general vigente (y cuenta
--     activa) lo otorga y lo revoca, también a sí misma, por cuentas (todas las restringidas o algunas), sucursales
--     (todas o algunas) y vigencia, con motivo. El otorgamiento no se edita ni se borra; solo se revoca, con motivo.
--   - Consultar no concede ninguna otra acción: autorizar, pagar, solicitar o descargar siguen pidiendo su propio permiso.
--   - Las cuentas tienen la marca «restringida», pero en este PR NO se puede activar: la base lo rechaza hasta que el
--     PR 4b complete el ocultamiento en todas las salidas (protección desde la primera publicación).

-- ---------------------------------------------------------------------------------------------------------------------
-- Marca de cuenta restringida (bloqueada hasta el PR 4b)
-- ---------------------------------------------------------------------------------------------------------------------
alter table catalogo_cuenta add column restringida boolean not null default false;

create or replace function catalogo_cuenta_valida() returns trigger
language plpgsql as $$
declare
  g catalogo_grupo;
begin
  if tg_op = 'DELETE' then
    raise exception 'Catálogo de egresos: una cuenta no se borra; se desactiva' using errcode = 'insufficient_privilege';
  end if;
  -- Hasta que exista el ocultamiento completo (PR 4b), ninguna cuenta puede quedar restringida.
  if new.restringida then
    raise exception 'Marcar cuentas restringidas todavía no está disponible: falta el ocultamiento completo en todas las salidas'
      using errcode = 'insufficient_privilege';
  end if;
  select * into g from catalogo_grupo where id = coalesce(new.grupo_id, old.grupo_id);
  if tg_op = 'UPDATE' then
    if (new.id, new.grupo_id, new.codigo, new.creado_en) is distinct from (old.id, old.grupo_id, old.codigo, old.creado_en) then
      raise exception 'Catálogo de egresos: de la cuenta solo cambian el nombre y si está activa (no se mueve de grupo)' using errcode = 'insufficient_privilege';
    end if;
    perform catalogo_revisar_cambio('cuenta', old.id::text, old.codigo, g.de_prueba, old.nombre, new.nombre, old.activa, new.activa);
    return new;
  end if;
  if left(new.codigo, 2) <> g.codigo then
    raise exception 'El código de la cuenta debe empezar con el de su grupo (%)', g.codigo using errcode = 'check_violation';
  end if;
  if not g.de_prueba then
    if not g.activo then
      raise exception 'El grupo está desactivado: no se le agregan cuentas' using errcode = 'check_violation';
    end if;
    if not new.activa or not catalogo_respaldado('cuenta', new.id::text, 'crear', new.codigo, null, new.nombre) then
      raise exception 'Catálogo de egresos: crear una cuenta requiere a Dirección general, con motivo e historial' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Otorgamientos del permiso
-- ---------------------------------------------------------------------------------------------------------------------
create table acceso_restringido (
  id                   uuid primary key default gen_random_uuid(),
  usuario_id           uuid not null references usuario (id),
  todas_las_cuentas    boolean not null,
  cuentas              uuid[] not null default '{}',
  todas_las_sucursales boolean not null,
  sucursales           uuid[] not null default '{}',
  vigente_desde        timestamptz not null default now(),
  vigente_hasta        timestamptz,
  otorgado_por         uuid not null references usuario (id),
  motivo               text not null check (char_length(btrim(motivo)) between 5 and 300),
  revocado_en          timestamptz,
  revocado_por         uuid references usuario (id),
  motivo_revocacion    text check (motivo_revocacion is null or char_length(btrim(motivo_revocacion)) between 5 and 300),
  constraint acceso_cuentas check ((todas_las_cuentas and cardinality(cuentas) = 0) or (not todas_las_cuentas and cardinality(cuentas) between 1 and 200)),
  constraint acceso_sucursales check ((todas_las_sucursales and cardinality(sucursales) = 0) or (not todas_las_sucursales and cardinality(sucursales) between 1 and 200)),
  constraint acceso_vigencia check (vigente_hasta is null or vigente_hasta > vigente_desde),
  constraint acceso_revocacion check ((revocado_en is null) = (revocado_por is null) and (revocado_en is null) = (motivo_revocacion is null))
);
create index acceso_restringido_de on acceso_restringido (usuario_id);

create function acceso_restringido_valido() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'acceso_restringido: no se borra; se revoca con motivo' using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'UPDATE' then
    -- Solo se revoca, una vez, por Dirección general, ahora y con motivo; nada más cambia.
    if old.revocado_en is not null or new.revocado_en is null
       or (new.id, new.usuario_id, new.todas_las_cuentas, new.cuentas, new.todas_las_sucursales, new.sucursales,
           new.vigente_desde, new.vigente_hasta, new.otorgado_por, new.motivo)
          is distinct from (old.id, old.usuario_id, old.todas_las_cuentas, old.cuentas, old.todas_las_sucursales, old.sucursales,
                            old.vigente_desde, old.vigente_hasta, old.otorgado_por, old.motivo) then
      raise exception 'acceso_restringido: solo se revoca, una vez y con motivo' using errcode = 'insufficient_privilege';
    end if;
    if new.revocado_en <> now() or not direccion_general_vigente(new.revocado_por) then
      raise exception 'Solo Dirección con alcance general vigente revoca el acceso a egresos restringidos' using errcode = 'insufficient_privilege';
    end if;
    return new;
  end if;
  if not direccion_general_vigente(new.otorgado_por) then
    raise exception 'Solo Dirección con alcance general vigente otorga el acceso a egresos restringidos' using errcode = 'insufficient_privilege';
  end if;
  if new.vigente_desde <> now() or new.revocado_en is not null then
    raise exception 'acceso_restringido: empieza al otorgarse y no nace revocado' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from usuario u where u.id = new.usuario_id and u.activo) then
    raise exception 'acceso_restringido: la cuenta debe estar activa' using errcode = 'check_violation';
  end if;
  if exists (select 1 from unnest(new.cuentas) x where not exists (
               select 1 from catalogo_cuenta c join catalogo_grupo g on g.id = c.grupo_id where c.id = x and not g.de_prueba)) then
    raise exception 'acceso_restringido: cuenta inexistente o de prueba' using errcode = 'check_violation';
  end if;
  if exists (select 1 from unnest(new.sucursales) x where not exists (select 1 from sucursal s where s.id = x)) then
    raise exception 'acceso_restringido: sucursal inexistente' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger acceso_restringido_valido before insert or update or delete on acceso_restringido
  for each row execute function acceso_restringido_valido();
create trigger acceso_restringido_sin_vaciar before truncate on acceso_restringido
  for each statement execute function impedir_modificacion();

-- ¿Tiene hoy acceso vigente a los egresos restringidos de esa cuenta en esa sucursal? (cuenta activa incluida)
create function acceso_restringido_en(p_usuario uuid, p_cuenta uuid, p_sucursal uuid) returns boolean
language sql stable as $$
  select exists (select 1 from usuario u where u.id = p_usuario and u.activo)
     and exists (select 1 from acceso_restringido a
                 where a.usuario_id = p_usuario and vigente(a.vigente_desde, a.vigente_hasta, a.revocado_en)
                   and (a.todas_las_cuentas or p_cuenta = any (a.cuentas))
                   and (a.todas_las_sucursales or p_sucursal = any (a.sucursales)))
$$;

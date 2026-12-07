-- 0066 · Bloque 6, decisión 9, PR 2 del catálogo (acordado el 7 dic 2026, 11:46–12:41; solo datos ficticios):
-- estructura del catálogo operativo de egresos. No es contabilidad ni decide el tratamiento contable.
--   - Tres niveles: grupo → cuenta principal → subcuenta. Las subcuentas son las categorías existentes
--     (categoria_gasto); solo en ellas se registra. Catálogo común a todas las sucursales.
--   - Códigos GG, GG.CC y GG.CC.SS: únicos, no cambian, no se borran y por eso nunca se reutilizan.
--   - Tipo de egreso por bloque de códigos (10–49 operativos, 50–59 equipo y obras, 60–69 mercancía, 70–79 impuestos,
--     80–89 depósitos recuperables, 99 por clasificar, 00 pruebas). Organiza; no decide el tratamiento contable.
--   - Las subcuentas no se mueven (se crea una nueva y se desactiva la anterior) y las cuentas tampoco cambian de grupo.
--   - Desactivar un grupo o una cuenta impide nuevas selecciones debajo, sin borrar registros. Lo ya registrado
--     conserva su subcuenta; una corrección (versión nueva) debe usar una subcuenta disponible.
--   - Las cinco categorías de prueba quedan en el grupo 00 «Categorías de prueba», con sus nombres y registros, y se
--     pueden seguir usando. No se convierten en reales. En producción no existen.
--   - Los nombres no cambian todavía: renombrar llega con su vista previa, motivo e historial en el PR del catálogo.
--   - No se carga el catálogo real; las marcas de restringida y de periodo llegan con los PR que las hacen cumplir.

create type tipo_egreso as enum ('operativo', 'equipo_obras', 'mercancia', 'impuestos', 'deposito', 'por_clasificar', 'prueba');

create function tipo_egreso_de_codigo(p_codigo text) returns tipo_egreso
language sql immutable as $$
  select (case
    when p_codigo = '00' then 'prueba'
    when p_codigo between '10' and '49' then 'operativo'
    when p_codigo between '50' and '59' then 'equipo_obras'
    when p_codigo between '60' and '69' then 'mercancia'
    when p_codigo between '70' and '79' then 'impuestos'
    when p_codigo between '80' and '89' then 'deposito'
    when p_codigo = '99' then 'por_clasificar'
  end)::tipo_egreso
$$;

create table catalogo_grupo (
  id        uuid primary key default gen_random_uuid(),
  codigo    text not null unique check (codigo ~ '^[0-9]{2}$'),
  nombre    text not null unique check (char_length(btrim(nombre)) between 2 and 80),
  tipo      tipo_egreso not null,
  de_prueba boolean not null,
  activo    boolean not null default true,
  creado_en timestamptz not null default now(),
  constraint grupo_tipo_por_bloque check (tipo_egreso_de_codigo(codigo) is not null and tipo = tipo_egreso_de_codigo(codigo)),
  constraint grupo_de_prueba check ((codigo = '00') = de_prueba)
);

create table catalogo_cuenta (
  id        uuid primary key default gen_random_uuid(),
  grupo_id  uuid not null references catalogo_grupo (id),
  codigo    text not null unique check (codigo ~ '^[0-9]{2}\.[0-9]{2}$' and right(codigo, 2) <> '00'),
  nombre    text not null check (char_length(btrim(nombre)) between 2 and 80),
  activa    boolean not null default true,
  creado_en timestamptz not null default now(),
  unique (grupo_id, nombre)
);

alter table categoria_gasto
  add column cuenta_id uuid references catalogo_cuenta (id),
  add column codigo    text unique check (codigo ~ '^[0-9]{2}\.[0-9]{2}\.[0-9]{2}$' and right(codigo, 2) <> '00');

-- Grupo: el código, el tipo y la marca de prueba no cambian; el nombre cambia con historial en el PR del catálogo.
create function catalogo_grupo_valido() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Catálogo de egresos: un grupo no se borra; se desactiva' using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'UPDATE' and (new.id, new.codigo, new.nombre, new.tipo, new.de_prueba, new.creado_en)
                          is distinct from (old.id, old.codigo, old.nombre, old.tipo, old.de_prueba, old.creado_en) then
    raise exception 'Catálogo de egresos: del grupo solo cambia si está activo' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
create trigger catalogo_grupo_valido before insert or update or delete on catalogo_grupo
  for each row execute function catalogo_grupo_valido();
create trigger catalogo_grupo_sin_vaciar before truncate on catalogo_grupo
  for each statement execute function impedir_modificacion();

-- Cuenta principal: su código empieza con el de su grupo; no cambia de grupo ni de código.
create function catalogo_cuenta_valida() returns trigger
language plpgsql as $$
declare
  g catalogo_grupo;
begin
  if tg_op = 'DELETE' then
    raise exception 'Catálogo de egresos: una cuenta no se borra; se desactiva' using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'UPDATE' then
    if (new.id, new.grupo_id, new.codigo, new.nombre, new.creado_en)
       is distinct from (old.id, old.grupo_id, old.codigo, old.nombre, old.creado_en) then
      raise exception 'Catálogo de egresos: de la cuenta solo cambia si está activa (no se mueve de grupo)' using errcode = 'insufficient_privilege';
    end if;
    return new;
  end if;
  select * into g from catalogo_grupo where id = new.grupo_id;
  if left(new.codigo, 2) <> g.codigo then
    raise exception 'El código de la cuenta debe empezar con el de su grupo (%)', g.codigo using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger catalogo_cuenta_valida before insert or update or delete on catalogo_cuenta
  for each row execute function catalogo_cuenta_valida();
create trigger catalogo_cuenta_sin_vaciar before truncate on catalogo_cuenta
  for each statement execute function impedir_modificacion();

-- Subcuenta (categoría): su código empieza con el de su cuenta y es de prueba solo en el grupo de pruebas. La clave
-- interna, el código, la cuenta, el nombre y la marca de prueba no cambian; la cuenta y el código se fijan una sola vez.
create function categoria_gasto_valida() returns trigger
language plpgsql as $$
declare
  cu catalogo_cuenta;
  g  catalogo_grupo;
begin
  if tg_op = 'DELETE' then
    raise exception 'Catálogo de egresos: una subcuenta no se borra; se desactiva' using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'UPDATE' then
    if (new.clave, new.nombre, new.de_prueba) is distinct from (old.clave, old.nombre, old.de_prueba)
       or (old.cuenta_id is not null and new.cuenta_id is distinct from old.cuenta_id)
       or (old.codigo is not null and new.codigo is distinct from old.codigo) then
      raise exception 'Catálogo de egresos: de la subcuenta solo cambia si está activa (no se mueve de cuenta)' using errcode = 'insufficient_privilege';
    end if;
    if old.cuenta_id is not null then
      return new;
    end if;
  end if;
  if new.cuenta_id is null or new.codigo is null then
    raise exception 'La subcuenta necesita su cuenta principal y su código' using errcode = 'check_violation';
  end if;
  select * into cu from catalogo_cuenta where id = new.cuenta_id;
  select * into g from catalogo_grupo where id = cu.grupo_id;
  if left(new.codigo, 5) <> cu.codigo then
    raise exception 'El código de la subcuenta debe empezar con el de su cuenta (%)', cu.codigo using errcode = 'check_violation';
  end if;
  if new.de_prueba <> g.de_prueba then
    raise exception 'Las categorías de prueba solo van en el grupo de pruebas, y solo ahí' using errcode = 'check_violation';
  end if;
  return new;
end $$;

-- Categorías que ya existen (solo las de prueba, en el entorno de pruebas): pasan al grupo 00 con su nombre, su clave
-- y sus registros. El código sigue su orden actual. Si existiera alguna categoría que no es de prueba, la migración se
-- detiene: no se clasifica nada real por suposición.
do $$
declare
  v_grupo  uuid;
  v_cuenta uuid;
begin
  if exists (select 1 from categoria_gasto where not de_prueba) then
    raise exception 'Hay categorías que no son de prueba: clasificarlas requiere una decisión de Dirección';
  end if;
  if exists (select 1 from categoria_gasto) then
    insert into catalogo_grupo (codigo, nombre, tipo, de_prueba) values ('00', 'Categorías de prueba', 'prueba', true)
      returning id into v_grupo;
    insert into catalogo_cuenta (grupo_id, codigo, nombre) values (v_grupo, '00.01', 'Categorías de prueba')
      returning id into v_cuenta;
    update categoria_gasto c set cuenta_id = v_cuenta, codigo = '00.01.' || lpad(n.n::text, 2, '0')
    from (select clave, row_number() over (order by orden, nombre) as n from categoria_gasto) n
    where n.clave = c.clave;
  end if;
end $$;

alter table categoria_gasto alter column cuenta_id set not null, alter column codigo set not null;

create trigger categoria_gasto_valida before insert or update or delete on categoria_gasto
  for each row execute function categoria_gasto_valida();
create trigger categoria_gasto_sin_vaciar before truncate on categoria_gasto
  for each statement execute function impedir_modificacion();

-- Se puede elegir una subcuenta si ella, su cuenta y su grupo están activos.
create function subcuenta_seleccionable(p_clave text) returns boolean
language sql stable as $$
  select exists (
    select 1 from categoria_gasto c
    join catalogo_cuenta cu on cu.id = c.cuenta_id
    join catalogo_grupo g on g.id = cu.grupo_id
    where c.clave = p_clave and c.activa and cu.activa and g.activo)
$$;

-- Cada versión nueva de una solicitud (registro o corrección) usa una subcuenta que se puede elegir. Las versiones ya
-- registradas no cambian: una solicitud pendiente conserva su subcuenta aunque después se desactive.
create function gasto_version_subcuenta() returns trigger
language plpgsql as $$
begin
  if not subcuenta_seleccionable(new.categoria) then
    raise exception 'La subcuenta no está disponible: ella, su cuenta o su grupo están desactivados' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger gasto_version_subcuenta before insert on gasto_version
  for each row execute function gasto_version_subcuenta();

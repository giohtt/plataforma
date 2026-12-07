-- 0067 · Bloque 6, decisión 9, PR 3 del catálogo (acordado el 7 dic 2026, 11:50–13:49; solo datos ficticios):
-- Dirección general administra el catálogo operativo de egresos.
--   - Solo Dirección con alcance general vigente (y cuenta activa) crea grupos, cuentas principales y subcuentas,
--     las renombra y las desactiva. Cada cambio lleva motivo y queda en un historial que no se edita ni se borra.
--   - La base rechaza cualquier alta, cambio de nombre o desactivación que no tenga su renglón en ese historial,
--     registrado por Dirección general en la misma transacción.
--   - Los códigos los asigna la plataforma (siguiente libre); no se reutilizan (0066).
--   - Renombrar no reescribe lo registrado: los gastos muestran el nombre que tenía la subcuenta al registrarse.
--   - Las categorías de prueba (grupo 00) no se crean, renombran ni desactivan desde aquí: siguen como están.
--   - Reactivar no está acordado: se rechaza. Para volver a usar un concepto, se crea uno nuevo.
--   - El nombre de una subcuenta se repite solo en cuentas distintas (por ejemplo, «Computadoras e impresoras» en
--     reparación y en compra de equipo).

create function direccion_general_vigente(p_usuario uuid) returns boolean
language sql stable as $$
  select exists (select 1 from usuario u where u.id = p_usuario and u.activo) and direccion_vigente_en(p_usuario, true, null)
$$;

create table catalogo_cambio (
  id              uuid primary key default gen_random_uuid(),
  tx              bigint not null default txid_current(),
  nivel           text not null check (nivel in ('grupo', 'cuenta', 'subcuenta')),
  -- id del grupo o de la cuenta; clave interna de la subcuenta.
  objeto          text not null,
  accion          text not null check (accion in ('crear', 'renombrar', 'desactivar')),
  codigo          text not null,
  nombre_anterior text,
  nombre_nuevo    text,
  motivo          text not null check (char_length(btrim(motivo)) between 5 and 300),
  por             uuid not null references usuario (id),
  en              timestamptz not null default now(),
  constraint cambio_nombres check (
    (accion = 'crear' and nombre_anterior is null and nombre_nuevo is not null)
    or (accion = 'renombrar' and nombre_anterior is not null and nombre_nuevo is not null and nombre_anterior <> nombre_nuevo)
    or (accion = 'desactivar' and nombre_anterior is null and nombre_nuevo is null))
);
create index catalogo_cambio_de on catalogo_cambio (nivel, objeto, en);

create function catalogo_cambio_valido() returns trigger
language plpgsql as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'catalogo_cambio: el historial no se edita ni se borra' using errcode = 'insufficient_privilege';
  end if;
  if not direccion_general_vigente(new.por) then
    raise exception 'Solo Dirección con alcance general vigente administra el catálogo de egresos' using errcode = 'insufficient_privilege';
  end if;
  if left(new.codigo, 2) = '00' then
    raise exception 'Las categorías de prueba no se modifican desde el catálogo' using errcode = 'check_violation';
  end if;
  if new.tx <> txid_current() or new.en <> now() then
    raise exception 'catalogo_cambio: el renglón se registra con la transacción y la hora actuales' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger catalogo_cambio_valido before insert or update or delete on catalogo_cambio
  for each row execute function catalogo_cambio_valido();
create trigger catalogo_cambio_sin_vaciar before truncate on catalogo_cambio
  for each statement execute function impedir_modificacion();

-- ¿Hay en esta transacción un cambio registrado por Dirección general que respalde esta operación?
create function catalogo_respaldado(p_nivel text, p_objeto text, p_accion text, p_codigo text, p_anterior text, p_nuevo text)
returns boolean
language sql stable as $$
  select exists (select 1 from catalogo_cambio c
                 where c.tx = txid_current() and c.nivel = p_nivel and c.objeto = p_objeto and c.accion = p_accion
                   and c.codigo = p_codigo and c.nombre_anterior is not distinct from p_anterior
                   and c.nombre_nuevo is not distinct from p_nuevo)
$$;

-- Qué puede cambiar en un renglón existente: el nombre (renombrar) o pasar de activo a inactivo (desactivar), uno a la
-- vez y respaldado. Lo demás no cambia (0066).
create function catalogo_revisar_cambio(p_nivel text, p_objeto text, p_codigo text, p_prueba boolean,
                                        p_nombre_antes text, p_nombre_despues text, p_activo_antes boolean, p_activo_despues boolean)
returns void
language plpgsql as $$
begin
  if p_nombre_antes is distinct from p_nombre_despues and p_activo_antes is distinct from p_activo_despues then
    raise exception 'Catálogo de egresos: renombrar y desactivar son cambios separados' using errcode = 'check_violation';
  end if;
  if p_nombre_antes is distinct from p_nombre_despues then
    if p_prueba then
      raise exception 'Las categorías de prueba no se renombran' using errcode = 'insufficient_privilege';
    end if;
    if not catalogo_respaldado(p_nivel, p_objeto, 'renombrar', p_codigo, p_nombre_antes, p_nombre_despues) then
      raise exception 'Catálogo de egresos: renombrar requiere a Dirección general, con motivo e historial' using errcode = 'insufficient_privilege';
    end if;
  elsif p_activo_antes is distinct from p_activo_despues then
    if p_prueba then
      raise exception 'Las categorías de prueba siguen disponibles: no se desactivan' using errcode = 'insufficient_privilege';
    end if;
    if p_activo_despues then
      raise exception 'Catálogo de egresos: reactivar no está acordado; se crea un concepto nuevo' using errcode = 'check_violation';
    end if;
    if not catalogo_respaldado(p_nivel, p_objeto, 'desactivar', p_codigo, null, null) then
      raise exception 'Catálogo de egresos: desactivar requiere a Dirección general, con motivo e historial' using errcode = 'insufficient_privilege';
    end if;
  end if;
end $$;

create or replace function catalogo_grupo_valido() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Catálogo de egresos: un grupo no se borra; se desactiva' using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'UPDATE' then
    if (new.id, new.codigo, new.tipo, new.de_prueba, new.creado_en) is distinct from (old.id, old.codigo, old.tipo, old.de_prueba, old.creado_en) then
      raise exception 'Catálogo de egresos: del grupo solo cambian el nombre y si está activo' using errcode = 'insufficient_privilege';
    end if;
    perform catalogo_revisar_cambio('grupo', old.id::text, old.codigo, old.de_prueba, old.nombre, new.nombre, old.activo, new.activo);
    return new;
  end if;
  if not new.de_prueba and (not new.activo or not catalogo_respaldado('grupo', new.id::text, 'crear', new.codigo, null, new.nombre)) then
    raise exception 'Catálogo de egresos: crear un grupo requiere a Dirección general, con motivo e historial' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

create or replace function catalogo_cuenta_valida() returns trigger
language plpgsql as $$
declare
  g catalogo_grupo;
begin
  if tg_op = 'DELETE' then
    raise exception 'Catálogo de egresos: una cuenta no se borra; se desactiva' using errcode = 'insufficient_privilege';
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

create or replace function categoria_gasto_valida() returns trigger
language plpgsql as $$
declare
  cu catalogo_cuenta;
  g  catalogo_grupo;
begin
  if tg_op = 'DELETE' then
    raise exception 'Catálogo de egresos: una subcuenta no se borra; se desactiva' using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'UPDATE' then
    if (new.clave, new.de_prueba) is distinct from (old.clave, old.de_prueba)
       or new.cuenta_id is distinct from old.cuenta_id or new.codigo is distinct from old.codigo then
      raise exception 'Catálogo de egresos: de la subcuenta solo cambian el nombre y si está activa (no se mueve de cuenta)' using errcode = 'insufficient_privilege';
    end if;
    perform catalogo_revisar_cambio('subcuenta', old.clave, old.codigo, old.de_prueba, old.nombre, new.nombre, old.activa, new.activa);
    return new;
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
  if not g.de_prueba then
    if not (cu.activa and g.activo) then
      raise exception 'La cuenta o su grupo están desactivados: no se les agregan subcuentas' using errcode = 'check_violation';
    end if;
    if not new.activa or not catalogo_respaldado('subcuenta', new.clave, 'crear', new.codigo, null, new.nombre) then
      raise exception 'Catálogo de egresos: crear una subcuenta requiere a Dirección general, con motivo e historial' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end $$;

-- El nombre de una subcuenta se repite solo en cuentas distintas.
alter table categoria_gasto drop constraint categoria_gasto_nombre_key;
alter table categoria_gasto add constraint categoria_gasto_nombre_por_cuenta unique (cuenta_id, nombre);

-- Nombre que tenía un elemento del catálogo en un momento: el último cambio de nombre hasta entonces; antes del primer
-- cambio, el nombre con que se creó; sin cambios, el actual.
create function nombre_catalogo_al(p_nivel text, p_objeto text, p_actual text, p_momento timestamptz) returns text
language sql stable as $$
  select coalesce(
    (select c.nombre_nuevo from catalogo_cambio c where c.nivel = p_nivel and c.objeto = p_objeto and c.accion = 'renombrar'
       and c.en <= p_momento order by c.en desc, c.id desc limit 1),
    (select c.nombre_anterior from catalogo_cambio c where c.nivel = p_nivel and c.objeto = p_objeto and c.accion = 'renombrar'
       order by c.en, c.id limit 1),
    p_actual)
$$;

create function nombre_subcuenta_al(p_clave text, p_momento timestamptz) returns text
language sql stable as $$
  select nombre_catalogo_al('subcuenta', c.clave, c.nombre, p_momento) from categoria_gasto c where c.clave = p_clave
$$;

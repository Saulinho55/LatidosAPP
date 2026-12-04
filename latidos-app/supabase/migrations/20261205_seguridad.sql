-- =============================================================================
-- Seguridad de Latidos: Supabase Auth + RLS + saldo de latidos en el servidor
-- =============================================================================
-- Ejecutar UNA vez en Supabase > SQL Editor, DESPUÉS de 20261204_canje_qr.sql.
-- Todo va en una transacción: si algo falla, no se cambia nada.
--
-- Qué hace:
--  1. Vincula la tabla public.users con las cuentas de Supabase Auth (auth_id).
--  2. Pasa los usuarios actuales a Supabase Auth con su misma contraseña
--     (cifrada con bcrypt) y BORRA la columna de contraseñas en texto plano.
--  3. Crea el perfil en public.users automáticamente al registrarse.
--  4. Activa RLS en todas las tablas: cada usuario solo ve y cambia lo suyo.
--  5. Impide cambiar desde la app el rol, el saldo de latidos o el comercio
--     (solo un admin, y solo un superadmin puede dar roles de admin).
--  6. Funciones del servidor para sumar pasos (con límites diarios), crear y
--     cancelar bonos, y canjear QR comprobando que quien canjea es el comercio.
-- =============================================================================

begin;

create extension if not exists pgcrypto with schema extensions;

-- -----------------------------------------------------------------------------
-- 1. Vincular public.users con auth.users
-- -----------------------------------------------------------------------------
alter table public.users
  add column if not exists auth_id uuid unique references auth.users(id) on delete cascade;

alter table public.activity
  add column if not exists actualizado_at timestamptz;

-- Los ids los pone la base de datos (antes los calculaba la app leyendo el
-- máximo, cosa que con RLS ya no puede hacer). Si una tabla no tiene valor por
-- defecto en "id", se le crea una secuencia que empieza tras el máximo actual.
do $$
declare
  t text;
  v_seq text;
begin
  foreach t in array array['users','preferences','routes','activity','transactions','comercios'] loop
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = t and column_name = 'id'
                  and column_default is null and is_identity = 'NO') then
      v_seq := t || '_id_seq';
      execute format('create sequence if not exists public.%I owned by public.%I.id', v_seq, t);
      execute format('alter table public.%I alter column id set default nextval(%L)', t, 'public.' || v_seq);
    end if;
    v_seq := pg_get_serial_sequence('public.' || t, 'id');
    if v_seq is not null then
      execute format('select setval(%L, greatest((select coalesce(max(id), 0) from public.%I), 1))', v_seq, t);
    end if;
  end loop;
end;
$$;

-- Ajustes de los límites anti-trampa (cámbialos aquí si hace falta)
create table if not exists public.ajustes_latidos (
  id                    int primary key default 1 check (id = 1),
  pasos_por_latido      int not null default 100,
  max_pasos_dia         int not null default 30000,  -- 300 latidos al día como máximo
  max_pasos_por_minuto  int not null default 200,    -- andar muy rápido ronda 130-180
  zona_horaria          text not null default 'Atlantic/Canary'
);
insert into public.ajustes_latidos (id) values (1) on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- 2. Funciones auxiliares (quién soy yo)
-- -----------------------------------------------------------------------------
create or replace function public.mi_usuario_id()
returns bigint language sql stable security definer set search_path = public as $$
  select id from public.users where auth_id = auth.uid()
$$;

create or replace function public.mi_rol()
returns text language sql stable security definer set search_path = public as $$
  select coalesce(role, 'user') from public.users where auth_id = auth.uid()
$$;

create or replace function public.mi_comercio_id()
returns bigint language sql stable security definer set search_path = public as $$
  select comercio_id from public.users where auth_id = auth.uid()
$$;

create or replace function public.es_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.mi_rol() in ('admin', 'superadmin'), false)
$$;

create or replace function public.es_admin_id(p_id bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.users where id = p_id and role in ('admin', 'superadmin'))
$$;

create or replace function public.hoy_latidos()
returns date language sql stable set search_path = public as $$
  select (now() at time zone (select zona_horaria from public.ajustes_latidos where id = 1))::date
$$;

-- -----------------------------------------------------------------------------
-- 3. Perfil automático al registrarse en Supabase Auth
--    Si ya existe un perfil con ese email sin cuenta vinculada, lo vincula.
--    Si no, crea uno nuevo SIEMPRE como 'user' con 0 latidos.
-- -----------------------------------------------------------------------------
create or replace function public.crear_perfil_usuario()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
  v_email text := lower(trim(new.email));
begin
  update public.users set auth_id = new.id
   where id = (select min(id) from public.users
                where lower(trim(email)) = v_email and auth_id is null)
  returning id into v_id;

  if v_id is null then
    insert into public.users (auth_id, email, name, role, latidos, steps_today, racha, daily_goal, weekly_steps)
    values (new.id, v_email,
            coalesce(nullif(trim(new.raw_user_meta_data->>'name'), ''), split_part(v_email, '@', 1)),
            'user', 0, 0, 0, 10000, '[0,0,0,0,0,0,0]')
    returning id into v_id;
  end if;

  if not exists (select 1 from public.preferences where user_id = v_id) then
    insert into public.preferences (user_id, theme, language, currency)
    values (v_id, 'light', 'es', 'EUR');
  end if;

  return new;
end;
$$;

drop trigger if exists al_crear_usuario_auth on auth.users;
create trigger al_crear_usuario_auth
  after insert on auth.users
  for each row execute function public.crear_perfil_usuario();

-- -----------------------------------------------------------------------------
-- 4. Migrar a Supabase Auth los usuarios que ya tienen contraseña.
--    La contraseña se guarda cifrada (bcrypt) y pueden entrar con la misma.
--    El trigger de arriba vincula cada cuenta con su perfil por email.
-- -----------------------------------------------------------------------------
do $$
declare
  r record;
  v_uid uuid;
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'users' and column_name = 'password') then
    return;
  end if;

  for r in execute $q$
    select distinct on (lower(trim(email))) lower(trim(email)) as email, password
      from public.users
     where auth_id is null and coalesce(password, '') <> '' and coalesce(trim(email), '') <> ''
     order by lower(trim(email)), id
  $q$
  loop
    select id into v_uid from auth.users where lower(email) = r.email;
    if v_uid is null then
      v_uid := gen_random_uuid();
      insert into auth.users (
        instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
        confirmation_token, email_change, email_change_token_new, recovery_token
      ) values (
        '00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated', r.email,
        extensions.crypt(r.password, extensions.gen_salt('bf')), now(),
        '{"provider":"email","providers":["email"]}', '{}', now(), now(),
        '', '', '', ''
      );
      insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      values (gen_random_uuid(), v_uid, v_uid::text,
              jsonb_build_object('sub', v_uid::text, 'email', r.email, 'email_verified', true),
              'email', now(), now(), now());
    else
      update public.users set auth_id = v_uid
       where id = (select min(id) from public.users where lower(trim(email)) = r.email and auth_id is null)
         and not exists (select 1 from public.users where auth_id = v_uid);
    end if;
  end loop;
end;
$$;

-- Adiós a las contraseñas en texto plano.
alter table public.users drop column if exists password;

-- -----------------------------------------------------------------------------
-- 5. Proteger columnas sensibles de users (rol, saldo, comercio...)
--    Las funciones del servidor (security definer) sí pueden cambiarlas.
-- -----------------------------------------------------------------------------
create or replace function public.proteger_users()
returns trigger language plpgsql security invoker set search_path = public as $$
declare
  v_rol text;
begin
  -- Solo se vigilan las peticiones que llegan desde la app. Las funciones del
  -- servidor (security definer) y el panel de Supabase corren como otro rol.
  if current_user not in ('anon', 'authenticated') then
    return coalesce(new, old);
  end if;

  v_rol := public.mi_rol();

  if tg_op = 'DELETE' then
    if v_rol not in ('admin', 'superadmin') then
      raise exception 'Solo un administrador puede eliminar usuarios';
    end if;
    if old.role = 'superadmin' and v_rol <> 'superadmin' then
      raise exception 'Solo un SuperAdministrador puede eliminar a otro SuperAdministrador';
    end if;
    return old;
  end if;

  if new.id is distinct from old.id or new.auth_id is distinct from old.auth_id then
    raise exception 'No se puede cambiar el identificador de la cuenta';
  end if;

  if v_rol in ('admin', 'superadmin') then
    if v_rol <> 'superadmin' then
      if old.role = 'superadmin' then
        raise exception 'Los administradores no pueden modificar a un SuperAdministrador';
      end if;
      if new.role is distinct from old.role and new.role in ('admin', 'superadmin') then
        raise exception 'Solo un SuperAdministrador puede otorgar roles de Administrador';
      end if;
    end if;
    return new;
  end if;

  -- Usuario normal o comercio: solo puede cambiar datos de su propio perfil
  if new.role is distinct from old.role
     or new.latidos is distinct from old.latidos
     or new.comercio_id is distinct from old.comercio_id
     or new.steps_today is distinct from old.steps_today
     or new.email is distinct from old.email then
    raise exception 'No tienes permiso para cambiar ese dato';
  end if;
  return new;
end;
$$;

drop trigger if exists proteger_users on public.users;
create trigger proteger_users
  before update or delete on public.users
  for each row execute function public.proteger_users();

-- -----------------------------------------------------------------------------
-- 6. RLS en todas las tablas
-- -----------------------------------------------------------------------------
alter table public.users            enable row level security;
alter table public.preferences      enable row level security;
alter table public.routes           enable row level security;
alter table public.activity         enable row level security;
alter table public.transactions     enable row level security;
alter table public.comercios        enable row level security;
alter table public.ajustes_latidos  enable row level security;

-- Borrar políticas antiguas (por si había alguna abierta tipo "allow all")
do $$
declare p record;
begin
  for p in select schemaname, tablename, policyname from pg_policies
            where schemaname = 'public'
              and tablename in ('users','preferences','routes','activity','transactions','comercios','ajustes_latidos')
  loop
    execute format('drop policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
  end loop;
end;
$$;

-- users: cada uno ve y edita su perfil; los admins, todos. Nadie inserta desde
-- la app (lo hace el trigger de registro).
create policy users_select on public.users for select to authenticated
  using (auth_id = auth.uid() or public.es_admin());
create policy users_update on public.users for update to authenticated
  using (auth_id = auth.uid() or public.es_admin())
  with check (auth_id = auth.uid() or public.es_admin());
create policy users_delete on public.users for delete to authenticated
  using (public.es_admin());

-- preferences: las propias
create policy prefs_all on public.preferences for all to authenticated
  using (user_id = public.mi_usuario_id() or public.es_admin())
  with check (user_id = public.mi_usuario_id() or public.es_admin());

-- routes: las propias + las recomendadas (de admins o sin dueño), visibles para todos
create policy routes_select on public.routes for select to anon, authenticated
  using (user_id is null or user_id = 0 or public.es_admin_id(user_id)
         or user_id = public.mi_usuario_id() or public.es_admin());
create policy routes_insert on public.routes for insert to authenticated
  with check (user_id = public.mi_usuario_id() or public.es_admin());
create policy routes_update on public.routes for update to authenticated
  using (user_id = public.mi_usuario_id() or public.es_admin())
  with check (user_id = public.mi_usuario_id() or public.es_admin());
create policy routes_delete on public.routes for delete to authenticated
  using (user_id = public.mi_usuario_id() or public.es_admin());

-- activity: solo lectura; se escribe con registrar_pasos()
create policy activity_select on public.activity for select to authenticated
  using (user_id = public.mi_usuario_id() or public.es_admin());
create policy activity_delete on public.activity for delete to authenticated
  using (public.es_admin());

-- transactions: el cliente ve las suyas, el comercio las de su tienda, el admin todas.
-- Se crean, cancelan y canjean solo con funciones del servidor.
create policy tx_select on public.transactions for select to authenticated
  using (
    user_id = public.mi_usuario_id()
    or public.es_admin()
    or (public.mi_comercio_id() is not null and (
          comercio_id = public.mi_comercio_id()
          or (comercio_id is null and comercio_nombre = (select c.nombre from public.comercios c where c.id = public.mi_comercio_id()))
       ))
  );
create policy tx_delete on public.transactions for delete to authenticated
  using (public.es_admin());

-- comercios: cualquiera los ve; el admin los gestiona; cada comercio edita el suyo
create policy comercios_select on public.comercios for select to anon, authenticated
  using (true);
create policy comercios_insert on public.comercios for insert to authenticated
  with check (public.es_admin());
create policy comercios_update on public.comercios for update to authenticated
  using (public.es_admin() or id = public.mi_comercio_id())
  with check (public.es_admin() or id = public.mi_comercio_id());
create policy comercios_delete on public.comercios for delete to authenticated
  using (public.es_admin());

-- ajustes: solo lectura
create policy ajustes_select on public.ajustes_latidos for select to anon, authenticated
  using (true);

-- Sin sesión (anon) no se puede tocar nada salvo leer comercios y rutas recomendadas
revoke insert, update, delete on all tables in schema public from anon;

-- -----------------------------------------------------------------------------
-- 7. Pasos y latidos calculados en el servidor
--    La app solo envía "hoy llevo N pasos". El servidor:
--      - solo suma la diferencia con lo último guardado (nunca resta ni repite),
--      - recorta si llegan más pasos de los posibles en ese tiempo,
--      - recorta al máximo diario,
--      - suma 1 latido por cada 100 pasos nuevos.
-- -----------------------------------------------------------------------------
create or replace function public.registrar_pasos(p_pasos_hoy int)
returns json
language plpgsql security definer set search_path = public as $$
declare
  a         public.ajustes_latidos;
  v_uid     bigint := public.mi_usuario_id();
  v_hoy     date := public.hoy_latidos();
  v_act     public.activity;
  v_previos int := 0;
  v_desde   timestamptz;
  v_max     int;
  v_nuevos  int;
  v_latidos int;
  v_saldo   int;
begin
  if v_uid is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into a from public.ajustes_latidos where id = 1;

  -- Una sola petición a la vez por usuario
  perform 1 from public.users where id = v_uid for update;

  select * into v_act from public.activity
   where user_id = v_uid and fecha::date = v_hoy
   order by id desc limit 1;

  if found then
    v_previos := coalesce(v_act.pasos, 0);
    v_desde   := coalesce(v_act.actualizado_at, now() - interval '1 minute');
  else
    v_desde   := greatest((v_hoy::timestamp at time zone a.zona_horaria), now() - interval '24 hours');
  end if;

  -- Pasos máximos posibles desde la última actualización
  v_max := v_previos + ceil(extract(epoch from (now() - v_desde)) / 60.0 * a.max_pasos_por_minuto)::int;
  v_nuevos := least(greatest(coalesce(p_pasos_hoy, 0), v_previos), v_max, a.max_pasos_dia);
  v_nuevos := greatest(v_nuevos, v_previos);

  v_latidos := (v_nuevos / a.pasos_por_latido) - (v_previos / a.pasos_por_latido);

  if v_act.id is not null then
    update public.activity
       set pasos = v_nuevos,
           latidos_ganados = coalesce(latidos_ganados, 0) + v_latidos,
           actualizado_at = now()
     where id = v_act.id;
  else
    insert into public.activity (user_id, fecha, pasos, latidos_ganados, actualizado_at)
    values (v_uid, v_hoy, v_nuevos, v_latidos, now());
  end if;

  update public.users
     set latidos = coalesce(latidos, 0) + v_latidos,
         steps_today = v_nuevos
   where id = v_uid
  returning latidos into v_saldo;

  return json_build_object(
    'pasos', v_nuevos,
    'latidos', v_saldo,
    'latidos_sumados', v_latidos,
    'fecha', v_hoy
  );
end;
$$;

-- Al empezar un día nuevo, el contador de pasos de hoy vuelve a 0
create or replace function public.reiniciar_pasos_si_nuevo_dia()
returns void language plpgsql security definer set search_path = public as $$
declare v_uid bigint := public.mi_usuario_id();
begin
  if v_uid is null then return; end if;
  update public.users u set steps_today = coalesce((
      select a.pasos from public.activity a
       where a.user_id = v_uid and a.fecha::date = public.hoy_latidos()
       order by a.id desc limit 1), 0)
   where u.id = v_uid;
end;
$$;

-- -----------------------------------------------------------------------------
-- 8. Bonos: crear (descuenta latidos), cancelar/caducar (devuelve) y canjear
-- -----------------------------------------------------------------------------
create or replace function public.crear_bono(p_comercio_id bigint, p_coste int)
returns public.transactions
language plpgsql security definer set search_path = public as $$
declare
  v_uid   bigint := public.mi_usuario_id();
  v_com   public.comercios;
  v_bonos jsonb := '[]'::jsonb;
  v_bono  jsonb;
  v_desc  numeric;
  v_tx    public.transactions;
  v_token uuid := gen_random_uuid();
begin
  if v_uid is null then raise exception 'NO_AUTENTICADO'; end if;
  if p_coste is null or p_coste <= 0 then raise exception 'COSTE_INVALIDO'; end if;

  select * into v_com from public.comercios where id = p_comercio_id;
  if not found then raise exception 'COMERCIO_NO_ENCONTRADO'; end if;

  begin
    v_bonos := coalesce(to_jsonb(v_com.bonos), '[]'::jsonb);
    if jsonb_typeof(v_bonos) = 'string' then v_bonos := (v_bonos #>> '{}')::jsonb; end if;
  exception when others then v_bonos := '[]'::jsonb;
  end;
  if jsonb_typeof(v_bonos) <> 'array' then v_bonos := '[]'::jsonb; end if;

  -- El coste tiene que ser el de un bono real del comercio (o el general)
  select b into v_bono from jsonb_array_elements(v_bonos) b
   where (b->>'coste') ~ '^\d+$' and (b->>'coste')::int = p_coste limit 1;
  if v_bono is null and p_coste <> coalesce(v_com.latidos_necesarios, 200) then
    raise exception 'BONO_NO_VALIDO';
  end if;

  v_desc := coalesce(
    case when (v_bono->>'descuento') ~ '^\d+(\.\d+)?$' then (v_bono->>'descuento')::numeric end,
    nullif(v_com.descuento, 0),
    greatest(1, round(p_coste / 100.0))
  );

  -- Un solo bono activo por usuario
  if exists (select 1 from public.transactions
              where user_id = v_uid and canjeado_at is null and importe_compra is null
                and coalesce(latidos_usados, 0) > 0 and expires_at > now()) then
    raise exception 'BONO_ACTIVO';
  end if;

  update public.users set latidos = latidos - p_coste
   where id = v_uid and coalesce(latidos, 0) >= p_coste;
  if not found then raise exception 'LATIDOS_INSUFICIENTES'; end if;

  insert into public.transactions (
    user_id, comercio_id, comercio_nombre, comercio_emoji, code, qr_token,
    latidos_usados, descuento, importe_compra, expires_at, fecha
  ) values (
    v_uid, v_com.id, v_com.nombre, coalesce(v_com.emoji, '🏪'), v_token::text, v_token,
    p_coste, v_desc, null, now() + interval '10 minutes', now()
  ) returning * into v_tx;

  return v_tx;
end;
$$;

-- Cancela un bono sin canjear y devuelve los latidos. Puede hacerlo el dueño del
-- bono, el comercio del bono o un admin.
create or replace function public.cancelar_bono(p_tx_id bigint)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid  bigint := public.mi_usuario_id();
  v_tx   public.transactions;
  v_dev  int;
  v_saldo int;
begin
  if v_uid is null then raise exception 'NO_AUTENTICADO'; end if;

  select * into v_tx from public.transactions where id = p_tx_id for update;
  if not found then raise exception 'BONO_NO_ENCONTRADO'; end if;

  if not (coalesce(v_tx.user_id = v_uid, false)
          or public.es_admin()
          or coalesce(v_tx.comercio_id = public.mi_comercio_id(), false)) then
    raise exception 'SIN_PERMISO';
  end if;

  if v_tx.canjeado_at is not null or coalesce(v_tx.importe_compra, 0) > 0 then
    raise exception 'BONO_YA_CANJEADO';
  end if;

  v_dev := coalesce(v_tx.latidos_usados, 0);
  update public.transactions
     set importe_compra = 0, latidos_usados = 0, descuento = 0
   where id = v_tx.id;

  if v_dev > 0 and v_tx.user_id is not null then
    update public.users set latidos = coalesce(latidos, 0) + v_dev
     where id = v_tx.user_id returning latidos into v_saldo;
  end if;

  return json_build_object('id', v_tx.id, 'devueltos', v_dev, 'latidos_cliente', v_saldo);
end;
$$;

-- Devuelve los latidos de mis bonos caducados que nadie canjeó
create or replace function public.devolver_bonos_caducados()
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_uid bigint := public.mi_usuario_id();
  v_total int := 0;
begin
  if v_uid is null then return 0; end if;
  with caducados as (
    select id, latidos_usados from public.transactions
     where user_id = v_uid and canjeado_at is null and importe_compra is null
       and coalesce(latidos_usados, 0) > 0 and expires_at <= now()
     for update
  ), cancelados as (
    update public.transactions t
       set importe_compra = 0, latidos_usados = 0, descuento = 0
      from caducados c
     where t.id = c.id
    returning c.latidos_usados as devueltos
  )
  select coalesce(sum(devueltos), 0) into v_total from cancelados;

  if v_total > 0 then
    update public.users set latidos = coalesce(latidos, 0) + v_total where id = v_uid;
  end if;
  return v_total;
end;
$$;

-- Canje por QR: ahora comprueba que quien canjea es ese comercio (o un admin)
create or replace function public.canjear_qr(
  p_token       uuid,
  p_comercio_id bigint,
  p_user_id     bigint,
  p_importe     numeric
)
returns public.transactions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tx public.transactions;
begin
  if auth.uid() is null then
    raise exception 'NO_AUTENTICADO';
  end if;
  if not (public.es_admin() or coalesce(public.mi_comercio_id() = p_comercio_id, false)) then
    raise exception 'QR_OTRO_COMERCIO';
  end if;
  if p_token is null or p_comercio_id is null or p_user_id is null then
    raise exception 'QR_INCOMPLETO';
  end if;
  if p_importe is null or p_importe <= 0 then
    raise exception 'IMPORTE_INVALIDO';
  end if;

  update public.transactions
     set importe_compra = p_importe,
         canjeado_at    = now()
   where qr_token    = p_token
     and comercio_id = p_comercio_id
     and user_id     = p_user_id
     and canjeado_at is null
     and importe_compra is null
     and coalesce(latidos_usados, 0) > 0
     and expires_at > now()
  returning * into v_tx;

  if found then
    return v_tx;
  end if;

  select * into v_tx from public.transactions where qr_token = p_token;

  if not found then
    raise exception 'QR_NO_ENCONTRADO';
  elsif v_tx.user_id <> p_user_id then
    raise exception 'QR_USUARIO_NO_COINCIDE';
  elsif v_tx.comercio_id is distinct from p_comercio_id then
    raise exception 'QR_OTRO_COMERCIO';
  elsif v_tx.canjeado_at is not null or coalesce(v_tx.importe_compra, 0) > 0 then
    raise exception 'QR_YA_CANJEADO';
  elsif coalesce(v_tx.latidos_usados, 0) = 0 or v_tx.importe_compra is not null then
    raise exception 'QR_CANCELADO';
  elsif v_tx.expires_at is null or v_tx.expires_at <= now() then
    raise exception 'QR_CADUCADO';
  else
    raise exception 'QR_NO_VALIDO';
  end if;
end;
$$;

-- Rutas recomendadas: las creadas por admins o sin dueño
create or replace function public.rutas_recomendadas()
returns setof public.routes
language sql stable security definer set search_path = public as $$
  select r.* from public.routes r
   where r.user_id is null or r.user_id = 0 or public.es_admin_id(r.user_id)
   order by r.id desc
$$;

-- -----------------------------------------------------------------------------
-- 9. Admin: eliminar un usuario por completo (también su cuenta de acceso)
-- -----------------------------------------------------------------------------
create or replace function public.admin_eliminar_usuario(p_id bigint)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_obj public.users;
begin
  if not public.es_admin() then raise exception 'SIN_PERMISO'; end if;
  select * into v_obj from public.users where id = p_id;
  if not found then raise exception 'USUARIO_NO_ENCONTRADO'; end if;
  if v_obj.role = 'superadmin' and public.mi_rol() <> 'superadmin' then
    raise exception 'Solo un SuperAdministrador puede eliminar a otro SuperAdministrador';
  end if;
  if v_obj.id = public.mi_usuario_id() then
    raise exception 'No puedes eliminar tu propia cuenta';
  end if;

  delete from public.preferences  where user_id = p_id;
  delete from public.routes       where user_id = p_id;
  delete from public.transactions where user_id = p_id;
  delete from public.activity     where user_id = p_id;
  delete from public.users        where id = p_id;
  if v_obj.auth_id is not null then
    delete from auth.users where id = v_obj.auth_id;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- 10. Permisos de las funciones: solo usuarios con sesión iniciada
-- -----------------------------------------------------------------------------
revoke all on function public.registrar_pasos(int)                            from public, anon;
revoke all on function public.reiniciar_pasos_si_nuevo_dia()                  from public, anon;
revoke all on function public.crear_bono(bigint, int)                         from public, anon;
revoke all on function public.cancelar_bono(bigint)                           from public, anon;
revoke all on function public.devolver_bonos_caducados()                      from public, anon;
revoke all on function public.canjear_qr(uuid, bigint, bigint, numeric)       from public, anon;
revoke all on function public.admin_eliminar_usuario(bigint)                  from public, anon;
revoke all on function public.crear_perfil_usuario()                          from public, anon, authenticated;
revoke all on function public.proteger_users()                                from public, anon, authenticated;

grant execute on function public.registrar_pasos(int)                      to authenticated;
grant execute on function public.reiniciar_pasos_si_nuevo_dia()            to authenticated;
grant execute on function public.crear_bono(bigint, int)                   to authenticated;
grant execute on function public.cancelar_bono(bigint)                     to authenticated;
grant execute on function public.devolver_bonos_caducados()                to authenticated;
grant execute on function public.canjear_qr(uuid, bigint, bigint, numeric) to authenticated;
grant execute on function public.rutas_recomendadas()                      to anon, authenticated;
grant execute on function public.admin_eliminar_usuario(bigint)            to authenticated;

commit;

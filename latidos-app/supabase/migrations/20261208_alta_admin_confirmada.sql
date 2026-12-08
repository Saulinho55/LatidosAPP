-- =============================================================================
-- Altas desde el panel de administración: cuenta ya confirmada y SIN correo
-- =============================================================================
-- Ejecutar UNA vez en Supabase > SQL Editor, después de 20261205_seguridad.sql.
--
-- Problema que resuelve: el panel creaba las cuentas con signUp(), así que
-- Supabase enviaba un correo de confirmación a cada cuenta de prueba (muchas con
-- correos que no existen) y los rebotes ponían en riesgo el envío de correos.
--
-- Ahora el panel llama a public.admin_crear_usuario(): crea la cuenta en
-- Supabase Auth con el correo ya confirmado y no se envía ningún correo. El
-- trigger al_crear_usuario_auth (de 20261205_seguridad.sql) crea el perfil en
-- public.users como 'user' con 0 latidos; después el panel ajusta rol, comercio
-- y saldo con las mismas reglas de siempre.
--
-- No hace falta ninguna clave secreta: la función corre en la base de datos y
-- solo la puede usar un admin con sesión iniciada.
-- =============================================================================

begin;

create extension if not exists pgcrypto with schema extensions;

create or replace function public.admin_crear_usuario(p_email text, p_password text, p_nombre text default null)
returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_uid uuid := gen_random_uuid();
  v_id bigint;
begin
  if not public.es_admin() then
    raise exception 'SIN_PERMISO';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'El correo no es válido';
  end if;
  if length(coalesce(p_password, '')) < 7 then
    raise exception 'La contraseña debe tener al menos 7 caracteres.';
  end if;
  if exists (select 1 from auth.users where lower(email) = v_email) then
    raise exception 'Ya existe una cuenta con ese correo.';
  end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, email_change, email_change_token_new, recovery_token
  ) values (
    '00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}',
    jsonb_build_object('name', coalesce(nullif(trim(p_nombre), ''), split_part(v_email, '@', 1))),
    now(), now(),
    '', '', '', ''
  );

  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_uid, v_uid::text,
          jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true),
          'email', null, now(), now());

  -- El trigger ya ha creado (o vinculado) el perfil
  select id into v_id from public.users where auth_id = v_uid;
  if v_id is null then
    raise exception 'La cuenta se creó pero no se encontró su perfil.';
  end if;
  return v_id;
end;
$$;

revoke all on function public.admin_crear_usuario(text, text, text) from public, anon;
grant execute on function public.admin_crear_usuario(text, text, text) to authenticated;

commit;

-- -----------------------------------------------------------------------------
-- OPCIONAL (revisar antes de ejecutar): ver las cuentas que siguen sin
-- confirmar. Son las que provocan reenvíos y rebotes.
--
--   select id, email, created_at from auth.users
--    where email_confirmed_at is null order by created_at desc;
--
-- Para dar por confirmada una cuenta concreta de prueba (no envía correo):
--
--   update auth.users set email_confirmed_at = now()
--    where email = 'cuenta-de-prueba@ejemplo.com' and email_confirmed_at is null;
-- -----------------------------------------------------------------------------

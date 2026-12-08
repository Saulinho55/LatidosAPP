-- ════════════════════════════════════════════════════════════════════════
-- Redes sociales de los comercios
-- Cada comercio puede guardar su web y sus redes (Facebook, X, Instagram,
-- WhatsApp, TikTok y un enlace libre «otros») en una columna jsonb:
--   { "web": "https://…", "instagram": "https://www.instagram.com/…", … }
--
-- Seguridad:
--   · No hace falta tocar las políticas RLS: comercios_select ya deja leer a
--     todos y comercios_update solo deja editar al admin o al propio comercio
--     (20261205_seguridad.sql). La columna nueva hereda esas reglas.
--   · La base de datos valida cada enlace con una restricción CHECK, así que
--     aunque alguien salte la app no puede guardar «javascript:…», claves
--     inventadas ni enlaces de otro dominio en una red concreta.
--
-- El precio en texto («Consultar en tienda») NO necesita SQL: el catálogo se
-- guarda como JSON en comercios.productos y basta con el campo precioTexto.
--
-- Ejecutar una vez en el SQL Editor de Supabase. Se puede repetir sin problema.
-- ════════════════════════════════════════════════════════════════════════

-- 1. Columna (vacía por defecto)
alter table public.comercios
  add column if not exists redes jsonb not null default '{}'::jsonb;

-- 2. Función que valida el contenido de la columna
create or replace function public.redes_validas(r jsonb)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
declare
  k text;
  v jsonb;
  s text;
begin
  if r is null then
    return true;
  end if;
  if jsonb_typeof(r) <> 'object' then
    return false;
  end if;

  for k, v in select key, value from jsonb_each(r) loop
    if jsonb_typeof(v) <> 'string' then
      return false;
    end if;
    s := v #>> '{}';

    -- Longitud razonable y sin espacios ni caracteres de HTML
    if length(s) > 300 or s ~ '[[:space:]<>"]' then
      return false;
    end if;

    if k in ('web', 'otros') then
      if s !~* '^https?://[a-z0-9.-]+\.[a-z0-9-]{2,}(:[0-9]{1,5})?([/?#].*)?$' then return false; end if;
    elsif k = 'facebook' then
      if s !~* '^https://([a-z0-9-]+\.)?(facebook\.com|fb\.com|fb\.me)/.+$' then return false; end if;
    elsif k = 'x' then
      if s !~* '^https://(www\.|mobile\.)?(x\.com|twitter\.com)/.+$' then return false; end if;
    elsif k = 'instagram' then
      if s !~* '^https://(www\.)?(instagram\.com|instagr\.am)/.+$' then return false; end if;
    elsif k = 'tiktok' then
      if s !~* '^https://(www\.|m\.|vm\.)?tiktok\.com/.+$' then return false; end if;
    elsif k = 'whatsapp' then
      if s !~* '^https://(wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com|(www\.)?whatsapp\.com)/.+$' then return false; end if;
    else
      return false; -- clave no permitida
    end if;
  end loop;

  return true;
end;
$$;

-- 3. Restricción en la tabla
alter table public.comercios drop constraint if exists comercios_redes_validas;
alter table public.comercios
  add constraint comercios_redes_validas check (public.redes_validas(redes));

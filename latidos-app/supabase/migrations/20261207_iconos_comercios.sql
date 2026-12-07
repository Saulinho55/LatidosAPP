-- ════════════════════════════════════════════════════════════════════════
-- Iconos de comercios
-- Permite que cada comercio tenga una imagen propia (logo) además del emoji
-- con color de fondo. Las imágenes se guardan en Supabase Storage, en el
-- bucket público «icons».
-- Ejecutar una vez en el SQL Editor de Supabase.
-- ════════════════════════════════════════════════════════════════════════

-- 1. Columna con la URL pública del icono (null = usar emoji + color)
alter table public.comercios
  add column if not exists icono_url text;

-- 2. Bucket público para los iconos (lectura abierta, máx. 1 MB, solo imágenes)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('icons', 'icons', true, 1048576,
        array['image/png','image/jpeg','image/webp','image/svg+xml','image/gif'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 3. Reglas: cualquiera puede ver los iconos; solo un admin sube, cambia o borra
drop policy if exists icons_select on storage.objects;
create policy icons_select on storage.objects for select to anon, authenticated
  using (bucket_id = 'icons');

drop policy if exists icons_insert on storage.objects;
create policy icons_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'icons' and public.es_admin());

drop policy if exists icons_update on storage.objects;
create policy icons_update on storage.objects for update to authenticated
  using (bucket_id = 'icons' and public.es_admin())
  with check (bucket_id = 'icons' and public.es_admin());

drop policy if exists icons_delete on storage.objects;
create policy icons_delete on storage.objects for delete to authenticated
  using (bucket_id = 'icons' and public.es_admin());

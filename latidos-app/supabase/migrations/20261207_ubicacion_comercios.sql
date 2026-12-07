-- ════════════════════════════════════════════════════════════════════════
-- Ubicación de comercios más flexible
-- La dirección y las coordenadas pasan a ser opcionales y se puede guardar
-- un enlace de Google Maps. El comercio puede darse de alta con cualquiera
-- de las tres cosas (la app exige al menos una).
-- Ejecutar una vez en el SQL Editor de Supabase. Se puede repetir sin problema.
-- ════════════════════════════════════════════════════════════════════════

alter table public.comercios add column if not exists maps_url text;

alter table public.comercios alter column lat drop not null;
alter table public.comercios alter column lon drop not null;
alter table public.comercios alter column direccion drop not null;

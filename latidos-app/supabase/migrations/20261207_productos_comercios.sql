-- ════════════════════════════════════════════════════════════════════════
-- Catálogo de productos de cada comercio guardado en la base de datos
-- Hasta ahora el catálogo solo se guardaba en el navegador del comercio, así
-- que los vecinos no lo veían. Con esta columna se comparte con todos.
-- Ejecutar una vez en el SQL Editor de Supabase. Se puede repetir sin problema.
-- ════════════════════════════════════════════════════════════════════════

alter table public.comercios add column if not exists productos text;

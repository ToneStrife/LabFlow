-- Deshace 20261128140000_paneles.sql (borra todos los paneles).
DROP FUNCTION IF EXISTS public.save_panel(jsonb);
DROP TABLE IF EXISTS public.panel_reagents CASCADE;
DROP TABLE IF EXISTS public.panel_rows CASCADE;
DROP TABLE IF EXISTS public.panel_mixes CASCADE;
DROP TABLE IF EXISTS public.panels CASCADE;
DROP FUNCTION IF EXISTS public._panel_visible(uuid);

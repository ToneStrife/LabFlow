-- Deshace 20261128100000_anticuerpos_inventario.sql (borra los datos de anticuerpos).
DROP TABLE IF EXISTS public.ab_vials CASCADE;
DROP TABLE IF EXISTS public.ab_marker_aliases CASCADE;
DROP TABLE IF EXISTS public.ab_products CASCADE;
DROP TABLE IF EXISTS public.detector_fluorochromes CASCADE;
DROP TABLE IF EXISTS public.fluorochrome_aliases CASCADE;
DROP TABLE IF EXISTS public.fluorochromes CASCADE;
DROP TABLE IF EXISTS public.cytometer_detectors CASCADE;
DROP TABLE IF EXISTS public.cytometers CASCADE;
DROP FUNCTION IF EXISTS public.ab_vials_before_write();
DROP FUNCTION IF EXISTS public.ab_vials_unseed();
DROP FUNCTION IF EXISTS public.ab_fluorochrome_id(text);
DROP FUNCTION IF EXISTS public.ab_touch_updated_at();
DROP FUNCTION IF EXISTS public.ab_norm(text);
DELETE FROM public.role_permissions WHERE permission_key IN ('antibodies.view','antibodies.manage','panels.manage');
DELETE FROM public.user_permissions WHERE permission_key IN ('antibodies.view','antibodies.manage','panels.manage');
DELETE FROM public.permissions WHERE key IN ('antibodies.view','antibodies.manage','panels.manage');

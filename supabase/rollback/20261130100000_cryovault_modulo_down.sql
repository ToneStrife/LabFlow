-- Vuelta atrás de 20261130100000_cryovault_modulo.sql
-- =================================================================
-- BORRA LAS TABLAS cv_* Y TODO SU CONTENIDO. Antes de lanzarlo con datos
-- importados, comprueba que CryoVault (su proyecto original) sigue intacto: es
-- la copia de seguridad natural mientras dure la convivencia.

-- Que el módulo deje de aparecer en cualquier lab.
UPDATE public.labs SET features = array_remove(features, 'cryovault')
 WHERE 'cryovault' = ANY (features);

DROP TABLE IF EXISTS public.cv_audit_logs CASCADE;
DROP TABLE IF EXISTS public.cv_sample_movements CASCADE;
DROP TABLE IF EXISTS public.cv_samples CASCADE;
DROP TABLE IF EXISTS public.cv_boxes CASCADE;
DROP TABLE IF EXISTS public.cv_rack_zones CASCADE;
DROP TABLE IF EXISTS public.cv_racks CASCADE;
DROP TABLE IF EXISTS public.cv_freezer_zones CASCADE;
DROP TABLE IF EXISTS public.cv_freezers CASCADE;
DROP TABLE IF EXISTS public.cv_settings CASCADE;

DROP FUNCTION IF EXISTS public.cv_return_box(uuid);
DROP FUNCTION IF EXISTS public.cv_checkout_box(uuid);
DROP FUNCTION IF EXISTS public.cv_checkout_samples(uuid[]);
DROP FUNCTION IF EXISTS public.cv_return_sample(uuid, integer, integer);
DROP FUNCTION IF EXISTS public.cv_remove_sample_from_box(uuid);
DROP FUNCTION IF EXISTS public.cv_move_sample(uuid, integer, integer);
DROP FUNCTION IF EXISTS public.cv_place_sample(uuid, uuid, integer, integer, text);
DROP FUNCTION IF EXISTS public.cv_log_sample_movement(uuid, uuid, uuid, text, text, text);
DROP FUNCTION IF EXISTS public.cv_assert_cell_free(uuid, integer, integer, uuid);
DROP FUNCTION IF EXISTS public.cv_position_label(integer, integer);
DROP FUNCTION IF EXISTS public.cv_log_audit_event();
DROP FUNCTION IF EXISTS public.cv_sync_box_occupancy_on_box_resize();
DROP FUNCTION IF EXISTS public.cv_sync_box_occupancy_from_samples();
DROP FUNCTION IF EXISTS public.cv_recalculate_box_occupancy(uuid);
DROP FUNCTION IF EXISTS public.cv_settings_lab();
DROP FUNCTION IF EXISTS public.cv_samples_lab();
DROP FUNCTION IF EXISTS public.cv_boxes_lab();
DROP FUNCTION IF EXISTS public.cv_racks_lab();
DROP FUNCTION IF EXISTS public.cv_freezers_lab();
DROP FUNCTION IF EXISTS public.cv_lab_inmutable();
DROP FUNCTION IF EXISTS public.cv_set_updated_at();
DROP FUNCTION IF EXISTS public.cv_can(text, uuid);
DROP FUNCTION IF EXISTS public.cv_sample_lab(uuid);
DROP FUNCTION IF EXISTS public.cv_box_lab(uuid);
DROP FUNCTION IF EXISTS public.cv_rack_freezer(uuid);
DROP FUNCTION IF EXISTS public.cv_rack_lab(uuid);
DROP FUNCTION IF EXISTS public.cv_freezer_lab(uuid);

DELETE FROM public.user_permissions WHERE permission_key LIKE 'cryovault.%';
DELETE FROM public.role_permissions WHERE permission_key LIKE 'cryovault.%';
DELETE FROM public.permissions      WHERE key            LIKE 'cryovault.%';

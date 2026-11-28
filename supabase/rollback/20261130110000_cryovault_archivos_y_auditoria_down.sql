-- Vuelta atrás de 20261130110000_cryovault_archivos_y_auditoria.sql
-- Las imágenes subidas al bucket se pierden si se borra; Supabase no deja
-- borrar un bucket con archivos desde SQL, así que se vacía antes desde el panel
-- (Storage) si hace falta.
DROP POLICY IF EXISTS cryovault_objects_select ON storage.objects;
DROP POLICY IF EXISTS cryovault_objects_insert ON storage.objects;
DROP POLICY IF EXISTS cryovault_objects_update ON storage.objects;
DROP POLICY IF EXISTS cryovault_objects_delete ON storage.objects;
DELETE FROM storage.buckets WHERE id = 'cryovault';
DROP FUNCTION IF EXISTS public.cv_object_lab(text);
DROP FUNCTION IF EXISTS public.cv_log_operation(text, uuid, text, jsonb);

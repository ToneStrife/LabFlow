-- CryoVault: imágenes y registro de importaciones/exportaciones
-- =================================================================
-- Completa 20261130100000_cryovault_modulo.sql con dos cosas que la interfaz
-- necesita y que no caben en las políticas de las tablas:
--
-- 1) cv_log_operation: anotar en la auditoría del módulo que alguien ha
--    importado o exportado una caja. El navegador no escribe directamente en
--    cv_audit_logs (si pudiera, podría falsificar autor y lab); llama a esta
--    función, que pone el usuario y el lab por su cuenta y comprueba permisos.
--
-- 2) Bucket `cryovault` para las imágenes de congeladores, racks y cajas.
--    Lectura pública por URL (son fotos de equipos, sin datos de personas);
--    subir, cambiar o borrar exige permiso sobre el lab de la entidad a la que
--    pertenece la imagen (ruta: freezers|racks|boxes/<uuid>.<ext>).
--
-- Vuelta atrás: supabase/rollback/20261130110000_cryovault_archivos_y_auditoria_down.sql

-- ------------------------------------------------------------------
-- 1) Registro de operaciones
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cv_log_operation(
  p_entity_type text, p_entity_id uuid, p_operation text, p_details jsonb DEFAULT '{}'::jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_lab uuid;
  v_permiso text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;
  IF p_operation NOT IN ('box_import', 'box_export', 'lab_import', 'lab_export') THEN
    RAISE EXCEPTION 'Operación no válida';
  END IF;
  IF p_entity_type NOT IN ('box', 'settings') THEN
    RAISE EXCEPTION 'Entidad no válida';
  END IF;

  v_lab := CASE p_entity_type
    WHEN 'box'      THEN public.cv_box_lab(p_entity_id)
    ELSE (SELECT lab_id FROM public.cv_settings WHERE id = p_entity_id)
  END;
  IF v_lab IS NULL THEN RAISE EXCEPTION 'No encontrado'; END IF;

  -- Exportar basta con poder ver; importar cambia datos.
  v_permiso := CASE WHEN p_operation IN ('box_export', 'lab_export')
                    THEN 'cryovault.view' ELSE 'cryovault.manage' END;
  IF NOT public.cv_can(v_permiso, v_lab) THEN RAISE EXCEPTION 'Sin permiso'; END IF;

  INSERT INTO public.cv_audit_logs (lab_id, user_id, entity_type, entity_id, action, old_values, new_values)
  VALUES (v_lab, auth.uid(), p_entity_type, p_entity_id, 'update', NULL,
          coalesce(p_details, '{}'::jsonb)
            || jsonb_build_object('operation', p_operation, 'at', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SSOF')));
END;
$$;

REVOKE ALL ON FUNCTION public.cv_log_operation(text, uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cv_log_operation(text, uuid, text, jsonb) TO authenticated;

-- ------------------------------------------------------------------
-- 2) Imágenes
-- ------------------------------------------------------------------
-- Lab al que pertenece un archivo según su ruta; NULL si la ruta no encaja.
CREATE OR REPLACE FUNCTION public.cv_object_lab(p_name text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE m text[];
BEGIN
  m := regexp_match(p_name, '^(freezers|racks|boxes)/([0-9a-fA-F-]{36})\.[A-Za-z0-9]{1,8}$');
  IF m IS NULL THEN RETURN NULL; END IF;
  RETURN CASE m[1]
    WHEN 'freezers' THEN public.cv_freezer_lab(m[2]::uuid)
    WHEN 'racks'    THEN public.cv_rack_lab(m[2]::uuid)
    ELSE                 public.cv_box_lab(m[2]::uuid)
  END;
EXCEPTION WHEN invalid_text_representation THEN
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.cv_object_lab(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cv_object_lab(text) TO authenticated;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('cryovault', 'cryovault', true, 5242880,
        ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
ON CONFLICT (id) DO UPDATE
  SET public = true, file_size_limit = 5242880,
      allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

DROP POLICY IF EXISTS cryovault_objects_select ON storage.objects;
DROP POLICY IF EXISTS cryovault_objects_insert ON storage.objects;
DROP POLICY IF EXISTS cryovault_objects_update ON storage.objects;
DROP POLICY IF EXISTS cryovault_objects_delete ON storage.objects;

CREATE POLICY cryovault_objects_select ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'cryovault' AND public.cv_can('cryovault.view', public.cv_object_lab(name)));

-- Los congeladores los gestiona quien tiene cryovault.freezers; racks y cajas, cryovault.manage.
CREATE POLICY cryovault_objects_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'cryovault' AND public.cv_can(
    CASE WHEN name LIKE 'freezers/%' THEN 'cryovault.freezers' ELSE 'cryovault.manage' END,
    public.cv_object_lab(name)));

CREATE POLICY cryovault_objects_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'cryovault' AND public.cv_can(
    CASE WHEN name LIKE 'freezers/%' THEN 'cryovault.freezers' ELSE 'cryovault.manage' END,
    public.cv_object_lab(name)))
  WITH CHECK (bucket_id = 'cryovault' AND public.cv_can(
    CASE WHEN name LIKE 'freezers/%' THEN 'cryovault.freezers' ELSE 'cryovault.manage' END,
    public.cv_object_lab(name)));

CREATE POLICY cryovault_objects_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'cryovault' AND public.cv_can(
    CASE WHEN name LIKE 'freezers/%' THEN 'cryovault.freezers' ELSE 'cryovault.manage' END,
    public.cv_object_lab(name)));

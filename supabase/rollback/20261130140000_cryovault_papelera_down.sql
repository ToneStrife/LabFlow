-- Vuelta atrás de 20261130140000_cryovault_papelera.sql
-- ATENCIÓN: antes de ejecutarla, restaura desde la papelera lo que quieras
-- conservar. Al quitar deleted_at de congeladores, racks y zonas, lo que
-- estuviera dado de baja pasa a verse como activo. Cajas y muestras mantienen
-- su deleted_at (ya existía antes de la migración).

DROP TRIGGER IF EXISTS cv_freezers_cascada ON public.cv_freezers;
DROP TRIGGER IF EXISTS cv_racks_cascada ON public.cv_racks;
DROP TRIGGER IF EXISTS cv_boxes_cascada ON public.cv_boxes;
DROP TRIGGER IF EXISTS cv_freezers_guarda ON public.cv_freezers;
DROP TRIGGER IF EXISTS cv_racks_guarda ON public.cv_racks;
DROP TRIGGER IF EXISTS cv_freezer_zones_guarda ON public.cv_freezer_zones;
DROP TRIGGER IF EXISTS cv_rack_zones_guarda ON public.cv_rack_zones;
DROP TRIGGER IF EXISTS cv_boxes_guarda ON public.cv_boxes;
DROP TRIGGER IF EXISTS cv_samples_guarda ON public.cv_samples;
DROP TRIGGER IF EXISTS cv_freezers_sello_baja ON public.cv_freezers;
DROP TRIGGER IF EXISTS cv_racks_sello_baja ON public.cv_racks;
DROP TRIGGER IF EXISTS cv_boxes_sello_baja ON public.cv_boxes;
DROP TRIGGER IF EXISTS cv_samples_sello_baja ON public.cv_samples;
DROP TRIGGER IF EXISTS cv_freezer_zones_sello_baja ON public.cv_freezer_zones;
DROP TRIGGER IF EXISTS cv_rack_zones_sello_baja ON public.cv_rack_zones;
DROP TRIGGER IF EXISTS cv_freezer_zones_audit ON public.cv_freezer_zones;
DROP TRIGGER IF EXISTS cv_rack_zones_audit ON public.cv_rack_zones;

DROP FUNCTION IF EXISTS public.cv_restore_trash(text, uuid);
DROP FUNCTION IF EXISTS public.cv_restore_sample_core(uuid);
DROP FUNCTION IF EXISTS public.cv_cascada_baja();
DROP FUNCTION IF EXISTS public.cv_guarda_freezer();
DROP FUNCTION IF EXISTS public.cv_guarda_rack();
DROP FUNCTION IF EXISTS public.cv_guarda_zona();
DROP FUNCTION IF EXISTS public.cv_guarda_caja();
DROP FUNCTION IF EXISTS public.cv_guarda_muestra();
DROP FUNCTION IF EXISTS public.cv_sello_baja();

-- Auditoría como estaba (solo las 5 entidades originales, sin 'delete' lógico).
CREATE OR REPLACE FUNCTION public.cv_log_audit_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_type text; v_id uuid; v_lab uuid; v_old jsonb; v_new jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  v_type := CASE TG_TABLE_NAME
    WHEN 'cv_freezers' THEN 'freezer'
    WHEN 'cv_racks'    THEN 'rack'
    WHEN 'cv_boxes'    THEN 'box'
    WHEN 'cv_samples'  THEN 'sample'
    WHEN 'cv_settings' THEN 'settings'
  END;
  IF TG_OP = 'INSERT' THEN
    v_id := NEW.id; v_lab := NEW.lab_id; v_old := NULL; v_new := to_jsonb(NEW);
  ELSIF TG_OP = 'UPDATE' THEN
    v_id := NEW.id; v_lab := NEW.lab_id; v_old := to_jsonb(OLD); v_new := to_jsonb(NEW);
  ELSE
    v_id := OLD.id; v_lab := OLD.lab_id; v_old := to_jsonb(OLD); v_new := NULL;
  END IF;
  INSERT INTO public.cv_audit_logs (lab_id, user_id, entity_type, entity_id, action, old_values, new_values)
  VALUES (v_lab, auth.uid(), v_type, v_id,
          CASE TG_OP WHEN 'INSERT' THEN 'create' WHEN 'UPDATE' THEN 'update' ELSE 'delete' END,
          v_old, v_new);
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.cv_log_audit_event() FROM PUBLIC, anon, authenticated;

-- Las filas de auditoría de zonas (si las hubiera) impiden volver a la restricción antigua.
DELETE FROM public.cv_audit_logs WHERE entity_type IN ('freezer_zone', 'rack_zone');
ALTER TABLE public.cv_audit_logs DROP CONSTRAINT IF EXISTS cv_audit_logs_entity_type_check;
ALTER TABLE public.cv_audit_logs ADD CONSTRAINT cv_audit_logs_entity_type_check
  CHECK (entity_type IN ('freezer','box','sample','rack','profile','settings'));

-- Zonas: unicidad como antes (si hay duplicados por bajas lógicas, falla: limpia antes).
DROP INDEX IF EXISTS public.cv_freezer_zones_activa_uniq;
DROP INDEX IF EXISTS public.cv_rack_zones_activa_uniq;
ALTER TABLE public.cv_freezer_zones ADD CONSTRAINT cv_freezer_zones_freezer_id_zone_number_key UNIQUE (freezer_id, zone_number);
ALTER TABLE public.cv_rack_zones    ADD CONSTRAINT cv_rack_zones_rack_id_zone_number_key UNIQUE (rack_id, zone_number);

DROP INDEX IF EXISTS public.cv_freezers_borrados_idx;
DROP INDEX IF EXISTS public.cv_racks_borrados_idx;
DROP INDEX IF EXISTS public.cv_samples_borradas_idx;
DROP INDEX IF EXISTS public.cv_boxes_borradas_idx;

ALTER TABLE public.cv_freezers      DROP COLUMN IF EXISTS deleted_at, DROP COLUMN IF EXISTS deleted_by;
ALTER TABLE public.cv_racks         DROP COLUMN IF EXISTS deleted_at, DROP COLUMN IF EXISTS deleted_by;
ALTER TABLE public.cv_freezer_zones DROP COLUMN IF EXISTS deleted_at, DROP COLUMN IF EXISTS deleted_by;
ALTER TABLE public.cv_rack_zones    DROP COLUMN IF EXISTS deleted_at, DROP COLUMN IF EXISTS deleted_by;

-- Políticas y privilegios de borrado como estaban.
DROP POLICY IF EXISTS cv_freezer_zones_insert ON public.cv_freezer_zones;
DROP POLICY IF EXISTS cv_freezer_zones_update ON public.cv_freezer_zones;
DROP POLICY IF EXISTS cv_rack_zones_insert ON public.cv_rack_zones;
DROP POLICY IF EXISTS cv_rack_zones_update ON public.cv_rack_zones;
CREATE POLICY cv_freezer_zones_write ON public.cv_freezer_zones FOR ALL TO authenticated
  USING (public.cv_can('cryovault.manage', public.cv_freezer_lab(freezer_id)))
  WITH CHECK (public.cv_can('cryovault.manage', public.cv_freezer_lab(freezer_id)));
CREATE POLICY cv_rack_zones_write ON public.cv_rack_zones FOR ALL TO authenticated
  USING (public.cv_can('cryovault.manage', public.cv_rack_lab(rack_id)))
  WITH CHECK (public.cv_can('cryovault.manage', public.cv_rack_lab(rack_id)));
CREATE POLICY cv_freezers_delete ON public.cv_freezers FOR DELETE TO authenticated
  USING (public.cv_can('cryovault.freezers', lab_id));
CREATE POLICY cv_racks_delete ON public.cv_racks FOR DELETE TO authenticated
  USING (public.cv_can('cryovault.manage', lab_id));
GRANT DELETE ON public.cv_freezers, public.cv_racks, public.cv_freezer_zones,
                public.cv_rack_zones, public.cv_settings TO authenticated;

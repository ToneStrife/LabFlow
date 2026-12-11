-- CryoVault: nada se borra de verdad; todo va a la papelera y se puede restaurar
-- =================================================================
-- Antes de esta migración:
--   · cv_freezers y cv_racks se borraban con DELETE (y la cascada se llevaba
--     racks, cajas, zonas...). Las zonas (cv_freezer_zones / cv_rack_zones)
--     también se borraban con DELETE.
--   · cv_boxes y cv_samples ya tenían baja lógica (deleted_at), pero el
--     cliente la hacía en varios pasos sueltos.
-- Desde aquí:
--   · Congeladores, racks y zonas tienen deleted_at / deleted_by.
--   · authenticated no tiene DELETE en ninguna tabla cv_* (ni política ni
--     privilegio). El borrado real solo lo hace el service role, a propósito.
--   · Un trigger sella deleted_at/deleted_by con la hora y el usuario reales
--     (el cliente no los decide) y la auditoría registra la baja como 'delete'.
--   · Dar de baja un congelador o un rack con cajas activas se bloquea; sin
--     cajas, la baja arrastra (con la misma marca de tiempo) racks y zonas, y
--     la de una caja arrastra sus muestras. Restaurar deshace justo eso.
--   · cv_restore_trash (SECURITY INVOKER) restaura sin pisar datos.
-- No modifica ni borra ninguna fila existente.

-- ------------------------------------------------------------------
-- 1) Columnas e índices
-- ------------------------------------------------------------------
ALTER TABLE public.cv_freezers      ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
                                    ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.cv_racks         ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
                                    ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.cv_freezer_zones ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
                                    ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.cv_rack_zones    ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
                                    ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

-- Una zona dada de baja no debe impedir crear otra con el mismo número.
ALTER TABLE public.cv_freezer_zones DROP CONSTRAINT IF EXISTS cv_freezer_zones_freezer_id_zone_number_key;
ALTER TABLE public.cv_rack_zones    DROP CONSTRAINT IF EXISTS cv_rack_zones_rack_id_zone_number_key;
CREATE UNIQUE INDEX IF NOT EXISTS cv_freezer_zones_activa_uniq ON public.cv_freezer_zones (freezer_id, zone_number) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS cv_rack_zones_activa_uniq    ON public.cv_rack_zones (rack_id, zone_number) WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS cv_freezers_borrados_idx ON public.cv_freezers (lab_id, deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS cv_racks_borrados_idx    ON public.cv_racks (lab_id, deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS cv_samples_borradas_idx  ON public.cv_samples (lab_id, deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS cv_boxes_borradas_idx    ON public.cv_boxes (lab_id, deleted_at) WHERE deleted_at IS NOT NULL;

-- ------------------------------------------------------------------
-- 2) Auditoría: las bajas se registran como 'delete' (con quién y qué)
-- ------------------------------------------------------------------
ALTER TABLE public.cv_audit_logs DROP CONSTRAINT IF EXISTS cv_audit_logs_entity_type_check;
ALTER TABLE public.cv_audit_logs ADD CONSTRAINT cv_audit_logs_entity_type_check
  CHECK (entity_type IN ('freezer','box','sample','rack','profile','settings','freezer_zone','rack_zone'));

CREATE OR REPLACE FUNCTION public.cv_log_audit_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_type text;
  v_row jsonb;
  v_lab uuid;
  v_old jsonb;
  v_new jsonb;
  v_action text;
BEGIN
  IF auth.uid() IS NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  v_type := CASE TG_TABLE_NAME
    WHEN 'cv_freezers'      THEN 'freezer'
    WHEN 'cv_racks'         THEN 'rack'
    WHEN 'cv_boxes'         THEN 'box'
    WHEN 'cv_samples'       THEN 'sample'
    WHEN 'cv_settings'      THEN 'settings'
    WHEN 'cv_freezer_zones' THEN 'freezer_zone'
    WHEN 'cv_rack_zones'    THEN 'rack_zone'
  END;

  IF TG_OP = 'INSERT' THEN
    v_old := NULL; v_new := to_jsonb(NEW);
  ELSIF TG_OP = 'UPDATE' THEN
    v_old := to_jsonb(OLD); v_new := to_jsonb(NEW);
  ELSE
    v_old := to_jsonb(OLD); v_new := NULL;
  END IF;
  v_row := COALESCE(v_new, v_old);

  v_lab := CASE TG_TABLE_NAME
    WHEN 'cv_freezer_zones' THEN public.cv_freezer_lab((v_row->>'freezer_id')::uuid)
    WHEN 'cv_rack_zones'    THEN public.cv_rack_lab((v_row->>'rack_id')::uuid)
    ELSE (v_row->>'lab_id')::uuid
  END;

  v_action := CASE
    WHEN TG_OP = 'INSERT' THEN 'create'
    WHEN TG_OP = 'DELETE' THEN 'delete'
    WHEN v_old->>'deleted_at' IS NULL AND v_new->>'deleted_at' IS NOT NULL THEN 'delete'
    ELSE 'update'
  END;

  INSERT INTO public.cv_audit_logs (lab_id, user_id, entity_type, entity_id, action, old_values, new_values)
  VALUES (v_lab, auth.uid(), v_type, (v_row->>'id')::uuid, v_action, v_old, v_new);

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

-- Zonas: solo se audita la baja / restauración (reordenar no hace ruido).
DROP TRIGGER IF EXISTS cv_freezer_zones_audit ON public.cv_freezer_zones;
CREATE TRIGGER cv_freezer_zones_audit AFTER UPDATE OF deleted_at ON public.cv_freezer_zones
  FOR EACH ROW WHEN (OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)
  EXECUTE FUNCTION public.cv_log_audit_event();
DROP TRIGGER IF EXISTS cv_rack_zones_audit ON public.cv_rack_zones;
CREATE TRIGGER cv_rack_zones_audit AFTER UPDATE OF deleted_at ON public.cv_rack_zones
  FOR EACH ROW WHEN (OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)
  EXECUTE FUNCTION public.cv_log_audit_event();

-- ------------------------------------------------------------------
-- 3) Sello de la baja: hora y usuario reales, no los del cliente
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cv_sello_baja() RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    IF auth.uid() IS NOT NULL THEN
      NEW.deleted_at := now();
      NEW.deleted_by := auth.uid();
    ELSE
      NEW.deleted_at := COALESCE(NEW.deleted_at, now());
    END IF;
  ELSIF NEW.deleted_at IS NULL THEN
    NEW.deleted_by := NULL;
  ELSIF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    -- Una baja ya hecha no se reescribe (la marca agrupa lo arrastrado con ella).
    NEW.deleted_at := OLD.deleted_at;
    NEW.deleted_by := OLD.deleted_by;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cv_freezers','cv_racks','cv_boxes','cv_samples','cv_freezer_zones','cv_rack_zones'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_sello_baja', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OF deleted_at ON public.%I FOR EACH ROW EXECUTE FUNCTION public.cv_sello_baja()', t || '_sello_baja', t);
  END LOOP;
END $$;

-- ------------------------------------------------------------------
-- 4) Guardas: bloquear lo que destruiría u ocultaría datos
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cv_guarda_freezer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.cv_boxes WHERE freezer_id = OLD.id AND deleted_at IS NULL) THEN
      RAISE EXCEPTION 'El congelador tiene cajas. Mueve o elimina las cajas antes de borrarlo.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.cv_guarda_rack() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.cv_boxes WHERE rack_id = OLD.id AND deleted_at IS NULL) THEN
      RAISE EXCEPTION 'El rack tiene cajas. Quítalas del rack antes de borrarlo.';
    END IF;
  ELSIF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.cv_freezers WHERE id = OLD.freezer_id AND deleted_at IS NOT NULL) THEN
      RAISE EXCEPTION 'El congelador de este rack está en la papelera. Restáuralo primero.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.cv_guarda_zona() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_padre_borrado boolean;
BEGIN
  IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN
    IF TG_TABLE_NAME = 'cv_freezer_zones' THEN
      SELECT deleted_at IS NOT NULL INTO v_padre_borrado FROM public.cv_freezers WHERE id = OLD.freezer_id;
    ELSE
      SELECT deleted_at IS NOT NULL INTO v_padre_borrado FROM public.cv_racks WHERE id = OLD.rack_id;
    END IF;
    IF COALESCE(v_padre_borrado, false) THEN
      RAISE EXCEPTION 'El elemento al que pertenece esta zona está en la papelera. Restáuralo primero.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.cv_guarda_caja() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.cv_freezers WHERE id = OLD.freezer_id AND deleted_at IS NOT NULL) THEN
      RAISE EXCEPTION 'El congelador de esta caja está en la papelera. Restáuralo primero.';
    END IF;
    -- Si su rack se borró mientras tanto, la caja vuelve sin rack (no se pierde).
    IF NEW.rack_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.cv_racks WHERE id = NEW.rack_id AND deleted_at IS NOT NULL) THEN
      NEW.rack_id := NULL; NEW.shelf_number := NULL; NEW.rack_shelf_number := NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.cv_guarda_muestra() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL AND NEW.box_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.cv_boxes WHERE id = NEW.box_id AND deleted_at IS NOT NULL) THEN
      RAISE EXCEPTION 'La caja de esta muestra está en la papelera. Restáurala primero.';
    END IF;
    IF NEW.position_row IS NOT NULL AND EXISTS (
         SELECT 1 FROM public.cv_samples o
          WHERE o.box_id = NEW.box_id AND o.id <> NEW.id AND o.deleted_at IS NULL
            AND o.position_row = NEW.position_row AND o.position_column = NEW.position_column) THEN
      RAISE EXCEPTION 'La celda % de la caja está ocupada por otra muestra.', NEW.position_label;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS cv_freezers_guarda ON public.cv_freezers;
CREATE TRIGGER cv_freezers_guarda BEFORE UPDATE OF deleted_at ON public.cv_freezers
  FOR EACH ROW EXECUTE FUNCTION public.cv_guarda_freezer();
DROP TRIGGER IF EXISTS cv_racks_guarda ON public.cv_racks;
CREATE TRIGGER cv_racks_guarda BEFORE UPDATE OF deleted_at ON public.cv_racks
  FOR EACH ROW EXECUTE FUNCTION public.cv_guarda_rack();
DROP TRIGGER IF EXISTS cv_freezer_zones_guarda ON public.cv_freezer_zones;
CREATE TRIGGER cv_freezer_zones_guarda BEFORE UPDATE OF deleted_at ON public.cv_freezer_zones
  FOR EACH ROW EXECUTE FUNCTION public.cv_guarda_zona();
DROP TRIGGER IF EXISTS cv_rack_zones_guarda ON public.cv_rack_zones;
CREATE TRIGGER cv_rack_zones_guarda BEFORE UPDATE OF deleted_at ON public.cv_rack_zones
  FOR EACH ROW EXECUTE FUNCTION public.cv_guarda_zona();
DROP TRIGGER IF EXISTS cv_boxes_guarda ON public.cv_boxes;
CREATE TRIGGER cv_boxes_guarda BEFORE UPDATE OF deleted_at ON public.cv_boxes
  FOR EACH ROW EXECUTE FUNCTION public.cv_guarda_caja();
DROP TRIGGER IF EXISTS cv_samples_guarda ON public.cv_samples;
CREATE TRIGGER cv_samples_guarda BEFORE UPDATE OF deleted_at ON public.cv_samples
  FOR EACH ROW EXECUTE FUNCTION public.cv_guarda_muestra();

-- ------------------------------------------------------------------
-- 5) Cascada lógica: la baja arrastra a los hijos con la misma marca
-- ------------------------------------------------------------------
-- SECURITY DEFINER: quien da de baja un congelador (cryovault.freezers) no
-- tiene por qué poder actualizar racks (cryovault.manage), y la baja de la
-- caja ya está autorizada por la política de la tabla padre.
CREATE OR REPLACE FUNCTION public.cv_cascada_baja() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    IF TG_TABLE_NAME = 'cv_freezers' THEN
      UPDATE public.cv_racks SET deleted_at = NEW.deleted_at
       WHERE freezer_id = NEW.id AND deleted_at IS NULL;
      UPDATE public.cv_freezer_zones SET deleted_at = NEW.deleted_at
       WHERE freezer_id = NEW.id AND deleted_at IS NULL;
    ELSIF TG_TABLE_NAME = 'cv_racks' THEN
      UPDATE public.cv_rack_zones SET deleted_at = NEW.deleted_at
       WHERE rack_id = NEW.id AND deleted_at IS NULL;
    ELSIF TG_TABLE_NAME = 'cv_boxes' THEN
      UPDATE public.cv_samples SET deleted_at = NEW.deleted_at
       WHERE box_id = NEW.id AND deleted_at IS NULL;
    END IF;
  ELSIF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN
    -- Restaurar devuelve solo lo que arrastró esa misma baja.
    IF TG_TABLE_NAME = 'cv_freezers' THEN
      UPDATE public.cv_racks SET deleted_at = NULL
       WHERE freezer_id = NEW.id AND deleted_at = OLD.deleted_at;
      UPDATE public.cv_freezer_zones SET deleted_at = NULL
       WHERE freezer_id = NEW.id AND deleted_at = OLD.deleted_at;
    ELSIF TG_TABLE_NAME = 'cv_racks' THEN
      UPDATE public.cv_rack_zones SET deleted_at = NULL
       WHERE rack_id = NEW.id AND deleted_at = OLD.deleted_at;
    END IF;
    -- Las muestras de una caja las restaura cv_restore_trash (celda por celda).
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS cv_freezers_cascada ON public.cv_freezers;
CREATE TRIGGER cv_freezers_cascada AFTER UPDATE OF deleted_at ON public.cv_freezers
  FOR EACH ROW EXECUTE FUNCTION public.cv_cascada_baja();
DROP TRIGGER IF EXISTS cv_racks_cascada ON public.cv_racks;
CREATE TRIGGER cv_racks_cascada AFTER UPDATE OF deleted_at ON public.cv_racks
  FOR EACH ROW EXECUTE FUNCTION public.cv_cascada_baja();
DROP TRIGGER IF EXISTS cv_boxes_cascada ON public.cv_boxes;
CREATE TRIGGER cv_boxes_cascada AFTER UPDATE OF deleted_at ON public.cv_boxes
  FOR EACH ROW EXECUTE FUNCTION public.cv_cascada_baja();

-- ------------------------------------------------------------------
-- 6) Restaurar desde la papelera (SECURITY INVOKER: manda la RLS)
-- ------------------------------------------------------------------
-- Restaura una muestra sin pisar nada. Si su celda la ocupó otra muestra
-- mientras tanto, vuelve sin ubicar (la posición anterior queda en la
-- auditoría) y se devuelve un aviso.
CREATE OR REPLACE FUNCTION public.cv_restore_sample_core(p_id uuid) RETURNS text
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE s RECORD; v_box_borrada timestamptz; n integer; v_aviso text;
BEGIN
  SELECT id, lab_id, box_id, position_row, position_column, position_label, status, sample_code
    INTO s FROM public.cv_samples WHERE id = p_id AND deleted_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La muestra no está en la papelera'; END IF;
  IF NOT public.cv_can('cryovault.manage', s.lab_id) THEN RAISE EXCEPTION 'Sin permiso'; END IF;

  IF s.box_id IS NOT NULL THEN
    SELECT deleted_at INTO v_box_borrada FROM public.cv_boxes WHERE id = s.box_id FOR UPDATE;
    IF v_box_borrada IS NOT NULL THEN
      RAISE EXCEPTION 'La caja de la muestra % está en la papelera. Restáurala primero.', s.sample_code;
    END IF;
  END IF;

  IF s.box_id IS NOT NULL AND s.position_row IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.cv_samples o
        WHERE o.box_id = s.box_id AND o.id <> s.id AND o.deleted_at IS NULL
          AND o.position_row = s.position_row AND o.position_column = s.position_column) THEN
    UPDATE public.cv_samples
       SET deleted_at = NULL, box_id = NULL, position_row = NULL, position_column = NULL,
           position_label = NULL,
           status = CASE WHEN status = 'in_use' THEN 'active' ELSE status END
     WHERE id = s.id;
    v_aviso := format('La celda %s estaba ocupada: la muestra %s se restauró sin ubicar.',
                      COALESCE(s.position_label, '?'), s.sample_code);
  ELSE
    UPDATE public.cv_samples SET deleted_at = NULL WHERE id = s.id;
  END IF;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'Sin permiso'; END IF;
  RETURN v_aviso;
END;
$$;

CREATE OR REPLACE FUNCTION public.cv_restore_trash(p_entity_type text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE
  v_lab uuid; v_perm text; n integer; v_ts timestamptz;
  v_avisos jsonb := '[]'::jsonb; v_aviso text; s RECORD; b RECORD;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;

  CASE p_entity_type
    WHEN 'freezer' THEN v_lab := public.cv_freezer_lab(p_id); v_perm := 'cryovault.freezers';
    WHEN 'rack'    THEN v_lab := public.cv_rack_lab(p_id);    v_perm := 'cryovault.manage';
    WHEN 'box'     THEN v_lab := public.cv_box_lab(p_id);     v_perm := 'cryovault.manage';
    WHEN 'sample'  THEN v_lab := public.cv_sample_lab(p_id);  v_perm := 'cryovault.manage';
    WHEN 'freezer_zone' THEN
      v_lab := public.cv_freezer_lab((SELECT freezer_id FROM public.cv_freezer_zones WHERE id = p_id));
      v_perm := 'cryovault.manage';
    WHEN 'rack_zone' THEN
      v_lab := public.cv_rack_lab((SELECT rack_id FROM public.cv_rack_zones WHERE id = p_id));
      v_perm := 'cryovault.manage';
    ELSE RAISE EXCEPTION 'Entidad no válida';
  END CASE;
  IF v_lab IS NULL THEN RAISE EXCEPTION 'No encontrado'; END IF;
  IF NOT public.cv_can(v_perm, v_lab) THEN RAISE EXCEPTION 'Sin permiso'; END IF;

  IF p_entity_type = 'freezer' THEN
    UPDATE public.cv_freezers SET deleted_at = NULL WHERE id = p_id AND deleted_at IS NOT NULL;
  ELSIF p_entity_type = 'rack' THEN
    UPDATE public.cv_racks SET deleted_at = NULL WHERE id = p_id AND deleted_at IS NOT NULL;
  ELSIF p_entity_type = 'freezer_zone' THEN
    UPDATE public.cv_freezer_zones z SET deleted_at = NULL
     WHERE z.id = p_id AND z.deleted_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.cv_freezer_zones o
                        WHERE o.freezer_id = z.freezer_id AND o.zone_number = z.zone_number AND o.deleted_at IS NULL);
  ELSIF p_entity_type = 'rack_zone' THEN
    UPDATE public.cv_rack_zones z SET deleted_at = NULL
     WHERE z.id = p_id AND z.deleted_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.cv_rack_zones o
                        WHERE o.rack_id = z.rack_id AND o.zone_number = z.zone_number AND o.deleted_at IS NULL);
  ELSIF p_entity_type = 'sample' THEN
    v_aviso := public.cv_restore_sample_core(p_id);
    IF v_aviso IS NOT NULL THEN v_avisos := v_avisos || to_jsonb(v_aviso); END IF;
    RETURN jsonb_build_object('entity_type', p_entity_type, 'id', p_id, 'warnings', v_avisos);
  ELSE -- box
    SELECT id, name, rack_id, deleted_at, archived, rows, columns INTO b
      FROM public.cv_boxes WHERE id = p_id AND deleted_at IS NOT NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'La caja no está en la papelera'; END IF;
    v_ts := b.deleted_at;
    IF b.rack_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.cv_racks WHERE id = b.rack_id AND deleted_at IS NOT NULL) THEN
      v_avisos := v_avisos || to_jsonb('Su rack está en la papelera: la caja se restauró sin rack.'::text);
    END IF;
    UPDATE public.cv_boxes SET deleted_at = NULL WHERE id = p_id;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN RAISE EXCEPTION 'Sin permiso'; END IF;
    FOR s IN SELECT id FROM public.cv_samples WHERE box_id = p_id AND deleted_at = v_ts ORDER BY position_row, position_column LOOP
      v_aviso := public.cv_restore_sample_core(s.id);
      IF v_aviso IS NOT NULL THEN v_avisos := v_avisos || to_jsonb(v_aviso); END IF;
    END LOOP;
    UPDATE public.cv_boxes
       SET status = CASE WHEN archived THEN 'archived'
                         WHEN rows * columns > 0 AND occupancy >= rows * columns THEN 'full'
                         ELSE 'active' END
     WHERE id = p_id;
    RETURN jsonb_build_object('entity_type', p_entity_type, 'id', p_id, 'warnings', v_avisos);
  END IF;

  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN
    RAISE EXCEPTION 'No se pudo restaurar: no está en la papelera, ya existe una zona con ese número o no tienes permiso';
  END IF;
  RETURN jsonb_build_object('entity_type', p_entity_type, 'id', p_id, 'warnings', v_avisos);
END;
$$;

-- ------------------------------------------------------------------
-- 7) Sin borrado real para los usuarios
-- ------------------------------------------------------------------
DROP POLICY IF EXISTS cv_freezers_delete ON public.cv_freezers;
DROP POLICY IF EXISTS cv_racks_delete ON public.cv_racks;
DROP POLICY IF EXISTS cv_freezer_zones_write ON public.cv_freezer_zones;
DROP POLICY IF EXISTS cv_freezer_zones_insert ON public.cv_freezer_zones;
DROP POLICY IF EXISTS cv_freezer_zones_update ON public.cv_freezer_zones;
DROP POLICY IF EXISTS cv_rack_zones_write ON public.cv_rack_zones;
DROP POLICY IF EXISTS cv_rack_zones_insert ON public.cv_rack_zones;
DROP POLICY IF EXISTS cv_rack_zones_update ON public.cv_rack_zones;

CREATE POLICY cv_freezer_zones_insert ON public.cv_freezer_zones FOR INSERT TO authenticated
  WITH CHECK (public.cv_can('cryovault.manage', public.cv_freezer_lab(freezer_id)));
CREATE POLICY cv_freezer_zones_update ON public.cv_freezer_zones FOR UPDATE TO authenticated
  USING (public.cv_can('cryovault.manage', public.cv_freezer_lab(freezer_id)))
  WITH CHECK (public.cv_can('cryovault.manage', public.cv_freezer_lab(freezer_id)));
CREATE POLICY cv_rack_zones_insert ON public.cv_rack_zones FOR INSERT TO authenticated
  WITH CHECK (public.cv_can('cryovault.manage', public.cv_rack_lab(rack_id)));
CREATE POLICY cv_rack_zones_update ON public.cv_rack_zones FOR UPDATE TO authenticated
  USING (public.cv_can('cryovault.manage', public.cv_rack_lab(rack_id)))
  WITH CHECK (public.cv_can('cryovault.manage', public.cv_rack_lab(rack_id)));

REVOKE DELETE ON public.cv_freezers, public.cv_racks, public.cv_boxes, public.cv_samples,
                 public.cv_sample_movements, public.cv_freezer_zones, public.cv_rack_zones,
                 public.cv_settings, public.cv_audit_logs
  FROM PUBLIC, anon, authenticated;

-- Funciones: los triggers no las llama nadie por API; el RPC sí.
REVOKE ALL ON FUNCTION
  public.cv_sello_baja(), public.cv_guarda_freezer(), public.cv_guarda_rack(),
  public.cv_guarda_zona(), public.cv_guarda_caja(), public.cv_guarda_muestra(),
  public.cv_cascada_baja(), public.cv_log_audit_event()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cv_restore_sample_core(uuid), public.cv_restore_trash(text, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cv_restore_sample_core(uuid), public.cv_restore_trash(text, uuid)
  TO authenticated;

COMMENT ON FUNCTION public.cv_restore_trash(text, uuid) IS
  'CryoVault: restaura de la papelera un congelador, rack, caja, muestra o zona sin pisar celdas ocupadas.';

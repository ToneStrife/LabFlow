-- CryoVault como módulo de LabFlow: congeladores, racks, cajas y muestras
-- =================================================================
-- Trae al esquema de LabFlow lo que hasta ahora vivía en el proyecto aparte de
-- CryoVault. Es un módulo (función `cryovault` del lab), no una app aparte:
--
--   · Todo cuelga de un lab (lab_id) y, opcionalmente, de una sede (sede_id).
--     Los "laboratorios" de CryoVault pasan a ser sedes de FarBioQ.
--   · El acceso depende SOLO de la pertenencia al lab (lab_members) y de la
--     matriz de permisos global, igual que el resto del aislamiento por lab.
--     Ni el propietario ni un Admin global ven datos de un lab ajeno.
--   · Auditoría propia (cv_audit_logs), independiente de la de LabFlow.
--   · Las tablas llevan prefijo cv_ y NO tocan inventory ni ab_* (anticuerpos).
--
-- Permisos nuevos:
--   cryovault.view      ver congeladores, cajas, muestras e historial
--   cryovault.manage    altas/edición/baja de racks, cajas y muestras; mover
--   cryovault.freezers  crear/editar/borrar congeladores y ajustes del módulo
--
-- NO activa la función `cryovault` en ningún lab: se hace por SQL de plataforma
-- cuando los datos estén importados y verificados (ver scripts/cryovault/).
--
-- Vuelta atrás: supabase/rollback/20261130100000_cryovault_modulo_down.sql

-- ------------------------------------------------------------------
-- 0) Permisos
-- ------------------------------------------------------------------
INSERT INTO public.permissions (key, label, description, category, sort_order) VALUES
  ('cryovault.view',     'Ver CryoVault',          'Consultar congeladores, cajas, muestras e historial', 'CryoVault', 310),
  ('cryovault.manage',   'Gestionar muestras',     'Altas, ediciones, movimientos y bajas de racks, cajas y muestras', 'CryoVault', 320),
  ('cryovault.freezers', 'Gestionar congeladores', 'Crear, editar y borrar congeladores y ajustes del módulo', 'CryoVault', 330)
ON CONFLICT (key) DO UPDATE
  SET label = EXCLUDED.label, description = EXCLUDED.description,
      category = EXCLUDED.category, sort_order = EXCLUDED.sort_order;

-- Admin: todo. Gestor de pedidos / Account Manager y Requester (que en CryoVault
-- eran investigadores): ver y gestionar muestras. Los congeladores, solo Admin.
-- Es editable desde la matriz de permisos; las excepciones por persona (p. ej.
-- solo lectura) van en user_permissions.
INSERT INTO public.role_permissions (role, permission_key, allowed)
SELECT r.role, p.key,
       CASE WHEN r.role = 'Admin' THEN true
            WHEN p.key = 'cryovault.freezers' THEN false
            ELSE true END
  FROM (VALUES ('Admin'), ('Order Manager'), ('Account Manager'), ('Requester')) AS r(role)
  CROSS JOIN public.permissions p
 WHERE p.key IN ('cryovault.view', 'cryovault.manage', 'cryovault.freezers')
ON CONFLICT (role, permission_key) DO NOTHING;

-- ------------------------------------------------------------------
-- 1) Tablas
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cv_freezers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lab_id      uuid NOT NULL REFERENCES public.labs(id) ON DELETE RESTRICT,
  sede_id     text REFERENCES public.sedes(id) ON DELETE SET NULL,
  name        text NOT NULL,
  temperature integer NOT NULL DEFAULT -80 CHECK (temperature BETWEEN -200 AND 25),
  location    text,
  room        text,
  building    text,
  notes       text,
  image_url   text,
  shelf_count integer NOT NULL DEFAULT 3,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  UNIQUE (lab_id, name)
);

CREATE TABLE IF NOT EXISTS public.cv_racks (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lab_id          uuid NOT NULL REFERENCES public.labs(id) ON DELETE RESTRICT,
  freezer_id      uuid NOT NULL REFERENCES public.cv_freezers(id) ON DELETE CASCADE,
  name            text NOT NULL,
  shelf_number    integer NOT NULL,
  rows            integer NOT NULL DEFAULT 9 CHECK (rows > 0),
  columns         integer NOT NULL DEFAULT 9 CHECK (columns > 0),
  slot_count      integer NOT NULL DEFAULT 5,
  shelf_count     integer NOT NULL DEFAULT 1 CHECK (shelf_count > 0),
  slots_per_shelf integer NOT NULL DEFAULT 5 CHECK (slots_per_shelf > 0),
  description     text,
  image_url       text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.cv_boxes (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lab_id            uuid NOT NULL REFERENCES public.labs(id) ON DELETE RESTRICT,
  freezer_id        uuid NOT NULL REFERENCES public.cv_freezers(id) ON DELETE CASCADE,
  rack_id           uuid REFERENCES public.cv_racks(id) ON DELETE SET NULL,
  name              text NOT NULL,
  description       text,
  rows              integer NOT NULL DEFAULT 9 CHECK (rows > 0),
  columns           integer NOT NULL DEFAULT 9 CHECK (columns > 0),
  box_type          text DEFAULT 'standard',
  status            text NOT NULL DEFAULT 'active',
  occupancy         integer NOT NULL DEFAULT 0,
  qr_code           text UNIQUE,
  archived          boolean NOT NULL DEFAULT false,
  image_url         text,
  shelf_number      integer,
  rack_shelf_number integer CHECK (rack_shelf_number IS NULL OR rack_shelf_number > 0),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  created_by        uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_at        timestamptz,
  deleted_by        uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  UNIQUE (freezer_id, name)
);

CREATE TABLE IF NOT EXISTS public.cv_samples (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lab_id          uuid NOT NULL REFERENCES public.labs(id) ON DELETE RESTRICT,
  sample_code     text NOT NULL,
  patient_code    text,
  subject_code    text,
  project         text,
  sample_type     text NOT NULL DEFAULT 'tissue',
  subtype         text,
  volume          numeric,
  concentration   numeric,
  units           text DEFAULT 'mL',
  freeze_date     date,
  collection_date date,
  thaw_count      integer NOT NULL DEFAULT 0 CHECK (thaw_count >= 0),
  max_thaws       integer NOT NULL DEFAULT 3 CHECK (max_thaws > 0),
  status          text NOT NULL DEFAULT 'active',
  color           text,
  notes           text,
  box_id          uuid REFERENCES public.cv_boxes(id) ON DELETE SET NULL,
  position_row    integer CHECK (position_row IS NULL OR position_row > 0),
  position_column integer CHECK (position_column IS NULL OR position_column > 0),
  position_label  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_at      timestamptz,
  deleted_by      uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT cv_samples_valid_position CHECK (
    (position_row IS NULL AND position_column IS NULL)
    OR (position_row IS NOT NULL AND position_column IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS public.cv_sample_movements (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sample_id     uuid NOT NULL REFERENCES public.cv_samples(id) ON DELETE CASCADE,
  from_box_id   uuid REFERENCES public.cv_boxes(id) ON DELETE SET NULL,
  to_box_id     uuid REFERENCES public.cv_boxes(id) ON DELETE SET NULL,
  from_position text,
  to_position   text,
  moved_by      uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  moved_at      timestamptz NOT NULL DEFAULT now(),
  notes         text
);

CREATE TABLE IF NOT EXISTS public.cv_freezer_zones (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  freezer_id  uuid NOT NULL REFERENCES public.cv_freezers(id) ON DELETE CASCADE,
  zone_number integer NOT NULL CHECK (zone_number > 0),
  name        text NOT NULL,
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (freezer_id, zone_number)
);

CREATE TABLE IF NOT EXISTS public.cv_rack_zones (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rack_id     uuid NOT NULL REFERENCES public.cv_racks(id) ON DELETE CASCADE,
  zone_number integer NOT NULL CHECK (zone_number > 0),
  name        text NOT NULL,
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rack_id, zone_number)
);

CREATE TABLE IF NOT EXISTS public.cv_settings (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lab_id                uuid NOT NULL UNIQUE REFERENCES public.labs(id) ON DELETE CASCADE,
  default_sample_type   text DEFAULT 'tissue',
  default_temperature   integer DEFAULT -80,
  default_box_rows      integer DEFAULT 9,
  default_box_columns   integer DEFAULT 9,
  default_max_thaws     integer DEFAULT 3,
  language              text DEFAULT 'es' CHECK (language IN ('es', 'en', 'pt')),
  sample_types          text[] DEFAULT ARRAY['tissue','blood','serum','plasma','dna','rna','protein','cells','other'],
  sample_statuses       text[] DEFAULT ARRAY['active','in_use','used','depleted','discarded'],
  box_types             text[] DEFAULT ARRAY['standard','microtube','cryovial','other'],
  box_statuses          text[] DEFAULT ARRAY['active','full','in_use','archived'],
  unit_types            text[] DEFAULT ARRAY['mL','µL','mg','µg','units'],
  default_sample_status text DEFAULT 'active',
  default_box_type      text DEFAULT 'standard',
  default_box_status    text DEFAULT 'active',
  default_units         text DEFAULT 'mL',
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

-- Auditoría propia del módulo (independiente de la de LabFlow).
CREATE TABLE IF NOT EXISTS public.cv_audit_logs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lab_id      uuid NOT NULL REFERENCES public.labs(id) ON DELETE RESTRICT,
  user_id     uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  entity_type text NOT NULL CHECK (entity_type IN ('freezer','box','sample','rack','profile','settings')),
  entity_id   uuid NOT NULL,
  action      text NOT NULL CHECK (action IN ('create','update','delete','move')),
  old_values  jsonb,
  new_values  jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Índices
CREATE INDEX IF NOT EXISTS cv_freezers_lab_idx        ON public.cv_freezers (lab_id);
CREATE INDEX IF NOT EXISTS cv_freezers_sede_idx       ON public.cv_freezers (sede_id);
CREATE INDEX IF NOT EXISTS cv_racks_lab_idx           ON public.cv_racks (lab_id);
CREATE INDEX IF NOT EXISTS cv_racks_freezer_shelf_idx ON public.cv_racks (freezer_id, shelf_number);
CREATE INDEX IF NOT EXISTS cv_boxes_lab_idx           ON public.cv_boxes (lab_id);
CREATE INDEX IF NOT EXISTS cv_boxes_freezer_active_idx ON public.cv_boxes (freezer_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS cv_boxes_rack_idx          ON public.cv_boxes (rack_id);
CREATE INDEX IF NOT EXISTS cv_boxes_rack_shelf_idx    ON public.cv_boxes (rack_id, rack_shelf_number);
CREATE INDEX IF NOT EXISTS cv_samples_lab_active_idx  ON public.cv_samples (lab_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS cv_samples_box_active_idx  ON public.cv_samples (box_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS cv_samples_code_idx        ON public.cv_samples (sample_code);
CREATE INDEX IF NOT EXISTS cv_samples_patient_idx     ON public.cv_samples (patient_code);
CREATE INDEX IF NOT EXISTS cv_samples_project_idx     ON public.cv_samples (project);
CREATE INDEX IF NOT EXISTS cv_samples_status_idx      ON public.cv_samples (status);
CREATE INDEX IF NOT EXISTS cv_movements_sample_idx    ON public.cv_sample_movements (sample_id);
CREATE INDEX IF NOT EXISTS cv_movements_moved_at_idx  ON public.cv_sample_movements (moved_at);
CREATE INDEX IF NOT EXISTS cv_audit_lab_created_idx   ON public.cv_audit_logs (lab_id, created_at DESC);
CREATE INDEX IF NOT EXISTS cv_audit_entity_idx        ON public.cv_audit_logs (entity_type, entity_id, created_at DESC);

-- ------------------------------------------------------------------
-- 2) Lab de cada cosa (sin pasar por RLS) y puerta de la función
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cv_freezer_lab(p_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT lab_id FROM public.cv_freezers WHERE id = p_id; $$;

CREATE OR REPLACE FUNCTION public.cv_rack_lab(p_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT lab_id FROM public.cv_racks WHERE id = p_id; $$;

CREATE OR REPLACE FUNCTION public.cv_rack_freezer(p_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT freezer_id FROM public.cv_racks WHERE id = p_id; $$;

CREATE OR REPLACE FUNCTION public.cv_box_lab(p_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT lab_id FROM public.cv_boxes WHERE id = p_id; $$;

CREATE OR REPLACE FUNCTION public.cv_sample_lab(p_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT lab_id FROM public.cv_samples WHERE id = p_id; $$;

-- Permiso (matriz global + pertenencia al lab) Y el lab tiene la función.
CREATE OR REPLACE FUNCTION public.cv_can(p_key text, p_lab_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT p_lab_id IS NOT NULL
     AND public.has_lab_permission(p_key, p_lab_id)
     AND EXISTS (
       SELECT 1 FROM public.labs l
        WHERE l.id = p_lab_id AND l.activo AND 'cryovault' = ANY (l.features)
     );
$$;

-- ------------------------------------------------------------------
-- 3) Triggers: lab coherente, updated_at, ocupación, auditoría
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cv_set_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  -- Respeta un updated_at fijado a mano (importación) y no lo toca cuando solo
  -- cambia la ocupación de una caja, que es un dato derivado.
  IF NEW.updated_at IS DISTINCT FROM OLD.updated_at THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'occupancy') = (to_jsonb(OLD) - 'occupancy') THEN
    RETURN NEW;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- El lab nunca cambia una vez creado el registro.
CREATE OR REPLACE FUNCTION public.cv_lab_inmutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF NEW.lab_id IS DISTINCT FROM OLD.lab_id THEN
    RAISE EXCEPTION 'No se puede cambiar el laboratorio de un registro.';
  END IF;
  RETURN NEW;
END;
$$;

-- Congelador: lab desde la sede (si la hay) o el lab por defecto de quien escribe.
-- Si la sede es de otro lab, gana la sede: no se puede colar un congelador en un
-- lab ajeno eligiendo su sede.
CREATE OR REPLACE FUNCTION public.cv_freezers_lab() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_sede_lab uuid;
BEGIN
  IF NEW.sede_id IS NOT NULL THEN
    v_sede_lab := public.sede_lab_id(NEW.sede_id);
    IF v_sede_lab IS NULL THEN
      RAISE EXCEPTION 'La sede indicada no existe.';
    END IF;
    IF NEW.lab_id IS NOT NULL AND NEW.lab_id <> v_sede_lab THEN
      RAISE EXCEPTION 'La sede no pertenece al laboratorio del congelador.';
    END IF;
    NEW.lab_id := v_sede_lab;
  END IF;
  NEW.lab_id := COALESCE(NEW.lab_id, public.default_lab());
  IF NEW.lab_id IS NULL THEN
    RAISE EXCEPTION 'No se pudo determinar el laboratorio de este congelador.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.cv_racks_lab() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  NEW.lab_id := public.cv_freezer_lab(NEW.freezer_id);
  IF NEW.lab_id IS NULL THEN
    RAISE EXCEPTION 'Congelador no encontrado.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.cv_boxes_lab() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  NEW.lab_id := public.cv_freezer_lab(NEW.freezer_id);
  IF NEW.lab_id IS NULL THEN
    RAISE EXCEPTION 'Congelador no encontrado.';
  END IF;
  IF NEW.rack_id IS NOT NULL
     AND public.cv_rack_freezer(NEW.rack_id) IS DISTINCT FROM NEW.freezer_id THEN
    RAISE EXCEPTION 'El rack no pertenece al congelador de la caja.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.cv_samples_lab() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_box_lab uuid;
BEGIN
  IF NEW.box_id IS NOT NULL THEN
    v_box_lab := public.cv_box_lab(NEW.box_id);
    IF v_box_lab IS NULL THEN
      RAISE EXCEPTION 'Caja no encontrada o sin permiso';
    END IF;
    IF NEW.lab_id IS NULL THEN
      NEW.lab_id := v_box_lab;
    ELSIF NEW.lab_id <> v_box_lab THEN
      RAISE EXCEPTION 'La caja es de otro laboratorio.';
    END IF;
  END IF;
  NEW.lab_id := COALESCE(NEW.lab_id, public.default_lab());
  IF NEW.lab_id IS NULL THEN
    RAISE EXCEPTION 'No se pudo determinar el laboratorio de esta muestra.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.cv_settings_lab() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  NEW.lab_id := COALESCE(NEW.lab_id, public.default_lab());
  IF NEW.lab_id IS NULL THEN
    RAISE EXCEPTION 'No se pudo determinar el laboratorio.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS cv_freezers_lab ON public.cv_freezers;
CREATE TRIGGER cv_freezers_lab BEFORE INSERT OR UPDATE OF lab_id, sede_id ON public.cv_freezers
  FOR EACH ROW EXECUTE FUNCTION public.cv_freezers_lab();
DROP TRIGGER IF EXISTS cv_racks_lab ON public.cv_racks;
CREATE TRIGGER cv_racks_lab BEFORE INSERT OR UPDATE OF freezer_id ON public.cv_racks
  FOR EACH ROW EXECUTE FUNCTION public.cv_racks_lab();
DROP TRIGGER IF EXISTS cv_boxes_lab ON public.cv_boxes;
CREATE TRIGGER cv_boxes_lab BEFORE INSERT OR UPDATE OF freezer_id, rack_id ON public.cv_boxes
  FOR EACH ROW EXECUTE FUNCTION public.cv_boxes_lab();
DROP TRIGGER IF EXISTS cv_samples_lab ON public.cv_samples;
CREATE TRIGGER cv_samples_lab BEFORE INSERT OR UPDATE OF box_id, lab_id ON public.cv_samples
  FOR EACH ROW EXECUTE FUNCTION public.cv_samples_lab();
DROP TRIGGER IF EXISTS cv_settings_lab ON public.cv_settings;
CREATE TRIGGER cv_settings_lab BEFORE INSERT ON public.cv_settings
  FOR EACH ROW EXECUTE FUNCTION public.cv_settings_lab();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cv_freezers','cv_racks','cv_boxes','cv_samples','cv_settings'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_lab_fijo', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.cv_lab_inmutable()', t || '_lab_fijo', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['cv_freezers','cv_boxes','cv_samples','cv_freezer_zones','cv_rack_zones','cv_settings'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_updated_at', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.cv_set_updated_at()', t || '_updated_at', t);
  END LOOP;
END $$;

-- Ocupación de una caja = celdas distintas ocupadas dentro de sus límites.
CREATE OR REPLACE FUNCTION public.cv_recalculate_box_occupancy(target_box_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF target_box_id IS NULL THEN RETURN; END IF;
  UPDATE public.cv_boxes b
     SET occupancy = COALESCE((
       SELECT COUNT(*)::integer FROM (
         SELECT DISTINCT s.position_row, s.position_column
           FROM public.cv_samples s
          WHERE s.box_id = b.id
            AND s.deleted_at IS NULL
            AND s.position_row IS NOT NULL AND s.position_column IS NOT NULL
            AND s.position_row BETWEEN 1 AND b.rows
            AND s.position_column BETWEEN 1 AND b.columns
       ) placed
     ), 0)
   WHERE b.id = target_box_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.cv_sync_box_occupancy_from_samples() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.cv_recalculate_box_occupancy(NEW.box_id);
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.box_id IS DISTINCT FROM NEW.box_id
       OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at
       OR OLD.position_row IS DISTINCT FROM NEW.position_row
       OR OLD.position_column IS DISTINCT FROM NEW.position_column THEN
      PERFORM public.cv_recalculate_box_occupancy(OLD.box_id);
      PERFORM public.cv_recalculate_box_occupancy(NEW.box_id);
    END IF;
    RETURN NEW;
  ELSE
    PERFORM public.cv_recalculate_box_occupancy(OLD.box_id);
    RETURN OLD;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.cv_sync_box_occupancy_on_box_resize() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF OLD.rows IS DISTINCT FROM NEW.rows OR OLD.columns IS DISTINCT FROM NEW.columns THEN
    PERFORM public.cv_recalculate_box_occupancy(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS cv_sync_box_occupancy ON public.cv_samples;
CREATE TRIGGER cv_sync_box_occupancy AFTER INSERT OR UPDATE OR DELETE ON public.cv_samples
  FOR EACH ROW EXECUTE FUNCTION public.cv_sync_box_occupancy_from_samples();
DROP TRIGGER IF EXISTS cv_recalc_occupancy_on_box_resize ON public.cv_boxes;
CREATE TRIGGER cv_recalc_occupancy_on_box_resize AFTER UPDATE ON public.cv_boxes
  FOR EACH ROW EXECUTE FUNCTION public.cv_sync_box_occupancy_on_box_resize();

-- Auditoría del módulo. Sin sesión (importador, tareas de plataforma) no registra.
CREATE OR REPLACE FUNCTION public.cv_log_audit_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_type text;
  v_id uuid;
  v_lab uuid;
  v_old jsonb;
  v_new jsonb;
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

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cv_freezers','cv_racks','cv_boxes','cv_samples','cv_settings'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_audit', t);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.cv_log_audit_event()', t || '_audit', t);
  END LOOP;
END $$;

-- ------------------------------------------------------------------
-- 4) Operaciones multi-paso (RPC transaccionales)
-- ------------------------------------------------------------------
-- Son SECURITY INVOKER a propósito: las políticas RLS de abajo deciden quién
-- puede tocar qué, y si una actualización no afecta a ninguna fila (por permisos)
-- la operación entera se revierte con "Sin permiso".
CREATE OR REPLACE FUNCTION public.cv_position_label(p_row integer, p_col integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public
AS $$ SELECT chr(64 + p_row) || p_col::text $$;

CREATE OR REPLACE FUNCTION public.cv_assert_cell_free(p_box uuid, p_row integer, p_col integer, p_exclude uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE occupant uuid;
BEGIN
  -- Bloquea la fila de la caja: dos colocaciones simultáneas en la misma caja se
  -- ejecutan una detrás de otra y la segunda ve la celda ya ocupada.
  PERFORM 1 FROM public.cv_boxes WHERE id = p_box AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Caja no encontrada o sin permiso';
  END IF;

  SELECT id INTO occupant
    FROM public.cv_samples
   WHERE box_id = p_box AND position_row = p_row AND position_column = p_col
     AND deleted_at IS NULL AND (p_exclude IS NULL OR id <> p_exclude)
   LIMIT 1;

  IF occupant IS NOT NULL THEN
    RAISE EXCEPTION 'Celda ocupada';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.cv_log_sample_movement(
  p_sample_id uuid, p_from_box uuid, p_to_box uuid,
  p_from_position text, p_to_position text, p_notes text)
RETURNS void
LANGUAGE sql SET search_path = public
AS $$
  INSERT INTO public.cv_sample_movements
    (sample_id, from_box_id, to_box_id, from_position, to_position, moved_by, notes)
  VALUES (p_sample_id, p_from_box, p_to_box, p_from_position, p_to_position, auth.uid(), p_notes)
$$;

CREATE OR REPLACE FUNCTION public.cv_place_sample(
  p_sample_id uuid, p_box_id uuid, p_row integer, p_col integer, p_reason text DEFAULT 'place_sample')
RETURNS void
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE s RECORD; n integer; label text; notes text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;
  IF p_reason NOT IN ('place_sample', 'transfer') THEN RAISE EXCEPTION 'Motivo no válido'; END IF;

  SELECT id, box_id, position_label INTO s
    FROM public.cv_samples WHERE id = p_sample_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Muestra no encontrada'; END IF;

  PERFORM public.cv_assert_cell_free(p_box_id, p_row, p_col, s.id);
  label := public.cv_position_label(p_row, p_col);

  UPDATE public.cv_samples
     SET box_id = p_box_id, position_row = p_row, position_column = p_col,
         position_label = label, status = 'active'
   WHERE id = s.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'Sin permiso para modificar la muestra'; END IF;

  notes := CASE
    WHEN p_reason = 'place_sample' THEN 'place_sample'
    WHEN s.box_id = p_box_id THEN 'move_position'
    ELSE 'transfer_box'
  END;
  PERFORM public.cv_log_sample_movement(s.id, s.box_id, p_box_id, s.position_label, label, notes);
END;
$$;

CREATE OR REPLACE FUNCTION public.cv_move_sample(p_sample_id uuid, p_row integer, p_col integer)
RETURNS void
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE s RECORD; n integer; label text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;

  SELECT id, box_id, status, position_row, position_column, position_label INTO s
    FROM public.cv_samples WHERE id = p_sample_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Muestra no encontrada'; END IF;
  IF s.status <> 'active' THEN RAISE EXCEPTION 'Solo se pueden mover muestras activas'; END IF;
  IF s.box_id IS NULL THEN RAISE EXCEPTION 'La muestra no está en una caja'; END IF;
  IF s.position_row = p_row AND s.position_column = p_col THEN RETURN; END IF;

  PERFORM public.cv_assert_cell_free(s.box_id, p_row, p_col, s.id);
  label := public.cv_position_label(p_row, p_col);

  UPDATE public.cv_samples
     SET position_row = p_row, position_column = p_col, position_label = label
   WHERE id = s.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'Sin permiso para modificar la muestra'; END IF;

  PERFORM public.cv_log_sample_movement(s.id, s.box_id, s.box_id, s.position_label, label, 'move_position');
END;
$$;

CREATE OR REPLACE FUNCTION public.cv_remove_sample_from_box(p_sample_id uuid)
RETURNS void
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE s RECORD; n integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;

  SELECT id, box_id, status, position_label INTO s
    FROM public.cv_samples WHERE id = p_sample_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Muestra no encontrada'; END IF;

  UPDATE public.cv_samples
     SET box_id = NULL, position_row = NULL, position_column = NULL, position_label = NULL,
         status = CASE WHEN status = 'in_use' THEN 'active' ELSE status END
   WHERE id = s.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'Sin permiso para modificar la muestra'; END IF;

  PERFORM public.cv_log_sample_movement(s.id, s.box_id, NULL, s.position_label, NULL, 'remove_from_box');
END;
$$;

CREATE OR REPLACE FUNCTION public.cv_return_sample(p_sample_id uuid, p_row integer, p_col integer)
RETURNS void
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE s RECORD; n integer; label text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;

  SELECT id, box_id INTO s FROM public.cv_samples WHERE id = p_sample_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Muestra no encontrada'; END IF;
  IF s.box_id IS NULL THEN RAISE EXCEPTION 'La muestra no está asociada a una caja'; END IF;

  PERFORM public.cv_assert_cell_free(s.box_id, p_row, p_col, s.id);
  label := public.cv_position_label(p_row, p_col);

  UPDATE public.cv_samples
     SET status = 'active', position_row = p_row, position_column = p_col, position_label = label
   WHERE id = s.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'Sin permiso para modificar la muestra'; END IF;

  PERFORM public.cv_log_sample_movement(s.id, s.box_id, s.box_id, NULL, label, 'return_sample');
END;
$$;

CREATE OR REPLACE FUNCTION public.cv_checkout_samples(p_sample_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE
  s RECORD; n integer;
  checked_out integer := 0; skipped integer := 0; max_thaw_hits integer := 0;
  last_new_thaws integer := 0; last_max_thaws integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;

  FOR s IN
    SELECT id, status, thaw_count, max_thaws, box_id, position_label
      FROM public.cv_samples
     WHERE id = ANY (p_sample_ids) AND deleted_at IS NULL
       FOR UPDATE
  LOOP
    IF s.status = 'in_use' THEN
      skipped := skipped + 1;
      CONTINUE;
    END IF;

    UPDATE public.cv_samples
       SET status = 'in_use', thaw_count = thaw_count + 1,
           position_row = NULL, position_column = NULL, position_label = NULL
     WHERE id = s.id;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN RAISE EXCEPTION 'Sin permiso para modificar la muestra'; END IF;

    PERFORM public.cv_log_sample_movement(s.id, s.box_id, s.box_id, s.position_label, NULL, 'checkout_sample');

    checked_out := checked_out + 1;
    last_new_thaws := s.thaw_count + 1;
    last_max_thaws := s.max_thaws;
    IF s.thaw_count + 1 >= s.max_thaws THEN max_thaw_hits := max_thaw_hits + 1; END IF;
  END LOOP;

  IF checked_out = 0 THEN
    IF skipped > 0 THEN
      RAISE EXCEPTION 'Ninguna muestra seleccionada puede sacarse (ya están en uso).';
    END IF;
    RAISE EXCEPTION 'No se encontró ninguna muestra';
  END IF;

  RETURN jsonb_build_object(
    'checked_out', checked_out, 'skipped', skipped, 'max_thaw_hits', max_thaw_hits,
    'new_thaws', last_new_thaws, 'max_thaws', last_max_thaws);
END;
$$;

CREATE OR REPLACE FUNCTION public.cv_checkout_box(p_box_id uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE
  s RECORD; n integer; sample_count integer := 0;
  warned_new integer := NULL; warned_max integer := NULL;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;

  UPDATE public.cv_boxes SET status = 'in_use' WHERE id = p_box_id AND deleted_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'Caja no encontrada o sin permiso'; END IF;

  FOR s IN
    SELECT id, thaw_count, max_thaws FROM public.cv_samples
     WHERE box_id = p_box_id AND deleted_at IS NULL FOR UPDATE
  LOOP
    UPDATE public.cv_samples SET status = 'in_use', thaw_count = thaw_count + 1 WHERE id = s.id;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN RAISE EXCEPTION 'Sin permiso para modificar la muestra'; END IF;
    sample_count := sample_count + 1;
    IF s.thaw_count + 1 >= s.max_thaws THEN
      warned_new := s.thaw_count + 1;
      warned_max := s.max_thaws;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'sample_count', sample_count,
    'warned', CASE WHEN warned_new IS NULL THEN NULL
                   ELSE jsonb_build_object('new_thaws', warned_new, 'max_thaws', warned_max) END);
END;
$$;

CREATE OR REPLACE FUNCTION public.cv_return_box(p_box_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE n integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;

  UPDATE public.cv_samples SET status = 'active'
   WHERE box_id = p_box_id AND status = 'in_use' AND deleted_at IS NULL;

  UPDATE public.cv_boxes SET status = 'active' WHERE id = p_box_id AND deleted_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'Caja no encontrada o sin permiso'; END IF;
END;
$$;

-- ------------------------------------------------------------------
-- 5) RLS
-- ------------------------------------------------------------------
ALTER TABLE public.cv_freezers         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cv_racks            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cv_boxes            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cv_samples          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cv_sample_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cv_freezer_zones    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cv_rack_zones       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cv_settings         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cv_audit_logs       ENABLE ROW LEVEL SECURITY;

-- Congeladores
DROP POLICY IF EXISTS cv_freezers_select ON public.cv_freezers;
DROP POLICY IF EXISTS cv_freezers_insert ON public.cv_freezers;
DROP POLICY IF EXISTS cv_freezers_update ON public.cv_freezers;
DROP POLICY IF EXISTS cv_freezers_delete ON public.cv_freezers;
CREATE POLICY cv_freezers_select ON public.cv_freezers FOR SELECT TO authenticated
  USING (public.cv_can('cryovault.view', lab_id));
CREATE POLICY cv_freezers_insert ON public.cv_freezers FOR INSERT TO authenticated
  WITH CHECK (public.cv_can('cryovault.freezers', lab_id));
CREATE POLICY cv_freezers_update ON public.cv_freezers FOR UPDATE TO authenticated
  USING (public.cv_can('cryovault.freezers', lab_id))
  WITH CHECK (public.cv_can('cryovault.freezers', lab_id));
CREATE POLICY cv_freezers_delete ON public.cv_freezers FOR DELETE TO authenticated
  USING (public.cv_can('cryovault.freezers', lab_id));

-- Racks
DROP POLICY IF EXISTS cv_racks_select ON public.cv_racks;
DROP POLICY IF EXISTS cv_racks_insert ON public.cv_racks;
DROP POLICY IF EXISTS cv_racks_update ON public.cv_racks;
DROP POLICY IF EXISTS cv_racks_delete ON public.cv_racks;
CREATE POLICY cv_racks_select ON public.cv_racks FOR SELECT TO authenticated
  USING (public.cv_can('cryovault.view', lab_id));
CREATE POLICY cv_racks_insert ON public.cv_racks FOR INSERT TO authenticated
  WITH CHECK (public.cv_can('cryovault.manage', public.cv_freezer_lab(freezer_id)));
CREATE POLICY cv_racks_update ON public.cv_racks FOR UPDATE TO authenticated
  USING (public.cv_can('cryovault.manage', lab_id))
  WITH CHECK (public.cv_can('cryovault.manage', public.cv_freezer_lab(freezer_id)));
CREATE POLICY cv_racks_delete ON public.cv_racks FOR DELETE TO authenticated
  USING (public.cv_can('cryovault.manage', lab_id));

-- Cajas (sin DELETE: se dan de baja con deleted_at, como en CryoVault)
DROP POLICY IF EXISTS cv_boxes_select ON public.cv_boxes;
DROP POLICY IF EXISTS cv_boxes_insert ON public.cv_boxes;
DROP POLICY IF EXISTS cv_boxes_update ON public.cv_boxes;
CREATE POLICY cv_boxes_select ON public.cv_boxes FOR SELECT TO authenticated
  USING (public.cv_can('cryovault.view', lab_id));
CREATE POLICY cv_boxes_insert ON public.cv_boxes FOR INSERT TO authenticated
  WITH CHECK (public.cv_can('cryovault.manage', public.cv_freezer_lab(freezer_id)));
CREATE POLICY cv_boxes_update ON public.cv_boxes FOR UPDATE TO authenticated
  USING (public.cv_can('cryovault.manage', lab_id))
  WITH CHECK (public.cv_can('cryovault.manage', public.cv_freezer_lab(freezer_id)));

-- Muestras (sin DELETE: baja lógica)
DROP POLICY IF EXISTS cv_samples_select ON public.cv_samples;
DROP POLICY IF EXISTS cv_samples_insert ON public.cv_samples;
DROP POLICY IF EXISTS cv_samples_update ON public.cv_samples;
CREATE POLICY cv_samples_select ON public.cv_samples FOR SELECT TO authenticated
  USING (public.cv_can('cryovault.view', lab_id));
CREATE POLICY cv_samples_insert ON public.cv_samples FOR INSERT TO authenticated
  WITH CHECK (public.cv_can('cryovault.manage', lab_id));
CREATE POLICY cv_samples_update ON public.cv_samples FOR UPDATE TO authenticated
  USING (public.cv_can('cryovault.manage', lab_id))
  WITH CHECK (public.cv_can('cryovault.manage', lab_id));

-- Movimientos (lab de la muestra)
DROP POLICY IF EXISTS cv_movements_select ON public.cv_sample_movements;
DROP POLICY IF EXISTS cv_movements_insert ON public.cv_sample_movements;
CREATE POLICY cv_movements_select ON public.cv_sample_movements FOR SELECT TO authenticated
  USING (public.cv_can('cryovault.view', public.cv_sample_lab(sample_id)));
CREATE POLICY cv_movements_insert ON public.cv_sample_movements FOR INSERT TO authenticated
  WITH CHECK (public.cv_can('cryovault.manage', public.cv_sample_lab(sample_id)));

-- Zonas
DROP POLICY IF EXISTS cv_freezer_zones_select ON public.cv_freezer_zones;
DROP POLICY IF EXISTS cv_freezer_zones_write ON public.cv_freezer_zones;
CREATE POLICY cv_freezer_zones_select ON public.cv_freezer_zones FOR SELECT TO authenticated
  USING (public.cv_can('cryovault.view', public.cv_freezer_lab(freezer_id)));
CREATE POLICY cv_freezer_zones_write ON public.cv_freezer_zones FOR ALL TO authenticated
  USING (public.cv_can('cryovault.manage', public.cv_freezer_lab(freezer_id)))
  WITH CHECK (public.cv_can('cryovault.manage', public.cv_freezer_lab(freezer_id)));

DROP POLICY IF EXISTS cv_rack_zones_select ON public.cv_rack_zones;
DROP POLICY IF EXISTS cv_rack_zones_write ON public.cv_rack_zones;
CREATE POLICY cv_rack_zones_select ON public.cv_rack_zones FOR SELECT TO authenticated
  USING (public.cv_can('cryovault.view', public.cv_rack_lab(rack_id)));
CREATE POLICY cv_rack_zones_write ON public.cv_rack_zones FOR ALL TO authenticated
  USING (public.cv_can('cryovault.manage', public.cv_rack_lab(rack_id)))
  WITH CHECK (public.cv_can('cryovault.manage', public.cv_rack_lab(rack_id)));

-- Ajustes del módulo
DROP POLICY IF EXISTS cv_settings_select ON public.cv_settings;
DROP POLICY IF EXISTS cv_settings_insert ON public.cv_settings;
DROP POLICY IF EXISTS cv_settings_update ON public.cv_settings;
CREATE POLICY cv_settings_select ON public.cv_settings FOR SELECT TO authenticated
  USING (public.cv_can('cryovault.view', lab_id));
CREATE POLICY cv_settings_insert ON public.cv_settings FOR INSERT TO authenticated
  WITH CHECK (public.cv_can('cryovault.freezers', lab_id));
CREATE POLICY cv_settings_update ON public.cv_settings FOR UPDATE TO authenticated
  USING (public.cv_can('cryovault.freezers', lab_id))
  WITH CHECK (public.cv_can('cryovault.freezers', lab_id));

-- Auditoría: solo lectura para quien ve el módulo; escribe el trigger.
DROP POLICY IF EXISTS cv_audit_select ON public.cv_audit_logs;
CREATE POLICY cv_audit_select ON public.cv_audit_logs FOR SELECT TO authenticated
  USING (public.cv_can('cryovault.view', lab_id));

-- ------------------------------------------------------------------
-- 6) Privilegios
-- ------------------------------------------------------------------
REVOKE ALL ON public.cv_freezers, public.cv_racks, public.cv_boxes, public.cv_samples,
              public.cv_sample_movements, public.cv_freezer_zones, public.cv_rack_zones,
              public.cv_settings, public.cv_audit_logs FROM PUBLIC, anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.cv_freezers, public.cv_racks,
      public.cv_freezer_zones, public.cv_rack_zones, public.cv_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.cv_boxes, public.cv_samples TO authenticated;
GRANT SELECT, INSERT ON public.cv_sample_movements TO authenticated;
GRANT SELECT ON public.cv_audit_logs TO authenticated;

REVOKE ALL ON FUNCTION
  public.cv_freezer_lab(uuid), public.cv_rack_lab(uuid), public.cv_rack_freezer(uuid),
  public.cv_box_lab(uuid), public.cv_sample_lab(uuid), public.cv_can(text, uuid),
  public.cv_position_label(integer, integer),
  public.cv_assert_cell_free(uuid, integer, integer, uuid),
  public.cv_log_sample_movement(uuid, uuid, uuid, text, text, text),
  public.cv_place_sample(uuid, uuid, integer, integer, text),
  public.cv_move_sample(uuid, integer, integer),
  public.cv_remove_sample_from_box(uuid),
  public.cv_return_sample(uuid, integer, integer),
  public.cv_checkout_samples(uuid[]), public.cv_checkout_box(uuid), public.cv_return_box(uuid),
  public.cv_recalculate_box_occupancy(uuid)
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
  public.cv_freezer_lab(uuid), public.cv_rack_lab(uuid), public.cv_rack_freezer(uuid),
  public.cv_box_lab(uuid), public.cv_sample_lab(uuid), public.cv_can(text, uuid),
  public.cv_position_label(integer, integer),
  public.cv_assert_cell_free(uuid, integer, integer, uuid),
  public.cv_log_sample_movement(uuid, uuid, uuid, text, text, text),
  public.cv_place_sample(uuid, uuid, integer, integer, text),
  public.cv_move_sample(uuid, integer, integer),
  public.cv_remove_sample_from_box(uuid),
  public.cv_return_sample(uuid, integer, integer),
  public.cv_checkout_samples(uuid[]), public.cv_checkout_box(uuid), public.cv_return_box(uuid)
  TO authenticated;
-- cv_recalculate_box_occupancy solo la llaman los triggers (SECURITY DEFINER).

COMMENT ON TABLE public.cv_samples IS
  'CryoVault: muestras criopreservadas. Aisladas por lab_id; baja lógica con deleted_at.';
COMMENT ON TABLE public.cv_audit_logs IS
  'CryoVault: auditoría propia del módulo, independiente de la de LabFlow.';

-- Inventario de anticuerpos de citometría (fase 2).
-- =================================================================
-- Separado de `inventory` (reactivos generales) y de CryoVault (muestras).
--   ab_products   referencia comercial (marcador + fluorocromo + clon + casa)
--   ab_vials      unidad física: lote, caducidad, ubicación, estado
-- Más la configuración del citómetro como DATOS (para el diseñador de paneles
-- de la fase 4 y para buscar por detector):
--   cytometers, cytometer_detectors, fluorochromes, fluorochrome_aliases,
--   detector_fluorochromes
--
-- LA ASIGNACIÓN FLUOROCROMO -> DETECTOR ES LA DE LA HOJA "Panel 1" Y ESTÁ SIN
-- VERIFICAR contra la configuración oficial de Cytek (verified = false).
--
-- Vuelta atrás: supabase/rollback/20261128100000_anticuerpos_inventario_down.sql

-- ------------------------------------------------------------------
-- 0) Permisos nuevos
-- ------------------------------------------------------------------
INSERT INTO public.permissions (key, label, description, category, sort_order) VALUES
  ('antibodies.view',   'Ver anticuerpos',        'Inventario de anticuerpos de citometría',        'Citometría', 210),
  ('antibodies.manage', 'Gestionar anticuerpos',  'Altas, ediciones y bajas de productos y viales', 'Citometría', 220),
  ('panels.manage',     'Gestionar paneles',      'Crear paneles y editar la configuración del citómetro', 'Citometría', 230)
ON CONFLICT (key) DO UPDATE
  SET label = EXCLUDED.label, description = EXCLUDED.description,
      category = EXCLUDED.category, sort_order = EXCLUDED.sort_order;

INSERT INTO public.role_permissions (role, permission_key, allowed)
SELECT 'Admin', key, true FROM public.permissions
 WHERE key IN ('antibodies.view', 'antibodies.manage', 'panels.manage')
ON CONFLICT (role, permission_key) DO NOTHING;

INSERT INTO public.role_permissions (role, permission_key, allowed)
SELECT r.role, p.key,
       CASE WHEN r.role = 'Account Manager' THEN true
            ELSE p.key = 'antibodies.view' END
  FROM (VALUES ('Account Manager'), ('Requester')) AS r(role)
  CROSS JOIN public.permissions p
 WHERE p.key IN ('antibodies.view', 'antibodies.manage', 'panels.manage')
ON CONFLICT (role, permission_key) DO NOTHING;

-- ------------------------------------------------------------------
-- 1) Utilidades
-- ------------------------------------------------------------------
-- Normaliza un nombre para comparar: "PE-Fire 810", "PE/Fire810" -> "pefire810".
CREATE OR REPLACE FUNCTION public.ab_norm(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT lower(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g'));
$$;

CREATE OR REPLACE FUNCTION public.ab_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------
-- 2) Configuración del citómetro (datos)
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cytometers (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  description text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.cytometer_detectors (
  cytometer_id text NOT NULL REFERENCES public.cytometers(id) ON DELETE CASCADE,
  detector     text NOT NULL,                 -- V1, B14, R8, UV3...
  laser_nm     integer NOT NULL,              -- 355, 405, 488, 561, 640
  laser_name   text NOT NULL,                 -- Violet, Blue, Red, UV, YellowGreen
  sort_order   integer NOT NULL,
  center_nm    numeric,                       -- sin rellenar hasta verificar
  bandwidth_nm numeric,
  PRIMARY KEY (cytometer_id, detector)
);

CREATE TABLE IF NOT EXISTS public.fluorochromes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  verified   boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS fluorochromes_norm_uniq
  ON public.fluorochromes (public.ab_norm(name));

-- Variantes de escritura: "AF 488", "PB"...
CREATE TABLE IF NOT EXISTS public.fluorochrome_aliases (
  alias_norm     text PRIMARY KEY,
  alias          text NOT NULL,
  fluorochrome_id uuid NOT NULL REFERENCES public.fluorochromes(id) ON DELETE CASCADE
);

-- Fluorocromos que caen en cada detector. Un fluorocromo, un detector por citómetro.
CREATE TABLE IF NOT EXISTS public.detector_fluorochromes (
  cytometer_id    text NOT NULL,
  detector        text NOT NULL,
  fluorochrome_id uuid NOT NULL REFERENCES public.fluorochromes(id) ON DELETE CASCADE,
  verified        boolean NOT NULL DEFAULT false,
  -- Se lista como alternativa del detector en la hoja de Excel del panel.
  show_in_sheet   boolean NOT NULL DEFAULT false,
  note            text,
  PRIMARY KEY (cytometer_id, fluorochrome_id),
  FOREIGN KEY (cytometer_id, detector)
    REFERENCES public.cytometer_detectors (cytometer_id, detector) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS detector_fluorochromes_det_idx
  ON public.detector_fluorochromes (cytometer_id, detector);

CREATE OR REPLACE FUNCTION public.ab_fluorochrome_id(p text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(
    (SELECT id FROM public.fluorochromes WHERE public.ab_norm(name) = public.ab_norm(p)),
    (SELECT fluorochrome_id FROM public.fluorochrome_aliases WHERE alias_norm = public.ab_norm(p))
  );
$$;

-- ------------------------------------------------------------------
-- 3) Productos y viales
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ab_products (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lab_id           uuid REFERENCES public.labs(id) ON DELETE SET NULL,
  marker           text NOT NULL,
  fluorochrome_id  uuid REFERENCES public.fluorochromes(id) ON DELETE SET NULL,
  clone            text,
  host_target      text,                      -- p. ej. Mouse anti-Human
  isotype          text,
  vendor_name      text,
  catalog_number   text,
  format           text,                      -- 25 tests, 100 tests, 50 µg
  -- Sin precio: se obtiene de los pedidos de LabFlow (ab_last_prices).
  working_dilution integer CHECK (working_dilution IS NULL OR working_dilution > 0), -- 1:N
  titrated_on      date,
  titrated_by      text,
  notes            text,
  seeded           boolean NOT NULL DEFAULT false,  -- precargado desde hojas, sin vial
  created_by       uuid DEFAULT auth.uid(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ab_products_ref_uniq
  ON public.ab_products (lower(vendor_name), lower(catalog_number))
  WHERE vendor_name IS NOT NULL AND catalog_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS ab_products_marker_idx ON public.ab_products (lower(marker));
CREATE INDEX IF NOT EXISTS ab_products_fluor_idx ON public.ab_products (fluorochrome_id);

CREATE TABLE IF NOT EXISTS public.ab_marker_aliases (
  alias_norm text PRIMARY KEY,
  alias      text NOT NULL,
  marker     text NOT NULL                    -- nombre canónico: CXCR3
);

CREATE TABLE IF NOT EXISTS public.ab_vials (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id     uuid NOT NULL REFERENCES public.ab_products(id) ON DELETE CASCADE,
  sede_id        text REFERENCES public.sedes(id) ON DELETE SET NULL,
  lot            text,
  received_at    date,
  expires_at     date,
  opened_at      date,
  location       text,                        -- nevera, caja
  status         text NOT NULL DEFAULT 'sealed'
                 CHECK (status IN ('sealed', 'open', 'low', 'empty')),
  request_id     uuid REFERENCES public.requests(id) ON DELETE SET NULL,
  request_item_id uuid REFERENCES public.request_items(id) ON DELETE SET NULL,
  notes          text,
  created_by     uuid DEFAULT auth.uid(),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ab_vials_product_idx ON public.ab_vials (product_id);
CREATE INDEX IF NOT EXISTS ab_vials_request_idx ON public.ab_vials (request_id);
CREATE INDEX IF NOT EXISTS ab_vials_expiry_idx ON public.ab_vials (expires_at) WHERE status <> 'empty';

CREATE TRIGGER ab_products_touch BEFORE UPDATE ON public.ab_products
  FOR EACH ROW EXECUTE FUNCTION public.ab_touch_updated_at();

CREATE OR REPLACE FUNCTION public.ab_vials_before_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  -- Al abrirlo (o gastarlo) sin fecha de apertura, se apunta hoy.
  IF NEW.status IN ('open', 'low', 'empty') AND NEW.opened_at IS NULL THEN
    NEW.opened_at := current_date;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ab_vials_before_write BEFORE INSERT OR UPDATE ON public.ab_vials
  FOR EACH ROW EXECUTE FUNCTION public.ab_vials_before_write();

-- Un producto ya no está "precargado" en cuanto tiene algún vial.
CREATE OR REPLACE FUNCTION public.ab_vials_unseed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.ab_products SET seeded = false WHERE id = NEW.product_id AND seeded;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ab_vials_unseed AFTER INSERT ON public.ab_vials
  FOR EACH ROW EXECUTE FUNCTION public.ab_vials_unseed();

-- ------------------------------------------------------------------
-- 4) RLS
-- ------------------------------------------------------------------
ALTER TABLE public.cytometers            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cytometer_detectors   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fluorochromes         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fluorochrome_aliases  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.detector_fluorochromes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ab_products           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ab_marker_aliases     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ab_vials              ENABLE ROW LEVEL SECURITY;

-- Configuración: la lee quien ve anticuerpos; la edita quien gestiona paneles.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cytometers', 'cytometer_detectors', 'fluorochromes',
                           'fluorochrome_aliases', 'detector_fluorochromes']
  LOOP
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.has_permission(''antibodies.view''))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.has_permission(''panels.manage'')) WITH CHECK (public.has_permission(''panels.manage''))', t || '_write', t);
  END LOOP;
END $$;

-- Alias de marcador: se editan con antibodies.manage.
CREATE POLICY ab_marker_aliases_select ON public.ab_marker_aliases
  FOR SELECT TO authenticated USING (public.has_permission('antibodies.view'));
CREATE POLICY ab_marker_aliases_write ON public.ab_marker_aliases
  FOR ALL TO authenticated
  USING (public.has_permission('antibodies.manage'))
  WITH CHECK (public.has_permission('antibodies.manage'));

-- Productos: de todo el mundo (lab_id nulo) o de los labs del usuario.
CREATE POLICY ab_products_select ON public.ab_products
  FOR SELECT TO authenticated
  USING (
    public.has_permission('antibodies.view')
    AND (public.am_i_owner() OR public.is_admin()
         OR lab_id IS NULL OR public.user_in_lab(lab_id))
  );
CREATE POLICY ab_products_insert ON public.ab_products
  FOR INSERT TO authenticated
  WITH CHECK (public.has_permission('antibodies.manage'));
CREATE POLICY ab_products_update ON public.ab_products
  FOR UPDATE TO authenticated
  USING (public.has_permission('antibodies.manage'))
  WITH CHECK (public.has_permission('antibodies.manage'));
CREATE POLICY ab_products_delete ON public.ab_products
  FOR DELETE TO authenticated
  USING (public.has_permission('antibodies.manage'));

-- Viales: misma visibilidad que el inventario general (por sede).
CREATE POLICY ab_vials_select ON public.ab_vials
  FOR SELECT TO authenticated
  USING (
    public.has_permission('antibodies.view')
    AND (public.am_i_owner() OR public.is_admin()
         OR sede_id IS NULL OR public.user_in_lab(public.sede_lab_id(sede_id)))
  );
CREATE POLICY ab_vials_insert ON public.ab_vials
  FOR INSERT TO authenticated
  WITH CHECK (public.has_permission('antibodies.manage') OR public.has_permission('reception.receive'));
CREATE POLICY ab_vials_update ON public.ab_vials
  FOR UPDATE TO authenticated
  USING (public.has_permission('antibodies.manage'))
  WITH CHECK (public.has_permission('antibodies.manage'));
CREATE POLICY ab_vials_delete ON public.ab_vials
  FOR DELETE TO authenticated
  USING (public.has_permission('antibodies.manage'));

REVOKE ALL ON FUNCTION public.ab_fluorochrome_id(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ab_fluorochrome_id(text) TO authenticated;

-- ------------------------------------------------------------------
-- 5) Datos de partida: Northern Lights 3L (16V-14B-8R)
-- ------------------------------------------------------------------
INSERT INTO public.cytometers (id, name, description) VALUES
  ('nl3l', 'Cytek Aurora 3L (Granada)',
   'Equivalente al Northern Lights 3L 16V-14B-8R: láseres 405, 488 y 640. Se puede ampliar con UV o YG añadiendo detectores.')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.cytometer_detectors (cytometer_id, detector, laser_nm, laser_name, sort_order)
SELECT 'nl3l', 'V' || n, 405, 'Violet', n FROM generate_series(1, 16) n
UNION ALL SELECT 'nl3l', 'B' || n, 488, 'Blue', 100 + n FROM generate_series(1, 14) n
UNION ALL SELECT 'nl3l', 'R' || n, 640, 'Red', 200 + n FROM generate_series(1, 8) n
ON CONFLICT DO NOTHING;

-- Longitud de onda central de cada detector (nm), leída del eje del visor de
-- Cytek Cloud para la configuración 3L 16V-14B-8R. El ancho de banda queda sin rellenar.
UPDATE public.cytometer_detectors d
   SET center_nm = v.c
  FROM (VALUES
  ('V1', 428), ('V2', 443), ('V3', 458), ('V4', 473), ('V5', 508), ('V6', 525), ('V7', 542), ('V8', 581), ('V9', 598), ('V10', 615), ('V11', 664), ('V12', 692), ('V13', 720), ('V14', 750), ('V15', 780), ('V16', 812),
  ('B1', 508), ('B2', 525), ('B3', 542), ('B4', 581), ('B5', 598), ('B6', 615), ('B7', 661), ('B8', 679), ('B9', 697), ('B10', 717), ('B11', 738), ('B12', 760), ('B13', 783), ('B14', 812),
  ('R1', 661), ('R2', 679), ('R3', 697), ('R4', 717), ('R5', 738), ('R6', 760), ('R7', 783), ('R8', 812)
) AS v(det, c)
 WHERE d.cytometer_id = 'nl3l' AND d.detector = v.det;

-- Detector -> fluorocromos, tal cual la hoja "Panel 1". SIN VERIFICAR.
-- Incoherencias de la hoja resueltas provisionalmente (revisar):
--   SuperBright 645 solo en V11 (en la hoja salía también en V10); en V10 se
--   pone SuperBright 600. RB744 solo en B10 (repetido en B12). Zombie NIR en R5
--   BB700 y «Brilliant Blue 700» son el mismo fluorocromo: queda solo en B9.
--   (la lista de la derecha lo pone en R6).
CREATE TEMP TABLE _ab_m ON COMMIT DROP AS
SELECT * FROM (VALUES
  ('V1','BV421'),
  ('V2','Alexa Fluor 405'), ('V2','SuperBright 436'),
  ('V3','Pacific Blue'), ('V3','VioBlue'), ('V3','eFluor 450'), ('V3','BD Horizon V450'),
  ('V4','BV480'),
  ('V5','eFluor 506'),
  ('V6','Live/Dead Aqua'),
  ('V7','BV510'), ('V7','VioGreen'), ('V7','BD Horizon V500'),
  ('V8','BV570'), ('V8','Pacific Orange'),
  ('V10','BV605'), ('V10','SuperBright 600'), ('V10','eVolve 605'),
  ('V11','BV650'), ('V11','SuperBright 645'), ('V11','eVolve 655'),
  ('V13','BV711'), ('V13','SuperBright 702'), ('V13','Qdot 705'),
  ('V14','BV750'),
  ('V15','BV785'),
  ('B2','Alexa Fluor 488'), ('B2','FITC'), ('B2','Vio 515'), ('B2','BB515'),
  ('B3','RB545'), ('B3','Spark Blue 550'),
  ('B4','PE'),
  ('B6','RB613'), ('B6','PE/Dazzle 594'), ('B6','PE-eFluor 610'), ('B6','PE-Texas Red'), ('B6','PE-Alexa Fluor 610'),
  ('B7','PE-Fire 640'),
  ('B8','PE-Cy5'), ('B8','PerCP'), ('B8','RB670'),
  ('B9','PerCP-Cy5.5'), ('B9','RB705'), ('B9','PE-Fire 700'), ('B9','BB700'),
  ('B10','PerCP-eFluor 710'), ('B10','PerCP-Vio 700'), ('B10','RB744'),
  ('B13','PE-Cy7'), ('B13','PE-Vio 770'), ('B13','RB780'),
  ('B14','PE-Fire 810'),
  ('R1','APC'),
  ('R2','Alexa Fluor 647'), ('R2','Vio 667'), ('R2','sVio 667'), ('R2','eFluor 660'),
  ('R3','APC-Cy5.5'), ('R3','Spark NIR 685'),
  ('R4','APC-R700'), ('R4','Alexa Fluor 700'),
  ('R5','Zombie NIR'),
  ('R7','APC/Fire 750'), ('R7','APC-Cy7'), ('R7','APC-Vio 770'), ('R7','APC-eFluor 780'),
  ('R8','APC-Fire 810')
) AS m(detector, fluor);

INSERT INTO public.fluorochromes (name, verified)
SELECT DISTINCT fluor, false FROM _ab_m
ON CONFLICT DO NOTHING;

INSERT INTO public.detector_fluorochromes (cytometer_id, detector, fluorochrome_id, verified, show_in_sheet, note)
SELECT 'nl3l', m.detector, f.id, false, true,
       CASE WHEN m.fluor IN ('SuperBright 600', 'SuperBright 645', 'RB744', 'Zombie NIR')
            THEN 'Asignación dudosa en la hoja original: revisar' END
  FROM _ab_m m
  JOIN public.fluorochromes f ON public.ab_norm(f.name) = public.ab_norm(m.fluor)
ON CONFLICT DO NOTHING;

-- Alias de fluorocromo (variantes vistas en las hojas)
WITH a(alias, canon) AS (VALUES
  ('AF 488', 'Alexa Fluor 488'), ('AF488', 'Alexa Fluor 488'),
  ('AF 647', 'Alexa Fluor 647'), ('AF647', 'Alexa Fluor 647'),
  ('AF 700', 'Alexa Fluor 700'), ('AF700', 'Alexa Fluor 700'),
  ('Alexa 405', 'Alexa Fluor 405'), ('AF 405', 'Alexa Fluor 405'),
  ('PB', 'Pacific Blue'),
  ('Brilliant Blue 700', 'BB700'),
  ('BV786', 'BV785'), ('BV 785', 'BV785'),
  ('SB550', 'Spark Blue 550'),
  ('SB436', 'SuperBright 436'), ('SB600', 'SuperBright 600'),
  ('SB645', 'SuperBright 645'), ('SB702', 'SuperBright 702'),
  ('Live/Dead Fixable Aqua', 'Live/Dead Aqua'),
  ('APC/Cy7', 'APC-Cy7'), ('PE/Cy7', 'PE-Cy7'), ('PE/Cy5', 'PE-Cy5'),
  ('PerCP/Cy5.5', 'PerCP-Cy5.5'),
  ('APC-R700', 'APC-R700'), ('BD Horizon V450', 'BD Horizon V450')
)
INSERT INTO public.fluorochrome_aliases (alias_norm, alias, fluorochrome_id)
SELECT public.ab_norm(a.alias), a.alias, f.id
  FROM a
  JOIN public.fluorochromes f ON public.ab_norm(f.name) = public.ab_norm(a.canon)
 WHERE public.ab_norm(a.alias) <> public.ab_norm(f.name)
ON CONFLICT DO NOTHING;

-- Alias de marcador de los ejemplos del encargo
INSERT INTO public.ab_marker_aliases (alias_norm, alias, marker) VALUES
  ('cd183', 'CD183', 'CXCR3'),
  ('cd294', 'CD294', 'CRTH2')
ON CONFLICT DO NOTHING;

-- Anticuerpos: cajas
-- =================================================================
-- Hasta ahora la caja era un texto libre en el anticuerpo y la ubicación otro
-- texto libre en cada vial: había que escribir el nombre cada vez y cualquier
-- errata creaba una «caja» distinta. Desde aquí las cajas son una lista propia
-- (nombre, color, sede) y cada vial físico está en una de ellas.
--
--   · ab_boxes: una caja por nombre dentro de un lab y una sede.
--   · ab_vials.box_id: la caja del vial. Si se borra la caja, el vial se queda
--     sin caja (no se borra).
--   · ab_products.box sigue siendo el nombre de la caja habitual del anticuerpo:
--     es la que se propone al añadir un vial.
--
-- Depende de 20261129113000 (citometría por lab) y 20261130150000 (papelera).

CREATE TABLE IF NOT EXISTS public.ab_boxes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lab_id uuid REFERENCES public.labs(id) ON DELETE CASCADE,
  sede_id text REFERENCES public.sedes(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (btrim(name) <> ''),
  color text,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.ab_boxes IS 'Cajas en las que se guardan los viales de anticuerpo';
COMMENT ON COLUMN public.ab_boxes.color IS 'Clave de color para reconocerla (amarillo, rojo…); la paleta está en la app';

-- El mismo nombre no se repite dentro de un lab y una sede (sin mirar mayúsculas).
CREATE UNIQUE INDEX IF NOT EXISTS ab_boxes_nombre_unico
  ON public.ab_boxes (lab_id, COALESCE(sede_id, ''), lower(btrim(name)));
CREATE INDEX IF NOT EXISTS ab_boxes_lab_id_idx ON public.ab_boxes (lab_id);

-- ------------------------------------------------------------------
-- Lab de la caja: el de su sede; si no tiene sede, el del usuario.
-- ------------------------------------------------------------------
-- Se llama así para ejecutarse antes que fill_lab_ab_boxes (orden alfabético).
CREATE OR REPLACE FUNCTION public.ab_boxes_sede_lab()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Una caja no cambia de lab: sus viales seguirían apuntando a ella desde el otro.
  IF TG_OP = 'UPDATE' AND NEW.lab_id IS DISTINCT FROM OLD.lab_id THEN
    RAISE EXCEPTION 'No se puede cambiar el laboratorio de una caja.';
  END IF;
  NEW.name := btrim(NEW.name);
  IF NEW.sede_id IS NOT NULL THEN
    IF NEW.lab_id IS NULL THEN
      NEW.lab_id := public.sede_lab_id(NEW.sede_id);
    ELSIF public.sede_lab_id(NEW.sede_id) IS DISTINCT FROM NEW.lab_id THEN
      RAISE EXCEPTION 'La sede no es del laboratorio de la caja.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ab_boxes_sede_lab() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ab_boxes_sede_lab ON public.ab_boxes;
CREATE TRIGGER ab_boxes_sede_lab BEFORE INSERT OR UPDATE OF sede_id, lab_id, name ON public.ab_boxes
  FOR EACH ROW EXECUTE FUNCTION public.ab_boxes_sede_lab();
DROP TRIGGER IF EXISTS fill_lab_ab_boxes ON public.ab_boxes;
CREATE TRIGGER fill_lab_ab_boxes BEFORE INSERT ON public.ab_boxes
  FOR EACH ROW EXECUTE FUNCTION public.fill_lab_default();
DROP TRIGGER IF EXISTS ab_boxes_touch ON public.ab_boxes;
CREATE TRIGGER ab_boxes_touch BEFORE UPDATE ON public.ab_boxes
  FOR EACH ROW EXECUTE FUNCTION public.ab_touch_updated_at();

-- ------------------------------------------------------------------
-- Permisos: como los anticuerpos (ver / gestionar, por lab, con la función).
-- ------------------------------------------------------------------
ALTER TABLE public.ab_boxes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ab_boxes FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ab_boxes TO authenticated;

DROP POLICY IF EXISTS ab_boxes_select ON public.ab_boxes;
DROP POLICY IF EXISTS ab_boxes_insert ON public.ab_boxes;
DROP POLICY IF EXISTS ab_boxes_update ON public.ab_boxes;
DROP POLICY IF EXISTS ab_boxes_delete ON public.ab_boxes;
CREATE POLICY ab_boxes_select ON public.ab_boxes
  FOR SELECT TO authenticated USING (public.has_lab_permission('antibodies.view', lab_id));
CREATE POLICY ab_boxes_insert ON public.ab_boxes
  FOR INSERT TO authenticated WITH CHECK (public.has_lab_permission('antibodies.manage', lab_id));
CREATE POLICY ab_boxes_update ON public.ab_boxes
  FOR UPDATE TO authenticated
  USING (public.has_lab_permission('antibodies.manage', lab_id))
  WITH CHECK (public.has_lab_permission('antibodies.manage', lab_id));
CREATE POLICY ab_boxes_delete ON public.ab_boxes
  FOR DELETE TO authenticated USING (public.has_lab_permission('antibodies.manage', lab_id));

DROP POLICY IF EXISTS lab_feature_gate ON public.ab_boxes;
CREATE POLICY lab_feature_gate ON public.ab_boxes AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.my_lab_has_feature('citometria')) WITH CHECK (public.my_lab_has_feature('citometria'));

-- Borrar una caja también pasa por la papelera.
SELECT public.papelera_activar('ab_boxes');

-- ------------------------------------------------------------------
-- La caja de cada vial
-- ------------------------------------------------------------------
ALTER TABLE public.ab_vials
  ADD COLUMN IF NOT EXISTS box_id uuid REFERENCES public.ab_boxes(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.ab_vials.box_id IS 'Caja en la que está el vial';
CREATE INDEX IF NOT EXISTS ab_vials_box_id_idx ON public.ab_vials (box_id);

-- La caja tiene que ser del mismo lab que el anticuerpo del vial.
CREATE OR REPLACE FUNCTION public.ab_vials_caja_mismo_lab()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.box_id IS NOT NULL AND (
    SELECT b.lab_id FROM public.ab_boxes b WHERE b.id = NEW.box_id
  ) IS DISTINCT FROM public.ab_product_lab(NEW.product_id) THEN
    RAISE EXCEPTION 'La caja no es del laboratorio del anticuerpo.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ab_vials_caja_mismo_lab() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ab_vials_caja_mismo_lab ON public.ab_vials;
CREATE TRIGGER ab_vials_caja_mismo_lab BEFORE INSERT OR UPDATE OF box_id, product_id ON public.ab_vials
  FOR EACH ROW EXECUTE FUNCTION public.ab_vials_caja_mismo_lab();

-- ------------------------------------------------------------------
-- Lo que ya había: cada nombre de caja escrito en un anticuerpo pasa a ser una
-- caja (en la sede del anticuerpo), y los viales de ese anticuerpo quedan dentro.
-- ------------------------------------------------------------------
INSERT INTO public.ab_boxes (lab_id, sede_id, name)
SELECT DISTINCT ON (p.lab_id, COALESCE(p.sede_id, ''), lower(btrim(p.box)))
       p.lab_id, p.sede_id, btrim(p.box)
FROM public.ab_products p
WHERE p.lab_id IS NOT NULL AND btrim(COALESCE(p.box, '')) <> ''
ORDER BY p.lab_id, COALESCE(p.sede_id, ''), lower(btrim(p.box)), p.created_at
ON CONFLICT DO NOTHING;

UPDATE public.ab_vials v
SET box_id = b.id
FROM public.ab_products p
JOIN public.ab_boxes b
  ON b.lab_id = p.lab_id
 AND COALESCE(b.sede_id, '') = COALESCE(p.sede_id, '')
 AND lower(btrim(b.name)) = lower(btrim(p.box))
WHERE v.product_id = p.id
  AND v.box_id IS NULL
  AND btrim(COALESCE(p.box, '')) <> '';

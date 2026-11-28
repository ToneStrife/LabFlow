-- Anticuerpos: técnicas, especie, conjugado y sede
-- =================================================================
-- El inventario deja de ser solo de citometría. Cada anticuerpo dice:
--   · para qué técnicas vale (citometría, WB, IHC, IF, ELISA, IP, otras);
--   · con qué especies reacciona y en qué especie está hecho;
--   · su conjugado cuando no es un fluorocromo de citometría (HRP, biotina,
--     sin conjugar);
--   · de qué sede es, como el inventario general. Sin sede = de todo el lab.
--
-- Los paneles de citometría solo ofrecen los que valen para citometría.
ALTER TABLE public.ab_products
  ADD COLUMN IF NOT EXISTS applications text[] NOT NULL DEFAULT '{flow}',
  ADD COLUMN IF NOT EXISTS reactivity   text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS host_species text,
  ADD COLUMN IF NOT EXISTS conjugate    text,
  ADD COLUMN IF NOT EXISTS sede_id      text REFERENCES public.sedes(id) ON DELETE SET NULL;

ALTER TABLE public.ab_products DROP CONSTRAINT IF EXISTS ab_products_applications_validas;
ALTER TABLE public.ab_products ADD CONSTRAINT ab_products_applications_validas
  CHECK (applications <@ ARRAY['flow', 'wb', 'ihc', 'if', 'elisa', 'ip', 'other']::text[]);

COMMENT ON COLUMN public.ab_products.applications IS 'Técnicas para las que vale: flow, wb, ihc, if, elisa, ip, other';
COMMENT ON COLUMN public.ab_products.reactivity IS 'Especies con las que reacciona (Humano, Ratón, Rata...)';
COMMENT ON COLUMN public.ab_products.host_species IS 'Especie en la que está hecho el anticuerpo';
COMMENT ON COLUMN public.ab_products.conjugate IS 'Conjugado cuando no es un fluorocromo de citometría (HRP, biotina, sin conjugar)';
COMMENT ON COLUMN public.ab_products.sede_id IS 'Sede a la que pertenece; NULL = de todo el laboratorio';

CREATE INDEX IF NOT EXISTS ab_products_sede_idx ON public.ab_products (sede_id);
CREATE INDEX IF NOT EXISTS ab_products_applications_idx ON public.ab_products USING gin (applications);

-- La sede tiene que ser del laboratorio del anticuerpo. Si llega sede y no lab,
-- el lab es el de la sede. Se llama así para ejecutarse antes que
-- fill_lab_ab_products (los disparadores van por orden alfabético).
CREATE OR REPLACE FUNCTION public.ab_products_sede_lab()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.sede_id IS NOT NULL THEN
    IF NEW.lab_id IS NULL THEN
      NEW.lab_id := public.sede_lab_id(NEW.sede_id);
    ELSIF public.sede_lab_id(NEW.sede_id) IS DISTINCT FROM NEW.lab_id THEN
      RAISE EXCEPTION 'La sede no es del laboratorio del anticuerpo.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ab_products_sede_lab() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ab_products_sede_lab ON public.ab_products;
CREATE TRIGGER ab_products_sede_lab BEFORE INSERT OR UPDATE OF sede_id, lab_id ON public.ab_products
  FOR EACH ROW EXECUTE FUNCTION public.ab_products_sede_lab();

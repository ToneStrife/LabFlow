-- Deshace 20261129124000_anticuerpos_tecnicas_especie_sede.sql (se pierden técnicas, especie, conjugado y sede).
DROP TRIGGER IF EXISTS ab_products_sede_lab ON public.ab_products;
DROP FUNCTION IF EXISTS public.ab_products_sede_lab();
DROP INDEX IF EXISTS public.ab_products_applications_idx;
DROP INDEX IF EXISTS public.ab_products_sede_idx;
ALTER TABLE public.ab_products
  DROP CONSTRAINT IF EXISTS ab_products_applications_validas,
  DROP COLUMN IF EXISTS sede_id,
  DROP COLUMN IF EXISTS conjugate,
  DROP COLUMN IF EXISTS host_species,
  DROP COLUMN IF EXISTS reactivity,
  DROP COLUMN IF EXISTS applications;

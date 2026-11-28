-- Anticuerpos: caja en la que se guarda
-- =================================================================
-- Dónde está el anticuerpo sin tener que abrir sus viales: «Caja 3», «Caja WB
-- secundarios»… Es del anticuerpo; cada vial puede seguir teniendo su propia
-- ubicación si está en otro sitio.
ALTER TABLE public.ab_products ADD COLUMN IF NOT EXISTS box text;
COMMENT ON COLUMN public.ab_products.box IS 'Caja en la que se guarda el anticuerpo';

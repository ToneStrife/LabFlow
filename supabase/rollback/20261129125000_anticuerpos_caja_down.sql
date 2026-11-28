-- Deshace 20261129125000_anticuerpos_caja.sql (se pierde la caja de cada anticuerpo).
ALTER TABLE public.ab_products DROP COLUMN IF EXISTS box;

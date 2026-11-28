-- Anticuerpos: se vacía la semilla
-- =================================================================
-- 20261128110000 precargó 44 productos sacados de las hojas «Aurora Panels».
-- El laboratorio prefiere dar de alta el inventario desde cero, así que se
-- quitan. Solo los precargados (seeded): un producto pierde esa marca en cuanto
-- tiene un vial, así que nunca se borra nada que alguien haya empezado a usar.
-- Se conservan los fluorocromos, los detectores, las firmas y los alias.
DELETE FROM public.ab_products WHERE seeded;

-- Deshace 20261129120000_anticuerpos_bot.sql (solo funciones; no hay datos que perder).
DROP FUNCTION IF EXISTS public.sofia_ab_registrar_recibido(text, text, int, text, date, text);
DROP FUNCTION IF EXISTS public.sofia_ab_marcar_estado(text, text, text, uuid);
DROP FUNCTION IF EXISTS public.sofia_ab_hay_stock(text, text);
DROP FUNCTION IF EXISTS public.ab_registrar_recibido(text, int, text, date, text, text);
DROP FUNCTION IF EXISTS public.ab_marcar_agotado(text, uuid);
DROP FUNCTION IF EXISTS public.ab_marcar_estado(text, text, uuid);
DROP FUNCTION IF EXISTS public.ab_hay_stock(text);
DROP FUNCTION IF EXISTS public._ab_fichas(text);
DROP FUNCTION IF EXISTS public._ab_ficha(uuid);
DROP FUNCTION IF EXISTS public._ab_resolver(text);
DROP FUNCTION IF EXISTS public._ab_puede(text);
DROP FUNCTION IF EXISTS public._ab_producto_visible(uuid);

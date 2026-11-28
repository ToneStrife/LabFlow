-- Citometría: funciones auxiliares cerradas a anónimos
-- =================================================================
-- Las funciones de disparador y ab_norm se crearon con el permiso de ejecución
-- por defecto (PUBLIC). No exponen datos, pero el resto del esquema no deja
-- nada ejecutable sin sesión salvo lo que protege un token.
REVOKE ALL ON FUNCTION public.ab_touch_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ab_vials_before_write() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ab_vials_unseed() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ab_vials_mismo_lab() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ab_received_item_qty_changed() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ab_norm(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ab_norm(text) TO authenticated;

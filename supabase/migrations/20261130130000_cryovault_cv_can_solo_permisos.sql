-- CryoVault: el acceso depende solo de la matriz de permisos y de ser miembro
-- =================================================================
-- cv_can usaba has_lab_permission, que además da CUALQUIER permiso a quien es
-- admin_lab o lab_order_manager del lab, por encima de las excepciones por
-- persona. Así, a un gestor de pedidos no se le podía quitar el acceso a
-- CryoVault: quitarle los permisos no tenía efecto.
--
-- Desde aquí cv_can pide, a la vez:
--   · ser miembro del lab y estar dentro del ámbito activo (user_in_lab),
--   · tener el permiso en la matriz (excepción por persona > rol), y
--   · que el lab tenga la función `cryovault`.
-- Un Admin sigue teniendo todo porque su rol lo trae en la matriz.
CREATE OR REPLACE FUNCTION public.cv_can(p_key text, p_lab_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT p_lab_id IS NOT NULL
     AND public.user_in_lab(p_lab_id)
     AND public.has_permission(p_key)
     AND EXISTS (
       SELECT 1 FROM public.labs l
        WHERE l.id = p_lab_id AND l.activo AND 'cryovault' = ANY (l.features)
     );
$$;

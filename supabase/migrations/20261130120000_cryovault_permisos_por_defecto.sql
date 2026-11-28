-- CryoVault: acceso restringido por defecto
-- =================================================================
-- 20261130100000 dio a Requester ver y gestionar muestras. En LabFlow un lab
-- tiene muchos solicitantes que nunca usaron CryoVault, y todos habrían podido
-- editar las muestras del biobanco.
--
-- Desde aquí, el rol Requester NO tiene acceso a CryoVault por defecto. Quien
-- deba usarlo recibe una excepción individual (user_permissions), que se gestiona
-- desde el panel de permisos. Admin y gestores de pedidos mantienen su acceso.
UPDATE public.role_permissions
   SET allowed = false, updated_at = now()
 WHERE role = 'Requester'
   AND permission_key IN ('cryovault.view', 'cryovault.manage', 'cryovault.freezers');

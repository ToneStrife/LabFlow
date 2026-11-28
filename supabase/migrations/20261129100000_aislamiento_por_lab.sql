-- Aislamiento estricto por laboratorio (multi-subweb: cardio.lab-flow.es, ...)
-- =================================================================
-- Hasta ahora las politicas dejaban pasar a cualquier Admin o propietario
-- ("am_i_owner() OR is_admin()") y muchas tablas solo comprobaban permisos
-- globales. Resultado: un Admin de un lab veia los pedidos de todos los demas.
--
-- Desde aqui el acceso a los datos depende SOLO de la pertenencia al lab
-- (lab_members). Ni el propietario ni un Admin global ven datos de un lab en
-- el que no son miembros. Las tareas de plataforma (crear labs, activar
-- funciones) se hacen por SQL / funciones propias, no desde la app.
--
-- Ambito activo: la app envia la cabecera `x-lab-slug` (derivada del
-- subdominio). Si existe, las politicas la usan para acotar aun mas a ese lab
-- dentro de los labs de los que la persona es miembro (un gestor con varios
-- labs solo ve el de la subweb en la que esta). Es un estrechamiento: nunca
-- concede acceso a un lab del que no se es miembro.

-- ------------------------------------------------------------------
-- 0) Funciones por lab y reglas de slug
-- ------------------------------------------------------------------
ALTER TABLE public.labs
  ADD COLUMN IF NOT EXISTS features text[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN public.labs.features IS
  'Funciones activas del lab (p. ej. sofia, citometria). Vacio por defecto; solo se cambia por SQL de plataforma.';

UPDATE public.labs
   SET features = ARRAY['sofia', 'citometria']
 WHERE id = 'a0000000-0000-4000-8000-000000000001';

ALTER TABLE public.labs DROP CONSTRAINT IF EXISTS labs_slug_valido;
ALTER TABLE public.labs ADD CONSTRAINT labs_slug_valido
  CHECK (slug ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?$'
         AND slug NOT IN ('www', 'app', 'api', 'admin', 'mail', 'auth', 'static'));

-- ------------------------------------------------------------------
-- 1) Helpers de ambito y pertenencia
-- ------------------------------------------------------------------
-- Cabecera x-lab-slug (NULL si no viene).
CREATE OR REPLACE FUNCTION public._lab_slug_cabecera()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT nullif(
    lower(coalesce((nullif(current_setting('request.headers', true), '')::json) ->> 'x-lab-slug', '')),
    ''
  );
$$;

-- true si el lab esta dentro del ambito de la peticion.
CREATE OR REPLACE FUNCTION public.lab_in_scope(p_lab_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_lab_id IS NOT NULL
     AND (
       public._lab_slug_cabecera() IS NULL
       OR EXISTS (
         SELECT 1 FROM public.labs l
          WHERE l.id = p_lab_id AND l.slug = public._lab_slug_cabecera()
       )
     );
$$;

-- Miembro del lab, sin mirar el ambito (para listar "mis labs").
CREATE OR REPLACE FUNCTION public.is_member_of(p_lab_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.lab_members m
     WHERE m.lab_id = p_lab_id AND m.user_id = auth.uid()
  );
$$;

-- Miembro del lab y dentro del ambito activo. SIN bypass de owner/Admin.
CREATE OR REPLACE FUNCTION public.user_in_lab(p_lab_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_member_of(p_lab_id) AND public.lab_in_scope(p_lab_id);
$$;

CREATE OR REPLACE FUNCTION public.is_lab_manager(p_lab_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.lab_in_scope(p_lab_id)
     AND EXISTS (
       SELECT 1 FROM public.lab_members m
        WHERE m.lab_id = p_lab_id AND m.user_id = auth.uid()
          AND m.role IN ('admin_lab', 'lab_order_manager')
     );
$$;

CREATE OR REPLACE FUNCTION public.is_lab_admin(p_lab_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.lab_in_scope(p_lab_id)
     AND EXISTS (
       SELECT 1 FROM public.lab_members m
        WHERE m.lab_id = p_lab_id AND m.user_id = auth.uid() AND m.role = 'admin_lab'
     );
$$;

-- Permiso de la matriz global + pertenencia al lab. Admin del lab y gestor de
-- pedidos conservan su trabajo dentro del lab aunque su rol global sea otro.
CREATE OR REPLACE FUNCTION public.has_lab_permission(p_key text, p_lab_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.user_in_lab(p_lab_id)
     AND (
       public.has_permission(p_key)
       OR (
         p_key NOT IN ('permissions.manage', 'users.manage', 'sites.manage')
         AND EXISTS (
           SELECT 1 FROM public.lab_members m
            WHERE m.lab_id = p_lab_id AND m.user_id = auth.uid()
              AND m.role IN ('admin_lab', 'lab_order_manager')
         )
       )
     );
$$;

-- Comparte lab (en el ambito activo) con otra persona.
CREATE OR REPLACE FUNCTION public.shares_lab_with(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_user_id = auth.uid()
      OR EXISTS (
        SELECT 1
          FROM public.lab_members a
          JOIN public.lab_members b ON b.lab_id = a.lab_id
         WHERE a.user_id = auth.uid() AND b.user_id = p_user_id
           AND public.lab_in_scope(a.lab_id)
      );
$$;

-- Soy admin_lab de algun lab en el que esa persona es miembro.
CREATE OR REPLACE FUNCTION public.admin_over_user(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.lab_members a
      JOIN public.lab_members b ON b.lab_id = a.lab_id
     WHERE a.user_id = auth.uid() AND a.role = 'admin_lab'
       AND b.user_id = p_user_id
       AND public.lab_in_scope(a.lab_id)
  );
$$;

-- El lab activo tiene la funcion (sofia, citometria...).
CREATE OR REPLACE FUNCTION public.my_lab_has_feature(p_feature text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.lab_members m
      JOIN public.labs l ON l.id = m.lab_id
     WHERE m.user_id = auth.uid()
       AND l.activo
       AND p_feature = ANY (l.features)
       AND public.lab_in_scope(l.id)
  );
$$;

-- Lab por defecto de quien escribe: el unico dentro del ambito, o NULL.
CREATE OR REPLACE FUNCTION public.default_lab()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE WHEN count(*) = 1 THEN (array_agg(m.lab_id))[1] END
    FROM public.lab_members m
   WHERE m.user_id = auth.uid() AND public.lab_in_scope(m.lab_id);
$$;

-- Lab de una solicitud / albaran / factura (sin pasar por RLS).
CREATE OR REPLACE FUNCTION public.request_lab(p_request_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT lab_id FROM public.requests WHERE id = p_request_id;
$$;

CREATE OR REPLACE FUNCTION public.slip_lab(p_slip_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT r.lab_id FROM public.packing_slips s JOIN public.requests r ON r.id = s.request_id
   WHERE s.id = p_slip_id;
$$;

CREATE OR REPLACE FUNCTION public.invoice_lab(p_invoice_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT r.lab_id FROM public.invoices i JOIN public.requests r ON r.id = i.request_id
   WHERE i.id = p_invoice_id;
$$;

-- Datos publicos minimos de un lab para pintar el login de su subweb (sin sesion).
CREATE OR REPLACE FUNCTION public.lab_by_slug(p_slug text)
RETURNS TABLE (id uuid, name text, slug text, description text, logo_url text, features text[])
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT l.id, l.name, l.slug, l.description, l.logo_url, l.features
    FROM public.labs l
   WHERE l.slug = lower(trim(p_slug)) AND l.activo;
$$;

REVOKE ALL ON FUNCTION
  public.lab_in_scope(uuid), public.is_member_of(uuid), public.user_in_lab(uuid),
  public.is_lab_manager(uuid), public.is_lab_admin(uuid),
  public.has_lab_permission(text, uuid), public.shares_lab_with(uuid),
  public.admin_over_user(uuid), public.my_lab_has_feature(text), public.default_lab(),
  public.request_lab(uuid), public.slip_lab(uuid), public.invoice_lab(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.lab_in_scope(uuid), public.is_member_of(uuid), public.user_in_lab(uuid),
  public.is_lab_manager(uuid), public.is_lab_admin(uuid),
  public.has_lab_permission(text, uuid), public.shares_lab_with(uuid),
  public.admin_over_user(uuid), public.my_lab_has_feature(text), public.default_lab(),
  public.request_lab(uuid), public.slip_lab(uuid), public.invoice_lab(uuid)
  TO authenticated;

REVOKE ALL ON FUNCTION public.lab_by_slug(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lab_by_slug(text) TO anon, authenticated;

-- ------------------------------------------------------------------
-- 2) lab_id en las tablas que no lo tenian + relleno de lo existente
-- ------------------------------------------------------------------
ALTER TABLE public.inventory           ADD COLUMN IF NOT EXISTS lab_id uuid REFERENCES public.labs(id);
ALTER TABLE public.expenditures        ADD COLUMN IF NOT EXISTS lab_id uuid REFERENCES public.labs(id);
ALTER TABLE public.shipping_addresses  ADD COLUMN IF NOT EXISTS lab_id uuid REFERENCES public.labs(id);
ALTER TABLE public.billing_addresses   ADD COLUMN IF NOT EXISTS lab_id uuid REFERENCES public.labs(id);
ALTER TABLE public.account_managers    ADD COLUMN IF NOT EXISTS lab_id uuid REFERENCES public.labs(id);

DO $$
DECLARE
  f constant uuid := 'a0000000-0000-4000-8000-000000000001';
BEGIN
  -- Quien no pertenezca a ningun lab quedaria sin acceso a nada con la regla
  -- estricta. Hasta ahora todo el mundo era de FarBioQ.
  INSERT INTO public.lab_members (lab_id, user_id, role)
  SELECT f, p.id, 'member'
    FROM public.profiles p
   WHERE NOT EXISTS (SELECT 1 FROM public.lab_members m WHERE m.user_id = p.id)
  ON CONFLICT (lab_id, user_id) DO NOTHING;

  UPDATE public.requests SET lab_id = COALESCE(public.sede_lab_id(sede_id), f) WHERE lab_id IS NULL;
  UPDATE public.projects SET lab_id = f WHERE lab_id IS NULL;
  UPDATE public.inventory SET lab_id = COALESCE(public.sede_lab_id(sede_id), f) WHERE lab_id IS NULL;
  UPDATE public.shipping_addresses SET lab_id = COALESCE(public.sede_lab_id(sede_id), f) WHERE lab_id IS NULL;
  UPDATE public.billing_addresses SET lab_id = COALESCE(public.sede_lab_id(sede_id), f) WHERE lab_id IS NULL;
  UPDATE public.account_managers SET lab_id = f WHERE lab_id IS NULL;
  UPDATE public.expenditures e
     SET lab_id = COALESCE(
       (SELECT r.lab_id FROM public.requests r WHERE r.id = e.request_id),
       (SELECT p.lab_id FROM public.projects p WHERE p.id = e.project_id),
       f
     )
   WHERE e.lab_id IS NULL;

  -- Proveedores: el catalogo "global" era en realidad de FarBioQ. Un lab nuevo
  -- no debe heredarlo.
  UPDATE public.vendors SET scope = 'lab', lab_id = f WHERE scope = 'global' OR lab_id IS NULL;

  -- Plantillas sin lab (contienen texto propio de FarBioQ): pasan a FarBioQ
  -- salvo que ya exista una con el mismo nombre.
  UPDATE public.email_templates t
     SET lab_id = f
   WHERE t.lab_id IS NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.email_templates x
        WHERE x.template_name = t.template_name AND x.lab_id = f
     );
END $$;

CREATE INDEX IF NOT EXISTS inventory_lab_id_idx          ON public.inventory(lab_id);
CREATE INDEX IF NOT EXISTS expenditures_lab_id_idx       ON public.expenditures(lab_id);
CREATE INDEX IF NOT EXISTS shipping_addresses_lab_id_idx ON public.shipping_addresses(lab_id);
CREATE INDEX IF NOT EXISTS billing_addresses_lab_id_idx  ON public.billing_addresses(lab_id);
CREATE INDEX IF NOT EXISTS account_managers_lab_id_idx   ON public.account_managers(lab_id);
CREATE INDEX IF NOT EXISTS requests_lab_id_idx           ON public.requests(lab_id);
CREATE INDEX IF NOT EXISTS projects_lab_id_idx           ON public.projects(lab_id);

-- ------------------------------------------------------------------
-- 3) Triggers: fijar el lab al insertar (nunca "FarBioQ por defecto")
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.requests_fill_lab_sede()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sede text;
  v_lab uuid;
BEGIN
  v_sede := NEW.sede_id;
  IF v_sede IS NULL AND NEW.shipping_address_id IS NOT NULL THEN
    SELECT a.sede_id INTO v_sede FROM public.shipping_addresses a WHERE a.id = NEW.shipping_address_id;
  END IF;

  IF v_sede IS NOT NULL THEN
    NEW.sede_id := v_sede;
    SELECT s.lab_id INTO v_lab FROM public.sedes s WHERE s.id = v_sede LIMIT 1;
    IF v_lab IS NOT NULL THEN
      NEW.lab_id := v_lab;
    END IF;
  END IF;

  IF NEW.lab_id IS NULL THEN
    NEW.lab_id := public.default_lab();
  END IF;
  IF NEW.lab_id IS NULL THEN
    RAISE EXCEPTION 'No se pudo determinar el laboratorio de la solicitud.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.fill_lab_from_sede()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.lab_id := COALESCE(public.sede_lab_id(NEW.sede_id), NEW.lab_id, public.default_lab());
  IF NEW.lab_id IS NULL THEN
    RAISE EXCEPTION 'No se pudo determinar el laboratorio de este registro.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.fill_lab_default()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.lab_id := COALESCE(NEW.lab_id, public.default_lab());
  IF NEW.lab_id IS NULL THEN
    RAISE EXCEPTION 'No se pudo determinar el laboratorio de este registro.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.fill_lab_expenditure()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.lab_id := COALESCE(
    public.request_lab(NEW.request_id),
    (SELECT p.lab_id FROM public.projects p WHERE p.id = NEW.project_id),
    NEW.lab_id,
    public.default_lab()
  );
  IF NEW.lab_id IS NULL THEN
    RAISE EXCEPTION 'No se pudo determinar el laboratorio del gasto.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.fill_lab_vendor()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.scope = 'global' THEN
    RETURN NEW;
  END IF;
  NEW.scope := 'lab';
  NEW.lab_id := COALESCE(NEW.lab_id, public.default_lab());
  IF NEW.lab_id IS NULL THEN
    RAISE EXCEPTION 'No se pudo determinar el laboratorio del proveedor.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fill_lab_inventory ON public.inventory;
CREATE TRIGGER fill_lab_inventory BEFORE INSERT ON public.inventory
  FOR EACH ROW EXECUTE FUNCTION public.fill_lab_from_sede();
DROP TRIGGER IF EXISTS fill_lab_shipping ON public.shipping_addresses;
CREATE TRIGGER fill_lab_shipping BEFORE INSERT ON public.shipping_addresses
  FOR EACH ROW EXECUTE FUNCTION public.fill_lab_from_sede();
DROP TRIGGER IF EXISTS fill_lab_billing ON public.billing_addresses;
CREATE TRIGGER fill_lab_billing BEFORE INSERT ON public.billing_addresses
  FOR EACH ROW EXECUTE FUNCTION public.fill_lab_from_sede();
DROP TRIGGER IF EXISTS fill_lab_account_managers ON public.account_managers;
CREATE TRIGGER fill_lab_account_managers BEFORE INSERT ON public.account_managers
  FOR EACH ROW EXECUTE FUNCTION public.fill_lab_default();
DROP TRIGGER IF EXISTS fill_lab_projects ON public.projects;
CREATE TRIGGER fill_lab_projects BEFORE INSERT ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.fill_lab_default();
DROP TRIGGER IF EXISTS fill_lab_expenditures ON public.expenditures;
CREATE TRIGGER fill_lab_expenditures BEFORE INSERT ON public.expenditures
  FOR EACH ROW EXECUTE FUNCTION public.fill_lab_expenditure();
DROP TRIGGER IF EXISTS fill_lab_vendors ON public.vendors;
CREATE TRIGGER fill_lab_vendors BEFORE INSERT ON public.vendors
  FOR EACH ROW EXECUTE FUNCTION public.fill_lab_vendor();

-- ------------------------------------------------------------------
-- 4) Politicas: solicitudes y su cadena documental
-- ------------------------------------------------------------------
DROP POLICY IF EXISTS requests_select ON public.requests;
DROP POLICY IF EXISTS requests_insert ON public.requests;
DROP POLICY IF EXISTS requests_update ON public.requests;
DROP POLICY IF EXISTS requests_delete ON public.requests;

CREATE POLICY requests_select ON public.requests
  FOR SELECT TO authenticated
  USING (public.user_in_lab(lab_id));

CREATE POLICY requests_insert ON public.requests
  FOR INSERT TO authenticated
  WITH CHECK (public.has_lab_permission('requests.create', lab_id));

CREATE POLICY requests_update ON public.requests
  FOR UPDATE TO authenticated
  USING (
    public.user_in_lab(lab_id)
    AND (
      requester_id = auth.uid()
      OR public.has_lab_permission('requests.edit_any', lab_id)
      OR public.has_lab_permission('reception.receive', lab_id)
    )
  )
  WITH CHECK (
    public.user_in_lab(lab_id)
    AND (
      requester_id = auth.uid()
      OR public.has_lab_permission('requests.edit_any', lab_id)
      OR public.has_lab_permission('reception.receive', lab_id)
    )
  );

CREATE POLICY requests_delete ON public.requests
  FOR DELETE TO authenticated
  USING (
    public.user_in_lab(lab_id)
    AND (
      public.has_lab_permission('requests.delete_any', lab_id)
      OR (
        requester_id = auth.uid()
        AND status = ANY (ARRAY['Pending', 'Quote Requested', 'PO Requested', 'Denied', 'Cancelled'])
      )
    )
  );

-- request_items / request_events: la lectura hereda el RLS de requests.
DROP POLICY IF EXISTS request_items_write ON public.request_items;
CREATE POLICY request_items_write ON public.request_items
  FOR ALL TO authenticated
  USING (
    public.has_lab_permission('requests.create', public.request_lab(request_id))
    OR public.has_lab_permission('requests.edit_any', public.request_lab(request_id))
    OR public.has_lab_permission('reception.receive', public.request_lab(request_id))
  )
  WITH CHECK (
    public.has_lab_permission('requests.create', public.request_lab(request_id))
    OR public.has_lab_permission('requests.edit_any', public.request_lab(request_id))
    OR public.has_lab_permission('reception.receive', public.request_lab(request_id))
  );

DROP POLICY IF EXISTS packing_slips_select ON public.packing_slips;
DROP POLICY IF EXISTS packing_slips_write ON public.packing_slips;
CREATE POLICY packing_slips_select ON public.packing_slips
  FOR SELECT TO authenticated
  USING (public.has_lab_permission('documents.view', public.request_lab(request_id)));
CREATE POLICY packing_slips_write ON public.packing_slips
  FOR ALL TO authenticated
  USING (public.has_lab_permission('reception.receive', public.request_lab(request_id)))
  WITH CHECK (public.has_lab_permission('reception.receive', public.request_lab(request_id)));

DROP POLICY IF EXISTS received_items_select ON public.received_items;
DROP POLICY IF EXISTS received_items_write ON public.received_items;
CREATE POLICY received_items_select ON public.received_items
  FOR SELECT TO authenticated
  USING (public.has_lab_permission('documents.view', public.slip_lab(slip_id)));
CREATE POLICY received_items_write ON public.received_items
  FOR ALL TO authenticated
  USING (public.has_lab_permission('reception.receive', public.slip_lab(slip_id)))
  WITH CHECK (public.has_lab_permission('reception.receive', public.slip_lab(slip_id)));

DROP POLICY IF EXISTS invoices_select ON public.invoices;
DROP POLICY IF EXISTS invoices_write ON public.invoices;
CREATE POLICY invoices_select ON public.invoices
  FOR SELECT TO authenticated
  USING (public.has_lab_permission('documents.view', public.request_lab(request_id)));
CREATE POLICY invoices_write ON public.invoices
  FOR ALL TO authenticated
  USING (
    public.has_lab_permission('reception.receive', public.request_lab(request_id))
    OR public.has_lab_permission('requests.edit_any', public.request_lab(request_id))
  )
  WITH CHECK (
    public.has_lab_permission('reception.receive', public.request_lab(request_id))
    OR public.has_lab_permission('requests.edit_any', public.request_lab(request_id))
  );

DROP POLICY IF EXISTS invoiced_items_select ON public.invoiced_items;
DROP POLICY IF EXISTS invoiced_items_write ON public.invoiced_items;
CREATE POLICY invoiced_items_select ON public.invoiced_items
  FOR SELECT TO authenticated
  USING (public.has_lab_permission('documents.view', public.invoice_lab(invoice_id)));
CREATE POLICY invoiced_items_write ON public.invoiced_items
  FOR ALL TO authenticated
  USING (
    public.has_lab_permission('reception.receive', public.invoice_lab(invoice_id))
    OR public.has_lab_permission('requests.edit_any', public.invoice_lab(invoice_id))
  )
  WITH CHECK (
    public.has_lab_permission('reception.receive', public.invoice_lab(invoice_id))
    OR public.has_lab_permission('requests.edit_any', public.invoice_lab(invoice_id))
  );

-- ------------------------------------------------------------------
-- 5) Politicas: inventario, gastos, proyectos, direcciones, proveedores...
-- ------------------------------------------------------------------
DROP POLICY IF EXISTS inventory_select ON public.inventory;
DROP POLICY IF EXISTS inventory_insert ON public.inventory;
DROP POLICY IF EXISTS inventory_update ON public.inventory;
DROP POLICY IF EXISTS inventory_delete ON public.inventory;
CREATE POLICY inventory_select ON public.inventory
  FOR SELECT TO authenticated USING (public.user_in_lab(lab_id));
CREATE POLICY inventory_insert ON public.inventory
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_lab_permission('inventory.manage', lab_id)
    OR public.has_lab_permission('reception.receive', lab_id)
  );
CREATE POLICY inventory_update ON public.inventory
  FOR UPDATE TO authenticated
  USING (
    public.has_lab_permission('inventory.manage', lab_id)
    OR public.has_lab_permission('reception.receive', lab_id)
  )
  WITH CHECK (
    public.has_lab_permission('inventory.manage', lab_id)
    OR public.has_lab_permission('reception.receive', lab_id)
  );
CREATE POLICY inventory_delete ON public.inventory
  FOR DELETE TO authenticated
  USING (public.has_lab_permission('inventory.manage', lab_id));

DROP POLICY IF EXISTS expenditures_select ON public.expenditures;
DROP POLICY IF EXISTS expenditures_write ON public.expenditures;
CREATE POLICY expenditures_select ON public.expenditures
  FOR SELECT TO authenticated
  USING (public.has_lab_permission('expenditures.view', lab_id));
CREATE POLICY expenditures_write ON public.expenditures
  FOR ALL TO authenticated
  USING (public.has_lab_permission('expenditures.manage', lab_id))
  WITH CHECK (public.has_lab_permission('expenditures.manage', lab_id));

DROP POLICY IF EXISTS projects_select ON public.projects;
DROP POLICY IF EXISTS projects_write ON public.projects;
CREATE POLICY projects_select ON public.projects
  FOR SELECT TO authenticated USING (public.user_in_lab(lab_id));
CREATE POLICY projects_write ON public.projects
  FOR ALL TO authenticated
  USING (public.has_lab_permission('projects.manage', lab_id))
  WITH CHECK (public.has_lab_permission('projects.manage', lab_id));

DROP POLICY IF EXISTS shipping_addresses_select ON public.shipping_addresses;
DROP POLICY IF EXISTS shipping_addresses_write ON public.shipping_addresses;
CREATE POLICY shipping_addresses_select ON public.shipping_addresses
  FOR SELECT TO authenticated USING (public.user_in_lab(lab_id));
CREATE POLICY shipping_addresses_write ON public.shipping_addresses
  FOR ALL TO authenticated
  USING (public.has_lab_permission('addresses.manage', lab_id))
  WITH CHECK (public.has_lab_permission('addresses.manage', lab_id));

DROP POLICY IF EXISTS billing_addresses_select ON public.billing_addresses;
DROP POLICY IF EXISTS billing_addresses_write ON public.billing_addresses;
CREATE POLICY billing_addresses_select ON public.billing_addresses
  FOR SELECT TO authenticated USING (public.user_in_lab(lab_id));
CREATE POLICY billing_addresses_write ON public.billing_addresses
  FOR ALL TO authenticated
  USING (public.has_lab_permission('addresses.manage', lab_id))
  WITH CHECK (public.has_lab_permission('addresses.manage', lab_id));

DROP POLICY IF EXISTS account_managers_select ON public.account_managers;
DROP POLICY IF EXISTS account_managers_write ON public.account_managers;
CREATE POLICY account_managers_select ON public.account_managers
  FOR SELECT TO authenticated USING (public.user_in_lab(lab_id));
CREATE POLICY account_managers_write ON public.account_managers
  FOR ALL TO authenticated
  USING (public.has_lab_permission('account_managers.manage', lab_id))
  WITH CHECK (public.has_lab_permission('account_managers.manage', lab_id));

-- Proveedores: cada lab los suyos. El scope 'global' queda reservado a la
-- plataforma (lectura para todos, escritura solo SQL).
DROP POLICY IF EXISTS vendors_select ON public.vendors;
DROP POLICY IF EXISTS vendors_insert ON public.vendors;
DROP POLICY IF EXISTS vendors_update ON public.vendors;
DROP POLICY IF EXISTS vendors_delete ON public.vendors;
CREATE POLICY vendors_select ON public.vendors
  FOR SELECT TO authenticated
  USING (scope = 'global' OR public.user_in_lab(lab_id));
CREATE POLICY vendors_insert ON public.vendors
  FOR INSERT TO authenticated
  WITH CHECK (scope <> 'global' AND public.has_lab_permission('vendors.manage', lab_id));
CREATE POLICY vendors_update ON public.vendors
  FOR UPDATE TO authenticated
  USING (scope <> 'global' AND public.has_lab_permission('vendors.manage', lab_id))
  WITH CHECK (scope <> 'global' AND public.has_lab_permission('vendors.manage', lab_id));
CREATE POLICY vendors_delete ON public.vendors
  FOR DELETE TO authenticated
  USING (scope <> 'global' AND public.has_lab_permission('vendors.manage', lab_id));

DROP POLICY IF EXISTS vendor_overrides_select ON public.vendor_lab_overrides;
DROP POLICY IF EXISTS vendor_overrides_write ON public.vendor_lab_overrides;
CREATE POLICY vendor_overrides_select ON public.vendor_lab_overrides
  FOR SELECT TO authenticated USING (public.user_in_lab(lab_id));
CREATE POLICY vendor_overrides_write ON public.vendor_lab_overrides
  FOR ALL TO authenticated
  USING (public.is_lab_manager(lab_id))
  WITH CHECK (public.is_lab_manager(lab_id));

DROP POLICY IF EXISTS email_templates_select ON public.email_templates;
DROP POLICY IF EXISTS email_templates_write ON public.email_templates;
CREATE POLICY email_templates_select ON public.email_templates
  FOR SELECT TO authenticated
  USING (lab_id IS NULL OR public.user_in_lab(lab_id));
CREATE POLICY email_templates_write ON public.email_templates
  FOR ALL TO authenticated
  USING (lab_id IS NOT NULL AND public.has_lab_permission('email_templates.manage', lab_id))
  WITH CHECK (lab_id IS NOT NULL AND public.has_lab_permission('email_templates.manage', lab_id));

-- ------------------------------------------------------------------
-- 6) Politicas: personas, correo y laboratorios
-- ------------------------------------------------------------------
DROP POLICY IF EXISTS profiles_select ON public.profiles;
DROP POLICY IF EXISTS profiles_insert ON public.profiles;
DROP POLICY IF EXISTS profiles_update ON public.profiles;
DROP POLICY IF EXISTS profiles_delete ON public.profiles;
CREATE POLICY profiles_select ON public.profiles
  FOR SELECT TO authenticated USING (public.shares_lab_with(id));
CREATE POLICY profiles_insert ON public.profiles
  FOR INSERT TO authenticated WITH CHECK (id = auth.uid());
CREATE POLICY profiles_update ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.admin_over_user(id))
  WITH CHECK (id = auth.uid() OR public.admin_over_user(id));
CREATE POLICY profiles_delete ON public.profiles
  FOR DELETE TO authenticated
  USING (public.admin_over_user(id));

DROP POLICY IF EXISTS user_permissions_read ON public.user_permissions;
DROP POLICY IF EXISTS user_permissions_write ON public.user_permissions;
CREATE POLICY user_permissions_read ON public.user_permissions
  FOR SELECT TO authenticated USING (public.shares_lab_with(user_id));
CREATE POLICY user_permissions_write ON public.user_permissions
  FOR ALL TO authenticated
  USING (
    public.has_permission('permissions.manage')
    AND (user_id = auth.uid() OR public.admin_over_user(user_id))
    AND ((NOT public.is_owner_row(user_id)) OR auth.uid() = user_id)
  )
  WITH CHECK (
    public.has_permission('permissions.manage')
    AND (user_id = auth.uid() OR public.admin_over_user(user_id))
    AND ((NOT public.is_owner_row(user_id)) OR auth.uid() = user_id)
  );

-- Registro de correos: solo los propios o los de personas de mi lab.
DROP POLICY IF EXISTS email_logs_select ON public.email_logs;
DROP POLICY IF EXISTS email_logs_delete ON public.email_logs;
CREATE POLICY email_logs_select ON public.email_logs
  FOR SELECT TO authenticated
  USING (
    sent_by = auth.uid()
    OR (public.has_permission('email_templates.manage') AND public.shares_lab_with(sent_by))
  );
CREATE POLICY email_logs_delete ON public.email_logs
  FOR DELETE TO authenticated
  USING (public.has_permission('users.manage') AND public.admin_over_user(sent_by));

-- Cuentas SMTP: las mias o las de personas de las que soy admin de lab.
DROP POLICY IF EXISTS smtp_accounts_select ON public.smtp_accounts;
DROP POLICY IF EXISTS smtp_accounts_insert ON public.smtp_accounts;
DROP POLICY IF EXISTS smtp_accounts_update ON public.smtp_accounts;
DROP POLICY IF EXISTS smtp_accounts_delete ON public.smtp_accounts;

CREATE OR REPLACE FUNCTION public.can_manage_smtp_email(p_email text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE lower(trim(p.email)) = lower(trim(p_email))
       AND (p.id = auth.uid() OR public.admin_over_user(p.id))
  );
$$;
REVOKE ALL ON FUNCTION public.can_manage_smtp_email(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_smtp_email(text) TO authenticated;

CREATE POLICY smtp_accounts_select ON public.smtp_accounts
  FOR SELECT TO authenticated USING (public.can_manage_smtp_email(email));
CREATE POLICY smtp_accounts_insert ON public.smtp_accounts
  FOR INSERT TO authenticated WITH CHECK (public.can_manage_smtp_email(email));
CREATE POLICY smtp_accounts_update ON public.smtp_accounts
  FOR UPDATE TO authenticated
  USING (public.can_manage_smtp_email(email))
  WITH CHECK (public.can_manage_smtp_email(email));
CREATE POLICY smtp_accounts_delete ON public.smtp_accounts
  FOR DELETE TO authenticated USING (public.can_manage_smtp_email(email));

-- Laboratorios, sedes y miembros.
DROP POLICY IF EXISTS labs_select ON public.labs;
DROP POLICY IF EXISTS labs_update ON public.labs;
DROP POLICY IF EXISTS labs_insert ON public.labs;
DROP POLICY IF EXISTS labs_delete ON public.labs;
CREATE POLICY labs_select ON public.labs
  FOR SELECT TO authenticated USING (public.is_member_of(id));
CREATE POLICY labs_update ON public.labs
  FOR UPDATE TO authenticated
  USING (public.is_lab_admin(id)) WITH CHECK (public.is_lab_admin(id));
-- Alta/baja de labs: operacion de plataforma (SQL o create_lab_with_sedes).

-- Un admin de lab solo cambia la ficha, no las funciones activas.
REVOKE UPDATE ON public.labs FROM authenticated;
GRANT UPDATE (name, description, logo_url) ON public.labs TO authenticated;

DROP POLICY IF EXISTS sedes_select ON public.sedes;
DROP POLICY IF EXISTS sedes_write ON public.sedes;
CREATE POLICY sedes_select ON public.sedes
  FOR SELECT TO authenticated USING (public.is_member_of(lab_id));
CREATE POLICY sedes_write ON public.sedes
  FOR ALL TO authenticated
  USING (public.is_lab_admin(lab_id)) WITH CHECK (public.is_lab_admin(lab_id));

DROP POLICY IF EXISTS lab_members_select ON public.lab_members;
DROP POLICY IF EXISTS lab_members_write ON public.lab_members;
CREATE POLICY lab_members_select ON public.lab_members
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_member_of(lab_id));
CREATE POLICY lab_members_write ON public.lab_members
  FOR ALL TO authenticated
  USING (public.is_lab_admin(lab_id)) WITH CHECK (public.is_lab_admin(lab_id));

-- ------------------------------------------------------------------
-- 7) Sofia y citometria: solo en labs con la funcion activa
-- ------------------------------------------------------------------
DROP POLICY IF EXISTS sofia_devices_select ON public.sofia_devices;
DROP POLICY IF EXISTS sofia_devices_delete ON public.sofia_devices;
CREATE POLICY sofia_devices_select ON public.sofia_devices
  FOR SELECT TO authenticated USING (owner_id = auth.uid());
CREATE POLICY sofia_devices_delete ON public.sofia_devices
  FOR DELETE TO authenticated USING (owner_id = auth.uid());

-- Politicas RESTRICTIVAS: se suman (AND) a las que ya tuviera cada tabla.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('sofia_devices', 'sofia'),
      ('sofia_firmware', 'sofia'),
      ('cytometers', 'citometria'),
      ('cytometer_detectors', 'citometria'),
      ('fluorochromes', 'citometria'),
      ('fluorochrome_aliases', 'citometria'),
      ('detector_fluorochromes', 'citometria'),
      ('fluorochrome_spectra', 'citometria'),
      ('ab_products', 'citometria'),
      ('ab_marker_aliases', 'citometria'),
      ('ab_vials', 'citometria'),
      ('panels', 'citometria'),
      ('panel_mixes', 'citometria'),
      ('panel_rows', 'citometria'),
      ('panel_reagents', 'citometria')
    ) AS t(tabla, funcion)
  LOOP
    IF to_regclass('public.' || r.tabla) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS lab_feature_gate ON public.%I', r.tabla);
      EXECUTE format(
        'CREATE POLICY lab_feature_gate ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
        'USING (public.my_lab_has_feature(%L)) WITH CHECK (public.my_lab_has_feature(%L))',
        r.tabla, r.funcion, r.funcion
      );
    END IF;
  END LOOP;
END $$;

-- ------------------------------------------------------------------
-- 8) Funciones SECURITY DEFINER que se saltaban el RLS
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._solicitud_visible(p_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.requests r
     WHERE r.id = p_id AND public.user_in_lab(r.lab_id)
  );
$$;

CREATE OR REPLACE FUNCTION public.add_or_update_inventory_item(
  product_name_in text,
  catalog_number_in text,
  brand_in text DEFAULT NULL::text,
  quantity_in numeric DEFAULT 0,
  unit_price_in numeric DEFAULT NULL::numeric,
  format_in text DEFAULT NULL::text,
  sede_id_in text DEFAULT NULL::text
)
RETURNS public.inventory
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
declare
  row public.inventory;
  v_lab uuid;
begin
  if auth.uid() is null then
    raise exception 'Debes iniciar sesión.';
  end if;
  v_lab := coalesce(public.sede_lab_id(sede_id_in), public.default_lab());
  if v_lab is null
     or not (public.has_lab_permission('inventory.manage', v_lab)
             or public.has_lab_permission('reception.receive', v_lab)) then
    raise exception 'No tienes permiso para modificar este inventario.';
  end if;

  loop
    select * into row
      from public.inventory
     where product_name = product_name_in
       and catalog_number = catalog_number_in
       and sede_id is not distinct from sede_id_in
       and lab_id = v_lab
       for update;

    if found then
      update public.inventory set
        quantity = quantity + quantity_in,
        brand = coalesce(brand_in, brand),
        unit_price = coalesce(unit_price_in, unit_price),
        format = coalesce(format_in, format),
        last_updated = now()
      where id = row.id
      returning * into row;
      return row;
    end if;

    begin
      insert into public.inventory (
        product_name, catalog_number, brand, quantity, unit_price, format, sede_id, lab_id
      ) values (
        product_name_in, catalog_number_in, brand_in, quantity_in, unit_price_in, format_in, sede_id_in, v_lab
      )
      returning * into row;
      return row;
    exception when unique_violation then
      null;
    end;
  end loop;
end;
$$;

-- ------------------------------------------------------------------
-- 9) Almacenamiento (bucket LabFlow): ruta usuario/solicitud/tipo/archivo
-- ------------------------------------------------------------------
DROP POLICY IF EXISTS labflow_objects_select ON storage.objects;
DROP POLICY IF EXISTS labflow_objects_insert ON storage.objects;
DROP POLICY IF EXISTS labflow_objects_update ON storage.objects;
DROP POLICY IF EXISTS labflow_objects_delete ON storage.objects;

-- La subconsulta a requests pasa por su RLS: solo ve las de su lab.
CREATE POLICY labflow_objects_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'LabFlow'
    AND (
      owner = auth.uid()
      OR EXISTS (SELECT 1 FROM public.requests r WHERE r.id::text = split_part(name, '/', 2))
    )
  );
CREATE POLICY labflow_objects_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'LabFlow'
    AND (
      split_part(name, '/', 1) = auth.uid()::text
      OR EXISTS (SELECT 1 FROM public.requests r WHERE r.id::text = split_part(name, '/', 2))
    )
  );
CREATE POLICY labflow_objects_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'LabFlow'
    AND (
      owner = auth.uid()
      OR (
        EXISTS (SELECT 1 FROM public.requests r WHERE r.id::text = split_part(name, '/', 2))
        AND (public.has_permission('reception.receive') OR public.has_permission('requests.edit_any'))
      )
    )
  )
  WITH CHECK (bucket_id = 'LabFlow');
CREATE POLICY labflow_objects_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'LabFlow'
    AND (
      owner = auth.uid()
      OR (
        EXISTS (SELECT 1 FROM public.requests r WHERE r.id::text = split_part(name, '/', 2))
        AND (public.has_permission('reception.receive') OR public.has_permission('requests.edit_any'))
      )
    )
  );

NOTIFY pgrst, 'reload schema';

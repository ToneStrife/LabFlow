-- Vuelta atras de 20261129100000_aislamiento_por_lab.sql
-- Restaura las politicas y funciones tal y como estaban ANTES del aislamiento
-- por lab (generado desde pg_policies / pg_get_functiondef el 2026-11-28).
-- Las columnas lab_id/features que anadio la migracion se conservan: no estorban.
-- Ojo: volver atras reabre el acceso cruzado entre laboratorios.

DROP POLICY IF EXISTS account_managers_select ON public.account_managers;
DROP POLICY IF EXISTS account_managers_write ON public.account_managers;
DROP POLICY IF EXISTS billing_addresses_select ON public.billing_addresses;
DROP POLICY IF EXISTS billing_addresses_write ON public.billing_addresses;
DROP POLICY IF EXISTS email_logs_delete ON public.email_logs;
DROP POLICY IF EXISTS email_logs_insert ON public.email_logs;
DROP POLICY IF EXISTS email_logs_select ON public.email_logs;
DROP POLICY IF EXISTS email_templates_select ON public.email_templates;
DROP POLICY IF EXISTS email_templates_write ON public.email_templates;
DROP POLICY IF EXISTS expenditures_select ON public.expenditures;
DROP POLICY IF EXISTS expenditures_write ON public.expenditures;
DROP POLICY IF EXISTS inventory_delete ON public.inventory;
DROP POLICY IF EXISTS inventory_insert ON public.inventory;
DROP POLICY IF EXISTS inventory_select ON public.inventory;
DROP POLICY IF EXISTS inventory_update ON public.inventory;
DROP POLICY IF EXISTS invoiced_items_select ON public.invoiced_items;
DROP POLICY IF EXISTS invoiced_items_write ON public.invoiced_items;
DROP POLICY IF EXISTS invoices_select ON public.invoices;
DROP POLICY IF EXISTS invoices_write ON public.invoices;
DROP POLICY IF EXISTS lab_members_select ON public.lab_members;
DROP POLICY IF EXISTS lab_members_write ON public.lab_members;
DROP POLICY IF EXISTS labflow_objects_delete ON storage.objects;
DROP POLICY IF EXISTS labflow_objects_insert ON storage.objects;
DROP POLICY IF EXISTS labflow_objects_select ON storage.objects;
DROP POLICY IF EXISTS labflow_objects_update ON storage.objects;
DROP POLICY IF EXISTS labs_delete ON public.labs;
DROP POLICY IF EXISTS labs_insert ON public.labs;
DROP POLICY IF EXISTS labs_select ON public.labs;
DROP POLICY IF EXISTS labs_update ON public.labs;
DROP POLICY IF EXISTS packing_slips_select ON public.packing_slips;
DROP POLICY IF EXISTS packing_slips_write ON public.packing_slips;
DROP POLICY IF EXISTS profiles_delete ON public.profiles;
DROP POLICY IF EXISTS profiles_insert ON public.profiles;
DROP POLICY IF EXISTS profiles_select ON public.profiles;
DROP POLICY IF EXISTS profiles_update ON public.profiles;
DROP POLICY IF EXISTS projects_select ON public.projects;
DROP POLICY IF EXISTS projects_write ON public.projects;
DROP POLICY IF EXISTS received_items_select ON public.received_items;
DROP POLICY IF EXISTS received_items_write ON public.received_items;
DROP POLICY IF EXISTS request_items_select ON public.request_items;
DROP POLICY IF EXISTS request_items_write ON public.request_items;
DROP POLICY IF EXISTS requests_delete ON public.requests;
DROP POLICY IF EXISTS requests_insert ON public.requests;
DROP POLICY IF EXISTS requests_select ON public.requests;
DROP POLICY IF EXISTS requests_update ON public.requests;
DROP POLICY IF EXISTS sedes_select ON public.sedes;
DROP POLICY IF EXISTS sedes_write ON public.sedes;
DROP POLICY IF EXISTS shipping_addresses_select ON public.shipping_addresses;
DROP POLICY IF EXISTS shipping_addresses_write ON public.shipping_addresses;
DROP POLICY IF EXISTS smtp_accounts_delete ON public.smtp_accounts;
DROP POLICY IF EXISTS smtp_accounts_insert ON public.smtp_accounts;
DROP POLICY IF EXISTS smtp_accounts_select ON public.smtp_accounts;
DROP POLICY IF EXISTS smtp_accounts_update ON public.smtp_accounts;
DROP POLICY IF EXISTS sofia_devices_delete ON public.sofia_devices;
DROP POLICY IF EXISTS sofia_devices_select ON public.sofia_devices;
DROP POLICY IF EXISTS sofia_devices_update ON public.sofia_devices;
DROP POLICY IF EXISTS user_permissions_read ON public.user_permissions;
DROP POLICY IF EXISTS user_permissions_write ON public.user_permissions;
DROP POLICY IF EXISTS vendor_overrides_select ON public.vendor_lab_overrides;
DROP POLICY IF EXISTS vendor_overrides_write ON public.vendor_lab_overrides;
DROP POLICY IF EXISTS vendors_delete ON public.vendors;
DROP POLICY IF EXISTS vendors_insert ON public.vendors;
DROP POLICY IF EXISTS vendors_select ON public.vendors;
DROP POLICY IF EXISTS vendors_update ON public.vendors;
CREATE POLICY account_managers_select ON public.account_managers AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY account_managers_write ON public.account_managers AS PERMISSIVE FOR ALL TO authenticated USING (has_permission('account_managers.manage'::text)) WITH CHECK (has_permission('account_managers.manage'::text));
CREATE POLICY billing_addresses_select ON public.billing_addresses AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY billing_addresses_write ON public.billing_addresses AS PERMISSIVE FOR ALL TO authenticated USING (has_permission('addresses.manage'::text)) WITH CHECK (has_permission('addresses.manage'::text));
CREATE POLICY email_logs_delete ON public.email_logs AS PERMISSIVE FOR DELETE TO authenticated USING (has_permission('users.manage'::text));
CREATE POLICY email_logs_insert ON public.email_logs AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((auth.uid() IS NOT NULL));
CREATE POLICY email_logs_select ON public.email_logs AS PERMISSIVE FOR SELECT TO authenticated USING ((has_permission('email_templates.manage'::text) OR (sent_by = auth.uid())));
CREATE POLICY email_templates_select ON public.email_templates AS PERMISSIVE FOR SELECT TO authenticated USING ((am_i_owner() OR is_admin() OR (lab_id IS NULL) OR user_in_lab(lab_id)));
CREATE POLICY email_templates_write ON public.email_templates AS PERMISSIVE FOR ALL TO authenticated USING ((has_permission('email_templates.manage'::text) OR ((lab_id IS NOT NULL) AND is_lab_manager(lab_id)))) WITH CHECK ((has_permission('email_templates.manage'::text) OR ((lab_id IS NOT NULL) AND is_lab_manager(lab_id))));
CREATE POLICY expenditures_select ON public.expenditures AS PERMISSIVE FOR SELECT TO authenticated USING (has_permission('expenditures.view'::text));
CREATE POLICY expenditures_write ON public.expenditures AS PERMISSIVE FOR ALL TO authenticated USING (has_permission('expenditures.manage'::text)) WITH CHECK (has_permission('expenditures.manage'::text));
CREATE POLICY inventory_delete ON public.inventory AS PERMISSIVE FOR DELETE TO authenticated USING (has_permission('inventory.manage'::text));
CREATE POLICY inventory_insert ON public.inventory AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((has_permission('inventory.manage'::text) OR has_permission('reception.receive'::text)));
CREATE POLICY inventory_select ON public.inventory AS PERMISSIVE FOR SELECT TO authenticated USING ((am_i_owner() OR is_admin() OR (sede_id IS NULL) OR user_in_lab(sede_lab_id(sede_id))));
CREATE POLICY inventory_update ON public.inventory AS PERMISSIVE FOR UPDATE TO authenticated USING ((has_permission('inventory.manage'::text) OR has_permission('reception.receive'::text))) WITH CHECK ((has_permission('inventory.manage'::text) OR has_permission('reception.receive'::text)));
CREATE POLICY invoiced_items_select ON public.invoiced_items AS PERMISSIVE FOR SELECT TO authenticated USING (has_permission('documents.view'::text));
CREATE POLICY invoiced_items_write ON public.invoiced_items AS PERMISSIVE FOR ALL TO authenticated USING ((has_permission('reception.receive'::text) OR has_permission('requests.edit_any'::text))) WITH CHECK ((has_permission('reception.receive'::text) OR has_permission('requests.edit_any'::text)));
CREATE POLICY invoices_select ON public.invoices AS PERMISSIVE FOR SELECT TO authenticated USING (has_permission('documents.view'::text));
CREATE POLICY invoices_write ON public.invoices AS PERMISSIVE FOR ALL TO authenticated USING ((has_permission('reception.receive'::text) OR has_permission('requests.edit_any'::text))) WITH CHECK ((has_permission('reception.receive'::text) OR has_permission('requests.edit_any'::text)));
CREATE POLICY lab_members_select ON public.lab_members AS PERMISSIVE FOR SELECT TO authenticated USING ((am_i_owner() OR is_admin() OR (user_id = auth.uid()) OR user_in_lab(lab_id)));
CREATE POLICY lab_members_write ON public.lab_members AS PERMISSIVE FOR ALL TO authenticated USING ((am_i_owner() OR is_admin())) WITH CHECK ((am_i_owner() OR is_admin()));
CREATE POLICY labflow_objects_delete ON storage.objects AS PERMISSIVE FOR DELETE TO authenticated USING (((bucket_id = 'LabFlow'::text) AND (has_permission('reception.receive'::text) OR has_permission('requests.edit_any'::text))));
CREATE POLICY labflow_objects_insert ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((bucket_id = 'LabFlow'::text));
CREATE POLICY labflow_objects_select ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated USING (((bucket_id = 'LabFlow'::text) AND (has_permission('documents.view'::text) OR (EXISTS ( SELECT 1
   FROM requests r
  WHERE ((r.id)::text = split_part(objects.name, '/'::text, 2)))))));
CREATE POLICY labflow_objects_update ON storage.objects AS PERMISSIVE FOR UPDATE TO authenticated USING (((bucket_id = 'LabFlow'::text) AND (has_permission('reception.receive'::text) OR has_permission('requests.edit_any'::text)))) WITH CHECK (((bucket_id = 'LabFlow'::text) AND (has_permission('reception.receive'::text) OR has_permission('requests.edit_any'::text))));
CREATE POLICY labs_delete ON public.labs AS PERMISSIVE FOR DELETE TO authenticated USING (am_i_owner());
CREATE POLICY labs_insert ON public.labs AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (am_i_owner());
CREATE POLICY labs_select ON public.labs AS PERMISSIVE FOR SELECT TO authenticated USING ((am_i_owner() OR is_admin() OR user_in_lab(id)));
CREATE POLICY labs_update ON public.labs AS PERMISSIVE FOR UPDATE TO authenticated USING (am_i_owner()) WITH CHECK (am_i_owner());
CREATE POLICY packing_slips_select ON public.packing_slips AS PERMISSIVE FOR SELECT TO authenticated USING (has_permission('documents.view'::text));
CREATE POLICY packing_slips_write ON public.packing_slips AS PERMISSIVE FOR ALL TO authenticated USING (has_permission('reception.receive'::text)) WITH CHECK (has_permission('reception.receive'::text));
CREATE POLICY profiles_delete ON public.profiles AS PERMISSIVE FOR DELETE TO authenticated USING (has_permission('users.manage'::text));
CREATE POLICY profiles_insert ON public.profiles AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((id = auth.uid()) OR has_permission('users.manage'::text)));
CREATE POLICY profiles_select ON public.profiles AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY profiles_update ON public.profiles AS PERMISSIVE FOR UPDATE TO authenticated USING (((id = auth.uid()) OR has_permission('users.manage'::text))) WITH CHECK (((id = auth.uid()) OR has_permission('users.manage'::text)));
CREATE POLICY projects_select ON public.projects AS PERMISSIVE FOR SELECT TO authenticated USING ((am_i_owner() OR is_admin() OR (lab_id IS NULL) OR user_in_lab(lab_id)));
CREATE POLICY projects_write ON public.projects AS PERMISSIVE FOR ALL TO authenticated USING (has_permission('projects.manage'::text)) WITH CHECK (has_permission('projects.manage'::text));
CREATE POLICY received_items_select ON public.received_items AS PERMISSIVE FOR SELECT TO authenticated USING (has_permission('documents.view'::text));
CREATE POLICY received_items_write ON public.received_items AS PERMISSIVE FOR ALL TO authenticated USING (has_permission('reception.receive'::text)) WITH CHECK (has_permission('reception.receive'::text));
CREATE POLICY request_items_select ON public.request_items AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM requests r
  WHERE (r.id = request_items.request_id))));
CREATE POLICY request_items_write ON public.request_items AS PERMISSIVE FOR ALL TO authenticated USING ((has_permission('requests.create'::text) OR has_permission('requests.edit_any'::text) OR has_permission('reception.receive'::text))) WITH CHECK ((has_permission('requests.create'::text) OR has_permission('requests.edit_any'::text) OR has_permission('reception.receive'::text)));
CREATE POLICY requests_delete ON public.requests AS PERMISSIVE FOR DELETE TO authenticated USING ((has_permission('requests.delete_any'::text) OR ((requester_id = auth.uid()) AND (status = ANY (ARRAY['Pending'::text, 'Quote Requested'::text, 'PO Requested'::text, 'Denied'::text, 'Cancelled'::text])))));
CREATE POLICY requests_insert ON public.requests AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (has_permission('requests.create'::text));
CREATE POLICY requests_select ON public.requests AS PERMISSIVE FOR SELECT TO authenticated USING ((am_i_owner() OR is_admin() OR (requester_id = auth.uid()) OR ((lab_id IS NOT NULL) AND user_in_lab(lab_id))));
CREATE POLICY requests_update ON public.requests AS PERMISSIVE FOR UPDATE TO authenticated USING ((has_permission('requests.edit_any'::text) OR (requester_id = auth.uid()) OR has_permission('reception.receive'::text))) WITH CHECK ((has_permission('requests.edit_any'::text) OR (requester_id = auth.uid()) OR has_permission('reception.receive'::text)));
CREATE POLICY sedes_select ON public.sedes AS PERMISSIVE FOR SELECT TO authenticated USING ((am_i_owner() OR is_admin() OR user_in_lab(lab_id)));
CREATE POLICY sedes_write ON public.sedes AS PERMISSIVE FOR ALL TO authenticated USING ((am_i_owner() OR is_admin())) WITH CHECK ((am_i_owner() OR is_admin()));
CREATE POLICY shipping_addresses_select ON public.shipping_addresses AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY shipping_addresses_write ON public.shipping_addresses AS PERMISSIVE FOR ALL TO authenticated USING (has_permission('addresses.manage'::text)) WITH CHECK (has_permission('addresses.manage'::text));
CREATE POLICY smtp_accounts_delete ON public.smtp_accounts AS PERMISSIVE FOR DELETE TO authenticated USING (is_admin());
CREATE POLICY smtp_accounts_insert ON public.smtp_accounts AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((is_admin() OR (lower(TRIM(BOTH FROM email)) = ( SELECT lower(TRIM(BOTH FROM p.email)) AS lower
   FROM profiles p
  WHERE (p.id = auth.uid())))));
CREATE POLICY smtp_accounts_select ON public.smtp_accounts AS PERMISSIVE FOR SELECT TO authenticated USING ((is_admin() OR (lower(TRIM(BOTH FROM email)) = ( SELECT lower(TRIM(BOTH FROM p.email)) AS lower
   FROM profiles p
  WHERE (p.id = auth.uid())))));
CREATE POLICY smtp_accounts_update ON public.smtp_accounts AS PERMISSIVE FOR UPDATE TO authenticated USING ((is_admin() OR (lower(TRIM(BOTH FROM email)) = ( SELECT lower(TRIM(BOTH FROM p.email)) AS lower
   FROM profiles p
  WHERE (p.id = auth.uid()))))) WITH CHECK ((is_admin() OR (lower(TRIM(BOTH FROM email)) = ( SELECT lower(TRIM(BOTH FROM p.email)) AS lower
   FROM profiles p
  WHERE (p.id = auth.uid())))));
CREATE POLICY sofia_devices_delete ON public.sofia_devices AS PERMISSIVE FOR DELETE TO authenticated USING (((owner_id = auth.uid()) OR is_admin()));
CREATE POLICY sofia_devices_select ON public.sofia_devices AS PERMISSIVE FOR SELECT TO authenticated USING (((owner_id = auth.uid()) OR is_admin()));
CREATE POLICY sofia_devices_update ON public.sofia_devices AS PERMISSIVE FOR UPDATE TO authenticated USING ((owner_id = auth.uid())) WITH CHECK ((owner_id = auth.uid()));
CREATE POLICY user_permissions_read ON public.user_permissions AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY user_permissions_write ON public.user_permissions AS PERMISSIVE FOR ALL TO authenticated USING ((has_permission('permissions.manage'::text) AND ((NOT is_owner_row(user_id)) OR (auth.uid() = user_id)))) WITH CHECK ((has_permission('permissions.manage'::text) AND ((NOT is_owner_row(user_id)) OR (auth.uid() = user_id))));
CREATE POLICY vendor_overrides_select ON public.vendor_lab_overrides AS PERMISSIVE FOR SELECT TO authenticated USING ((am_i_owner() OR is_admin() OR user_in_lab(lab_id)));
CREATE POLICY vendor_overrides_write ON public.vendor_lab_overrides AS PERMISSIVE FOR ALL TO authenticated USING ((am_i_owner() OR is_admin() OR is_lab_manager(lab_id))) WITH CHECK ((am_i_owner() OR is_admin() OR is_lab_manager(lab_id)));
CREATE POLICY vendors_delete ON public.vendors AS PERMISSIVE FOR DELETE TO authenticated USING (has_permission('vendors.manage'::text));
CREATE POLICY vendors_insert ON public.vendors AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (has_permission('vendors.manage'::text));
CREATE POLICY vendors_select ON public.vendors AS PERMISSIVE FOR SELECT TO authenticated USING ((am_i_owner() OR is_admin() OR (scope = 'global'::text) OR ((lab_id IS NOT NULL) AND user_in_lab(lab_id))));
CREATE POLICY vendors_update ON public.vendors AS PERMISSIVE FOR UPDATE TO authenticated USING (has_permission('vendors.manage'::text)) WITH CHECK (has_permission('vendors.manage'::text));
CREATE OR REPLACE FUNCTION public._solicitud_visible(p_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.requests r
     where r.id = p_id
       and (
         public.am_i_owner()
         or public.is_admin()
         or r.requester_id = auth.uid()
         or (r.lab_id is not null and public.user_in_lab(r.lab_id))
       )
  );
$function$
;
CREATE OR REPLACE FUNCTION public.add_or_update_inventory_item(product_name_in text, catalog_number_in text, brand_in text DEFAULT NULL::text, quantity_in numeric DEFAULT 0, unit_price_in numeric DEFAULT NULL::numeric, format_in text DEFAULT NULL::text, sede_id_in text DEFAULT NULL::text)
 RETURNS inventory
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  row public.inventory;
begin
  loop
    select * into row
      from public.inventory
     where product_name = product_name_in
       and catalog_number = catalog_number_in
       and sede_id is not distinct from sede_id_in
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
        product_name, catalog_number, brand, quantity, unit_price, format, sede_id
      ) values (
        product_name_in, catalog_number_in, brand_in, quantity_in, unit_price_in, format_in, sede_id_in
      )
      returning * into row;
      return row;
    exception when unique_violation then
      null;
    end;
  end loop;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.is_lab_manager(p_lab_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.am_i_owner()
    OR public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.lab_members m
      WHERE m.lab_id = p_lab_id
        AND m.user_id = auth.uid()
        AND m.role IN ('admin_lab', 'lab_order_manager')
    );
$function$
;
CREATE OR REPLACE FUNCTION public.requests_fill_lab_sede()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_sede text;
  v_lab uuid;
BEGIN
  -- Preferir sede explícita; si no, la de la dirección de envío
  v_sede := NEW.sede_id;
  IF v_sede IS NULL AND NEW.shipping_address_id IS NOT NULL THEN
    SELECT a.sede_id INTO v_sede
    FROM public.shipping_addresses a
    WHERE a.id = NEW.shipping_address_id;
  END IF;

  IF v_sede IS NOT NULL THEN
    NEW.sede_id := v_sede;
    SELECT s.lab_id INTO v_lab FROM public.sedes s WHERE s.id = v_sede LIMIT 1;
    IF v_lab IS NOT NULL THEN
      NEW.lab_id := v_lab;
    END IF;
  END IF;

  -- Fallback FarBioQ si aún no hay lab
  IF NEW.lab_id IS NULL THEN
    NEW.lab_id := 'a0000000-0000-4000-8000-000000000001';
  END IF;

  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.user_in_lab(p_lab_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.am_i_owner()
    OR public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.lab_members m
      WHERE m.lab_id = p_lab_id AND m.user_id = auth.uid()
    );
$function$
;

-- Elementos nuevos de la migracion
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT schemaname, tablename FROM pg_policies WHERE policyname = 'lab_feature_gate' LOOP
    EXECUTE format('DROP POLICY IF EXISTS lab_feature_gate ON %I.%I', r.schemaname, r.tablename);
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS fill_lab_inventory ON public.inventory;
DROP TRIGGER IF EXISTS fill_lab_shipping ON public.shipping_addresses;
DROP TRIGGER IF EXISTS fill_lab_billing ON public.billing_addresses;
DROP TRIGGER IF EXISTS fill_lab_account_managers ON public.account_managers;
DROP TRIGGER IF EXISTS fill_lab_projects ON public.projects;
DROP TRIGGER IF EXISTS fill_lab_expenditures ON public.expenditures;
DROP TRIGGER IF EXISTS fill_lab_vendors ON public.vendors;
DROP FUNCTION IF EXISTS public.fill_lab_from_sede();
DROP FUNCTION IF EXISTS public.fill_lab_default();
DROP FUNCTION IF EXISTS public.fill_lab_expenditure();
DROP FUNCTION IF EXISTS public.fill_lab_vendor();

GRANT UPDATE ON public.labs TO authenticated;
ALTER TABLE public.labs DROP CONSTRAINT IF EXISTS labs_slug_valido;

NOTIFY pgrst, 'reload schema';

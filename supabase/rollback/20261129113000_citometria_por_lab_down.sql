-- Deshace 20261129113000_citometria_por_lab.sql. GENERADO por scripts/generar-citometria-por-lab.py.
-- Vuelve a las políticas y funciones de 20261128*. Los lab_id rellenados se conservan.
DROP TRIGGER IF EXISTS ab_vials_mismo_lab ON public.ab_vials;
DROP FUNCTION IF EXISTS public.ab_vials_mismo_lab();
DROP TRIGGER IF EXISTS fill_lab_ab_products ON public.ab_products;
DROP TRIGGER IF EXISTS fill_lab_panels ON public.panels;
DROP INDEX IF EXISTS public.ab_products_lab_id_idx;
DROP INDEX IF EXISTS public.panels_lab_id_idx;

DROP POLICY IF EXISTS ab_products_select ON public.ab_products;
DROP POLICY IF EXISTS ab_products_insert ON public.ab_products;
DROP POLICY IF EXISTS ab_products_update ON public.ab_products;
DROP POLICY IF EXISTS ab_products_delete ON public.ab_products;
DROP POLICY IF EXISTS ab_vials_select ON public.ab_vials;
DROP POLICY IF EXISTS ab_vials_insert ON public.ab_vials;
DROP POLICY IF EXISTS ab_vials_update ON public.ab_vials;
DROP POLICY IF EXISTS ab_vials_delete ON public.ab_vials;
DROP POLICY IF EXISTS panels_select ON public.panels;
DROP POLICY IF EXISTS panels_write ON public.panels;
DROP POLICY IF EXISTS panel_mixes_select ON public.panel_mixes;
DROP POLICY IF EXISTS panel_mixes_write ON public.panel_mixes;
DROP POLICY IF EXISTS panel_rows_select ON public.panel_rows;
DROP POLICY IF EXISTS panel_rows_write ON public.panel_rows;
DROP POLICY IF EXISTS panel_reagents_select ON public.panel_reagents;
DROP POLICY IF EXISTS panel_reagents_write ON public.panel_reagents;

CREATE POLICY ab_products_select ON public.ab_products
  FOR SELECT TO authenticated
  USING (
    public.has_permission('antibodies.view')
    AND (public.am_i_owner() OR public.is_admin()
         OR lab_id IS NULL OR public.user_in_lab(lab_id))
  );
CREATE POLICY ab_products_insert ON public.ab_products
  FOR INSERT TO authenticated
  WITH CHECK (public.has_permission('antibodies.manage'));
CREATE POLICY ab_products_update ON public.ab_products
  FOR UPDATE TO authenticated
  USING (public.has_permission('antibodies.manage'))
  WITH CHECK (public.has_permission('antibodies.manage'));
CREATE POLICY ab_products_delete ON public.ab_products
  FOR DELETE TO authenticated
  USING (public.has_permission('antibodies.manage'));

-- Viales: misma visibilidad que el inventario general (por sede).
CREATE POLICY ab_vials_select ON public.ab_vials
  FOR SELECT TO authenticated
  USING (
    public.has_permission('antibodies.view')
    AND (public.am_i_owner() OR public.is_admin()
         OR sede_id IS NULL OR public.user_in_lab(public.sede_lab_id(sede_id)))
  );
CREATE POLICY ab_vials_insert ON public.ab_vials
  FOR INSERT TO authenticated
  WITH CHECK (public.has_permission('antibodies.manage') OR public.has_permission('reception.receive'));
CREATE POLICY ab_vials_update ON public.ab_vials
  FOR UPDATE TO authenticated
  USING (public.has_permission('antibodies.manage'))
  WITH CHECK (public.has_permission('antibodies.manage'));
CREATE POLICY ab_vials_delete ON public.ab_vials
  FOR DELETE TO authenticated
  USING (public.has_permission('antibodies.manage'));


CREATE OR REPLACE FUNCTION public._panel_visible(p_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.has_permission('antibodies.view') AND EXISTS (
    SELECT 1 FROM public.panels p
     WHERE p.id = p_id
       AND (public.am_i_owner() OR public.is_admin()
            OR p.lab_id IS NULL OR public.user_in_lab(p.lab_id))
  );
$$;
REVOKE ALL ON FUNCTION public._panel_visible(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._panel_visible(uuid) TO authenticated;

CREATE POLICY panels_select ON public.panels
  FOR SELECT TO authenticated
  USING (
    public.has_permission('antibodies.view')
    AND (public.am_i_owner() OR public.is_admin()
         OR lab_id IS NULL OR public.user_in_lab(lab_id))
  );
CREATE POLICY panels_write ON public.panels
  FOR ALL TO authenticated
  USING (public.has_permission('panels.manage'))
  WITH CHECK (public.has_permission('panels.manage'));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['panel_mixes', 'panel_rows', 'panel_reagents']
  LOOP
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public._panel_visible(panel_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.has_permission(''panels.manage'')) WITH CHECK (public.has_permission(''panels.manage''))', t || '_write', t);
  END LOOP;
END $$;


create or replace function public.ab_last_prices()
returns table (product_id uuid, unit_price numeric, price_date timestamptz, request_id uuid)
language sql
stable
security invoker
set search_path = public
as $$
  select distinct on (p.id) p.id, ri.unit_price, r.created_at, r.id
    from public.ab_products p
    join public.request_items ri
      on public.ab_norm(ri.catalog_number) = public.ab_norm(p.catalog_number)
    join public.requests r on r.id = ri.request_id
   where p.catalog_number is not null
     and ri.unit_price is not null and ri.unit_price > 0
     and r.status::text not in ('Denied', 'Cancelled')
   order by p.id, r.created_at desc;
$$;

CREATE OR REPLACE FUNCTION public.save_panel(p jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_actual timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión.';
  END IF;
  IF NOT public.has_permission('panels.manage') THEN
    RAISE EXCEPTION 'No tienes permiso para guardar paneles.';
  END IF;
  IF nullif(trim(coalesce(p ->> 'name', '')), '') IS NULL THEN
    RAISE EXCEPTION 'El panel necesita un nombre.';
  END IF;

  IF v_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.panels WHERE id = v_id) THEN
    IF NOT public._panel_visible(v_id) THEN
      RAISE EXCEPTION 'Panel no encontrado.';
    END IF;
    -- Bloquea la fila: dos guardados a la vez se turnan.
    SELECT updated_at INTO v_actual FROM public.panels WHERE id = v_id FOR UPDATE;
    IF nullif(p ->> 'expected_updated_at', '') IS NOT NULL
       AND v_actual <> (p ->> 'expected_updated_at')::timestamptz THEN
      RAISE EXCEPTION 'Otra persona ha guardado este panel después de que lo abrieras. Recarga para ver sus cambios, o guarda los tuyos como copia.'
        USING ERRCODE = '40001';
    END IF;
    UPDATE public.panels SET
      name          = trim(p ->> 'name'),
      version       = nullif(trim(coalesce(p ->> 'version', '')), ''),
      owner_name    = nullif(trim(coalesce(p ->> 'owner_name', '')), ''),
      panel_date    = coalesce(nullif(p ->> 'panel_date', '')::date, panel_date),
      n_samples     = coalesce((p ->> 'n_samples')::integer, n_samples),
      surplus_mode  = coalesce(p ->> 'surplus_mode', surplus_mode),
      surplus_value = coalesce((p ->> 'surplus_value')::numeric, surplus_value),
      notes         = nullif(trim(coalesce(p ->> 'notes', '')), ''),
      cytometer_id  = coalesce(nullif(p ->> 'cytometer_id', ''), cytometer_id)
    WHERE id = v_id;
  ELSE
    INSERT INTO public.panels
      (id, lab_id, cytometer_id, name, version, owner_id, owner_name, panel_date,
       n_samples, surplus_mode, surplus_value, notes, parent_panel_id)
    VALUES (
      coalesce(v_id, gen_random_uuid()),
      nullif(p ->> 'lab_id', '')::uuid,
      coalesce(nullif(p ->> 'cytometer_id', ''), 'nl3l'),
      trim(p ->> 'name'),
      nullif(trim(coalesce(p ->> 'version', '')), ''),
      auth.uid(),
      nullif(trim(coalesce(p ->> 'owner_name', '')), ''),
      coalesce(nullif(p ->> 'panel_date', '')::date, current_date),
      coalesce((p ->> 'n_samples')::integer, 1),
      coalesce(p ->> 'surplus_mode', 'none'),
      coalesce((p ->> 'surplus_value')::numeric, 0),
      nullif(trim(coalesce(p ->> 'notes', '')), ''),
      (SELECT id FROM public.panels WHERE id = nullif(p ->> 'parent_panel_id', '')::uuid)
    )
    RETURNING id INTO v_id;
  END IF;

  -- Hijos: se sustituyen enteros (el cliente manda el panel completo).
  DELETE FROM public.panel_rows     WHERE panel_id = v_id;
  DELETE FROM public.panel_reagents WHERE panel_id = v_id;
  DELETE FROM public.panel_mixes    WHERE panel_id = v_id;

  INSERT INTO public.panel_mixes (id, panel_id, code, label, sort_order, final_volume_ul, mix_volume_ul, buffer_name)
  SELECT (m ->> 'id')::uuid, v_id, m ->> 'code', coalesce(m ->> 'label', m ->> 'code'),
         coalesce((m ->> 'sort_order')::integer, 0),
         coalesce((m ->> 'final_volume_ul')::numeric, 100),
         coalesce((m ->> 'mix_volume_ul')::numeric, 50),
         coalesce(nullif(m ->> 'buffer_name', ''), 'FACS Buffer')
    FROM jsonb_array_elements(coalesce(p -> 'mixes', '[]'::jsonb)) m;

  INSERT INTO public.panel_rows
    (id, panel_id, mix_ids, detector, marker, fluorochrome_id, product_id, dilution, highlight, notes, sort_order)
  SELECT coalesce(nullif(r ->> 'id', '')::uuid, gen_random_uuid()), v_id,
         -- solo mixes que existen en este panel
         coalesce((SELECT array_agg(DISTINCT x.id)
                     FROM jsonb_array_elements_text(coalesce(r -> 'mix_ids', '[]'::jsonb)) e(v)
                     JOIN public.panel_mixes x ON x.id = e.v::uuid AND x.panel_id = v_id), '{}'),
         nullif(r ->> 'detector', ''), r ->> 'marker',
         nullif(r ->> 'fluorochrome_id', '')::uuid, nullif(r ->> 'product_id', '')::uuid,
         nullif(r ->> 'dilution', '')::numeric, coalesce((r ->> 'highlight')::boolean, false),
         nullif(r ->> 'notes', ''), coalesce((r ->> 'sort_order')::integer, 0)
    FROM jsonb_array_elements(coalesce(p -> 'rows', '[]'::jsonb)) r;

  INSERT INTO public.panel_reagents (id, panel_id, name, kind, ul_per_sample, notes, sort_order)
  SELECT coalesce(nullif(g ->> 'id', '')::uuid, gen_random_uuid()), v_id,
         g ->> 'name', coalesce(g ->> 'kind', 'other'),
         coalesce(g -> 'ul_per_sample', '{}'::jsonb), nullif(g ->> 'notes', ''),
         coalesce((g ->> 'sort_order')::integer, 0)
    FROM jsonb_array_elements(coalesce(p -> 'reagents', '[]'::jsonb)) g;

  RETURN v_id;
END;
$$;

DROP FUNCTION IF EXISTS public.ab_product_lab(uuid);
DROP FUNCTION IF EXISTS public.panel_lab(uuid);

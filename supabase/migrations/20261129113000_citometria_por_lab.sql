-- Citometría (anticuerpos y paneles) con aislamiento estricto por laboratorio
-- =================================================================
-- GENERADO por scripts/generar-citometria-por-lab.py. No editar a mano.
--
-- 20261129100000 quitó el acceso global de propietario y Admin y dejó solo la
-- pertenencia al lab. A las tablas de citometría les puso la puerta de la función
-- («citometria»), pero sus políticas propias seguían dejando pasar a propietario
-- y Admin, y a cualquiera cuando el producto o el panel no tenían laboratorio.
--
-- Desde aquí:
--   · Todo producto y todo panel pertenece a un lab (se rellena solo al crear).
--   · Un vial es del lab de su producto.
--   · Ver y escribir dependen de has_lab_permission(permiso, lab): la matriz
--     global Y ser miembro del lab (el admin del lab conserva su trabajo).
--   · Las funciones SECURITY DEFINER (save_panel) comprueban lo mismo.
--
-- Las tablas de referencia (citómetros, detectores, fluorocromos, alias, firmas)
-- siguen siendo comunes a todos los labs con la función: son datos del fabricante.
--
-- Depende de 20261128100000..140000 y de 20261129100000. Vale aplicarla tanto si
-- las 20261128* entraron antes como después de aquella.

-- ------------------------------------------------------------------
-- 1) Lab de un producto / de un panel (sin pasar por RLS)
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ab_product_lab(p_product_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT lab_id FROM public.ab_products WHERE id = p_product_id;
$$;

CREATE OR REPLACE FUNCTION public.panel_lab(p_panel_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT lab_id FROM public.panels WHERE id = p_panel_id;
$$;

REVOKE ALL ON FUNCTION public.ab_product_lab(uuid), public.panel_lab(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ab_product_lab(uuid), public.panel_lab(uuid) TO authenticated;

-- ------------------------------------------------------------------
-- 2) Todo tiene laboratorio
-- ------------------------------------------------------------------
-- Lo que hubiera sin lab (la semilla de las hojas, paneles de prueba) pasa a
-- FarBioQ, el único lab con la función hasta ahora.
DO $$
DECLARE
  f constant uuid := 'a0000000-0000-4000-8000-000000000001';
BEGIN
  IF EXISTS (SELECT 1 FROM public.labs WHERE id = f) THEN
    UPDATE public.ab_products SET lab_id = f WHERE lab_id IS NULL;
    UPDATE public.panels SET lab_id = f WHERE lab_id IS NULL;
  END IF;
END $$;

DROP TRIGGER IF EXISTS fill_lab_ab_products ON public.ab_products;
CREATE TRIGGER fill_lab_ab_products BEFORE INSERT ON public.ab_products
  FOR EACH ROW EXECUTE FUNCTION public.fill_lab_default();
DROP TRIGGER IF EXISTS fill_lab_panels ON public.panels;
CREATE TRIGGER fill_lab_panels BEFORE INSERT ON public.panels
  FOR EACH ROW EXECUTE FUNCTION public.fill_lab_default();

CREATE INDEX IF NOT EXISTS ab_products_lab_id_idx ON public.ab_products (lab_id);
CREATE INDEX IF NOT EXISTS panels_lab_id_idx ON public.panels (lab_id);

-- Un vial que viene de un pedido es del mismo lab que el pedido: la recepción
-- (receive_items, SECURITY DEFINER) no puede dejar viales en el producto de otro lab.
CREATE OR REPLACE FUNCTION public.ab_vials_mismo_lab()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.request_id IS NOT NULL
     AND public.request_lab(NEW.request_id) IS DISTINCT FROM public.ab_product_lab(NEW.product_id) THEN
    RAISE EXCEPTION 'El anticuerpo y el pedido son de laboratorios distintos.';
  END IF;
  IF NEW.sede_id IS NOT NULL
     AND public.sede_lab_id(NEW.sede_id) IS DISTINCT FROM public.ab_product_lab(NEW.product_id) THEN
    RAISE EXCEPTION 'La sede del vial no es del laboratorio del anticuerpo.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS ab_vials_mismo_lab ON public.ab_vials;
CREATE TRIGGER ab_vials_mismo_lab BEFORE INSERT OR UPDATE OF product_id, request_id, sede_id ON public.ab_vials
  FOR EACH ROW EXECUTE FUNCTION public.ab_vials_mismo_lab();

-- ------------------------------------------------------------------
-- 3) Políticas
-- ------------------------------------------------------------------
DROP POLICY IF EXISTS ab_products_select ON public.ab_products;
DROP POLICY IF EXISTS ab_products_insert ON public.ab_products;
DROP POLICY IF EXISTS ab_products_update ON public.ab_products;
DROP POLICY IF EXISTS ab_products_delete ON public.ab_products;
CREATE POLICY ab_products_select ON public.ab_products
  FOR SELECT TO authenticated USING (public.has_lab_permission('antibodies.view', lab_id));
CREATE POLICY ab_products_insert ON public.ab_products
  FOR INSERT TO authenticated WITH CHECK (public.has_lab_permission('antibodies.manage', lab_id));
CREATE POLICY ab_products_update ON public.ab_products
  FOR UPDATE TO authenticated
  USING (public.has_lab_permission('antibodies.manage', lab_id))
  WITH CHECK (public.has_lab_permission('antibodies.manage', lab_id));
CREATE POLICY ab_products_delete ON public.ab_products
  FOR DELETE TO authenticated USING (public.has_lab_permission('antibodies.manage', lab_id));

DROP POLICY IF EXISTS ab_vials_select ON public.ab_vials;
DROP POLICY IF EXISTS ab_vials_insert ON public.ab_vials;
DROP POLICY IF EXISTS ab_vials_update ON public.ab_vials;
DROP POLICY IF EXISTS ab_vials_delete ON public.ab_vials;
CREATE POLICY ab_vials_select ON public.ab_vials
  FOR SELECT TO authenticated
  USING (public.has_lab_permission('antibodies.view', public.ab_product_lab(product_id)));
CREATE POLICY ab_vials_insert ON public.ab_vials
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_lab_permission('antibodies.manage', public.ab_product_lab(product_id))
    OR public.has_lab_permission('reception.receive', public.ab_product_lab(product_id))
  );
CREATE POLICY ab_vials_update ON public.ab_vials
  FOR UPDATE TO authenticated
  USING (public.has_lab_permission('antibodies.manage', public.ab_product_lab(product_id)))
  WITH CHECK (public.has_lab_permission('antibodies.manage', public.ab_product_lab(product_id)));
CREATE POLICY ab_vials_delete ON public.ab_vials
  FOR DELETE TO authenticated
  USING (public.has_lab_permission('antibodies.manage', public.ab_product_lab(product_id)));

CREATE OR REPLACE FUNCTION public._panel_visible(p_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.has_lab_permission('antibodies.view', public.panel_lab(p_id));
$$;

DROP POLICY IF EXISTS panels_select ON public.panels;
DROP POLICY IF EXISTS panels_write ON public.panels;
CREATE POLICY panels_select ON public.panels
  FOR SELECT TO authenticated USING (public.has_lab_permission('antibodies.view', lab_id));
CREATE POLICY panels_write ON public.panels
  FOR ALL TO authenticated
  USING (public.has_lab_permission('panels.manage', lab_id))
  WITH CHECK (public.has_lab_permission('panels.manage', lab_id));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['panel_mixes', 'panel_rows', 'panel_reagents'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_write', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated '
      'USING (public.has_lab_permission(''panels.manage'', public.panel_lab(panel_id))) '
      'WITH CHECK (public.has_lab_permission(''panels.manage'', public.panel_lab(panel_id)))',
      t || '_write', t);
  END LOOP;
END $$;

-- ------------------------------------------------------------------
-- 4) Último precio: solo de pedidos del mismo lab que el producto
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ab_last_prices()
RETURNS TABLE (product_id uuid, unit_price numeric, price_date timestamptz, request_id uuid)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT DISTINCT ON (p.id) p.id, ri.unit_price, r.created_at, r.id
    FROM public.ab_products p
    JOIN public.request_items ri
      ON public.ab_norm(ri.catalog_number) = public.ab_norm(p.catalog_number)
    JOIN public.requests r ON r.id = ri.request_id AND r.lab_id = p.lab_id
   WHERE p.catalog_number IS NOT NULL
     AND ri.unit_price IS NOT NULL AND ri.unit_price > 0
     AND r.status::text NOT IN ('Denied', 'Cancelled')
   ORDER BY p.id, r.created_at DESC;
$$;
REVOKE EXECUTE ON FUNCTION public.ab_last_prices() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ab_last_prices() TO authenticated;

-- ------------------------------------------------------------------
-- 5) save_panel: mismos pasos, permisos por lab
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_panel(p jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_actual timestamptz;
  v_lab uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión.';
  END IF;
  IF NOT public.my_lab_has_feature('citometria') THEN
    RAISE EXCEPTION 'Tu laboratorio no tiene activada la citometría.';
  END IF;
  IF nullif(trim(coalesce(p ->> 'name', '')), '') IS NULL THEN
    RAISE EXCEPTION 'El panel necesita un nombre.';
  END IF;

  IF v_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.panels WHERE id = v_id) THEN
    IF NOT public._panel_visible(v_id) THEN
      RAISE EXCEPTION 'Panel no encontrado.';
    END IF;
    IF NOT public.has_lab_permission('panels.manage', public.panel_lab(v_id)) THEN
      RAISE EXCEPTION 'No tienes permiso para guardar paneles.';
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
    -- Panel nuevo: en el lab que diga el cliente o, si no, en el único de la persona.
    v_lab := coalesce(nullif(p ->> 'lab_id', '')::uuid, public.default_lab());
    IF v_lab IS NULL THEN
      RAISE EXCEPTION 'No se pudo determinar el laboratorio del panel.';
    END IF;
    IF NOT public.has_lab_permission('panels.manage', v_lab) THEN
      RAISE EXCEPTION 'No tienes permiso para guardar paneles.';
    END IF;
    INSERT INTO public.panels
      (id, lab_id, cytometer_id, name, version, owner_id, owner_name, panel_date,
       n_samples, surplus_mode, surplus_value, notes, parent_panel_id)
    VALUES (
      coalesce(v_id, gen_random_uuid()),
      v_lab,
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
      (SELECT id FROM public.panels
        WHERE id = nullif(p ->> 'parent_panel_id', '')::uuid AND public._panel_visible(id))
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

REVOKE ALL ON FUNCTION public.save_panel(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_panel(jsonb) TO authenticated;

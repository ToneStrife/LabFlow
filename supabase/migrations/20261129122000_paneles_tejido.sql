-- Paneles: tejido o tipo de muestra
-- =================================================================
-- GENERADO por scripts/generar-paneles-tejido.py. No editar a mano.
--
-- La dilución de un anticuerpo depende del tejido (PBMC, sangre total, bazo...).
-- Con el tejido apuntado en cada panel, al montar uno nuevo se puede proponer la
-- dilución que ya se usó con ese anticuerpo en otro panel del mismo tejido.
ALTER TABLE public.panels ADD COLUMN IF NOT EXISTS tissue text;
COMMENT ON COLUMN public.panels.tissue IS 'Tejido o tipo de muestra (PBMC, sangre total...). Sirve para proponer diluciones entre paneles.';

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
      tissue        = nullif(trim(coalesce(p ->> 'tissue', '')), ''),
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
       n_samples, surplus_mode, surplus_value, notes, parent_panel_id, tissue)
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
        WHERE id = nullif(p ->> 'parent_panel_id', '')::uuid AND public._panel_visible(id)),
      nullif(trim(coalesce(p ->> 'tissue', '')), '')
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

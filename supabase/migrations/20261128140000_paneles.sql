-- Diseñador de paneles de citometría (fase 4).
-- =================================================================
--   panels          cabecera: nombre, versión, propietario, fecha, n.º de muestras
--   panel_mixes     mixes del panel (CXCRc, EXTRA, INTRA...) con Vf y Vm
--   panel_rows      un marcador por fila: detector, fluorocromo, anticuerpo, dilución y
--                   mixes donde va (uno o varios: p. ej. CD4 en EXTRA e INTRA)
--   panel_reagents  reactivos (suero, SB, FcX, viabilidad) en µL por muestra y por mix
--
-- Tinción secuencial: Vf es el volumen final con el mix ya añadido (sobre él se
-- calcula cada anticuerpo) y Vm el volumen del propio mix.
--
-- Los cálculos (µL por muestra, totales, buffer) NO se guardan: se derivan en la
-- aplicación (src/lib/panel-calc.ts) y en el Excel con fórmulas.
--
-- Vuelta atrás: supabase/rollback/20261128140000_paneles_down.sql

CREATE TABLE IF NOT EXISTS public.panels (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lab_id        uuid REFERENCES public.labs(id) ON DELETE SET NULL,
  cytometer_id  text NOT NULL DEFAULT 'nl3l' REFERENCES public.cytometers(id),
  name          text NOT NULL,
  version       text,
  owner_id      uuid DEFAULT auth.uid(),
  owner_name    text,
  panel_date    date NOT NULL DEFAULT current_date,
  n_samples     integer NOT NULL DEFAULT 1 CHECK (n_samples > 0),
  -- Excedente: 'none', 'percent' (+N %) o 'extra' (n + N muestras)
  surplus_mode  text NOT NULL DEFAULT 'none' CHECK (surplus_mode IN ('none', 'percent', 'extra', 'auto')),
  surplus_value numeric NOT NULL DEFAULT 0 CHECK (surplus_value >= 0),
  notes         text,
  -- Panel del que se copió (copias y versiones nuevas). Solo informativo.
  parent_panel_id uuid REFERENCES public.panels(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.panel_mixes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  panel_id        uuid NOT NULL REFERENCES public.panels(id) ON DELETE CASCADE,
  code            text NOT NULL,              -- CXCRc, EXTRA, INTRA
  label           text NOT NULL,              -- Extracellular, Intracellular...
  sort_order      integer NOT NULL DEFAULT 0,
  final_volume_ul numeric NOT NULL DEFAULT 100 CHECK (final_volume_ul > 0),  -- Vf
  mix_volume_ul   numeric NOT NULL DEFAULT 50 CHECK (mix_volume_ul > 0),     -- Vm
  buffer_name     text NOT NULL DEFAULT 'FACS Buffer',
  UNIQUE (panel_id, code)
);

CREATE TABLE IF NOT EXISTS public.panel_rows (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  panel_id        uuid NOT NULL REFERENCES public.panels(id) ON DELETE CASCADE,
  -- Mixes donde va el anticuerpo. Sin clave ajena (es un array): save_panel solo
  -- guarda ids de mixes del propio panel.
  mix_ids         uuid[] NOT NULL DEFAULT '{}',
  detector        text,                       -- V1, B14...; nulo = sin colocar
  marker          text NOT NULL,
  fluorochrome_id uuid REFERENCES public.fluorochromes(id) ON DELETE SET NULL,
  product_id      uuid REFERENCES public.ab_products(id) ON DELETE SET NULL,  -- nulo = por pedir
  dilution        numeric CHECK (dilution IS NULL OR dilution > 0),           -- 1:N
  highlight       boolean NOT NULL DEFAULT false,  -- resaltado amarillo (pendiente/duda)
  notes           text,
  sort_order      integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS panel_rows_panel_idx ON public.panel_rows (panel_id);

CREATE TABLE IF NOT EXISTS public.panel_reagents (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  panel_id   uuid NOT NULL REFERENCES public.panels(id) ON DELETE CASCADE,
  name       text NOT NULL,
  kind       text NOT NULL DEFAULT 'other' CHECK (kind IN ('blocking', 'buffer', 'viability', 'other')),
  -- µL por muestra en cada mix: { "<mix_id>": 5, ... }. Vacío = fuera de los mixes.
  ul_per_sample jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes      text,                       -- «1:2000», «se añade antes»...
  sort_order integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS panel_reagents_panel_idx ON public.panel_reagents (panel_id);

DROP TRIGGER IF EXISTS panels_touch ON public.panels;
CREATE TRIGGER panels_touch BEFORE UPDATE ON public.panels
  FOR EACH ROW EXECUTE FUNCTION public.ab_touch_updated_at();

-- RLS: los ve quien ve anticuerpos (del lab o sin lab); los edita panels.manage.
ALTER TABLE public.panels         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.panel_mixes    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.panel_rows     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.panel_reagents ENABLE ROW LEVEL SECURITY;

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

-- Guardar un panel completo en una sola transacción.
-- p: { id?, name, version, owner_name, panel_date, n_samples, surplus_mode,
--      surplus_value, notes, cytometer_id, lab_id,
--      mixes:    [{ id, code, label, sort_order, final_volume_ul, mix_volume_ul, buffer_name }],
--      rows:     [{ id, mix_ids: [uuid], detector, marker, fluorochrome_id, product_id, dilution, highlight, notes, sort_order }],
--      reagents: [{ id, name, kind, ul_per_sample: { mix_id: µL }, notes, sort_order }] }
-- Los id de mixes, filas y reactivos los genera el cliente (uuid).
-- expected_updated_at: el updated_at que tenía el panel cuando se abrió. Si otra
-- persona lo ha guardado después, se rechaza en vez de pisar sus cambios.
-- parent_panel_id: solo al crear (copia o versión nueva de otro panel).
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

REVOKE ALL ON FUNCTION public.save_panel(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_panel(jsonb) TO authenticated;

-- Anticuerpos: API para un bot (Telegram, Slack, Sofía)
-- =================================================================
-- Tres operaciones sobre el inventario de anticuerpos, pensadas para mensajes
-- en lenguaje natural:
--
--   «¿queda CD19 APC-Fire 810?»        -> ab_hay_stock(texto)
--   «se ha acabado el CD19 APC-Fire»   -> ab_marcar_agotado(texto)
--   «el CD27 BV510 está por acabarse»  -> ab_marcar_estado(texto, 'low')
--   «ha llegado el CD27 BV510»         -> ab_registrar_recibido(texto, unidades, lote, caducidad, ...)
--
-- El texto puede ser la frase entera: se parte en palabras y se busca el
-- marcador (o un alias), el fluorocromo (o un alias) y la referencia de
-- catálogo. Si casa más de un producto NO se escribe nada: se devuelven los
-- candidatos para que el bot pregunte.
--
-- Todas devuelven jsonb con «ok». Cuando no se hace nada, «motivo» dice por qué:
-- sin_permiso, no_encontrado, ambiguo, sin_viales, estado_no_valido.
--
-- Dos formas de llamarlas:
--   1) Con la sesión de una persona de LabFlow (JWT): ab_*. Valen sus permisos
--      (antibodies.view / antibodies.manage) EN EL LAB del producto, y solo en
--      labs con la función «citometria».
--   2) Con el token de un aparato emparejado, como Sofía: sofia_ab_*(p_token, ...).
--      Actúan como la persona dueña del aparato.
--
-- Depende de 20261128100000 (inventario), 20261129100000 (aislamiento por lab)
-- y 20261129113000 (citometría por lab).

-- ------------------------------------------------------------------
-- 1) Visibilidad y permisos (por lab, sin atajos de propietario ni Admin)
-- ------------------------------------------------------------------
-- Ve el producto: su lab tiene la función y la persona tiene el permiso en él.
CREATE OR REPLACE FUNCTION public._ab_producto_visible(p_lab uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.my_lab_has_feature('citometria') AND public.has_lab_permission('antibodies.view', p_lab);
$$;

-- Tiene el permiso en alguno de sus labs (para contestar «sin permiso» antes de buscar).
CREATE OR REPLACE FUNCTION public._ab_puede(p_key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.my_lab_has_feature('citometria')
     AND EXISTS (SELECT 1 FROM public.lab_members m
                  WHERE m.user_id = auth.uid() AND public.has_lab_permission(p_key, m.lab_id));
$$;

-- ------------------------------------------------------------------
-- 2) Del texto a los productos
-- ------------------------------------------------------------------
-- Se comparan grupos de 1 a 3 palabras seguidas, normalizados, con el marcador,
-- el fluorocromo y la referencia. Así «APC-Fire 810», «APC Fire 810» y
-- «apcfire810» valen igual, y «CD3» no casa con «CD38».
-- Si el texto nombra un fluorocromo, solo valen los productos con ESE
-- fluorocromo: «CD19 PE» no devuelve el CD19 APC aunque sea el único CD19.
CREATE OR REPLACE FUNCTION public._ab_resolver(p_texto text)
RETURNS TABLE (product_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH tok AS (
    SELECT x.ord, public.ab_norm(x.t) AS n
      FROM regexp_split_to_table(coalesce(p_texto, ''), '[\s,;:()¿?¡!]+') WITH ORDINALITY AS x(t, ord)
     WHERE public.ab_norm(x.t) <> ''
  ),
  tk AS (SELECT row_number() OVER (ORDER BY ord) AS i, n FROM tok),
  grams AS (
    SELECT n FROM tk
    UNION SELECT a.n || b.n FROM tk a JOIN tk b ON b.i = a.i + 1
    UNION SELECT a.n || b.n || c.n FROM tk a JOIN tk b ON b.i = a.i + 1 JOIN tk c ON c.i = a.i + 2
  ),
  fl AS (  -- nombres y alias de fluorocromo que aparecen en el texto
    SELECT f.id, length(g.n) AS len
      FROM grams g JOIN public.fluorochromes f ON public.ab_norm(f.name) = g.n
    UNION ALL
    SELECT a.fluorochrome_id, length(g.n)
      FROM grams g JOIN public.fluorochrome_aliases a ON a.alias_norm = g.n
  ),
  qf AS (SELECT coalesce(max(len), 0) AS len FROM fl),
  cand AS (
    SELECT p.id,
           nullif(public.ab_norm(p.catalog_number), '') IN (SELECT n FROM grams) AS por_ref,
           (public.ab_norm(p.marker) IN (SELECT n FROM grams)
            OR EXISTS (SELECT 1 FROM public.ab_marker_aliases a
                        WHERE public.ab_norm(a.marker) = public.ab_norm(p.marker)
                          AND a.alias_norm IN (SELECT n FROM grams))) AS por_marcador,
           coalesce((SELECT max(fl.len) FROM fl WHERE fl.id = p.fluorochrome_id), 0) AS fluor
      FROM public.ab_products p
     WHERE public._ab_producto_visible(p.lab_id)
  )
  SELECT c.id FROM cand c WHERE c.por_ref IS TRUE
  UNION
  SELECT c.id FROM cand c, qf
   WHERE NOT EXISTS (SELECT 1 FROM cand x WHERE x.por_ref IS TRUE)
     AND c.por_marcador
     AND c.fluor = qf.len;
$$;

-- Ficha de un producto con su stock. Solo se llama con productos ya resueltos (visibles).
CREATE OR REPLACE FUNCTION public._ab_ficha(p_product_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
           'product_id', p.id,
           'etiqueta',   trim(p.marker || ' ' || coalesce(f.name, '')),
           'marcador',   p.marker,
           'fluorocromo', f.name,
           'clon',       p.clone,
           'casa',       p.vendor_name,
           'referencia', p.catalog_number,
           'dilucion',   p.working_dilution,
           'viales', jsonb_build_object(
             'sin_abrir',    count(v.id) FILTER (WHERE v.status = 'sealed'),
             'abiertos',     count(v.id) FILTER (WHERE v.status = 'open'),
             'por_acabarse', count(v.id) FILTER (WHERE v.status = 'low'),
             'agotados',     count(v.id) FILTER (WHERE v.status = 'empty')),
           'caducados',  count(v.id) FILTER (WHERE v.status <> 'empty' AND v.expires_at < current_date),
           'proxima_caducidad',
             to_char(min(v.expires_at) FILTER (WHERE v.status <> 'empty' AND v.expires_at >= current_date), 'YYYY-MM-DD'),
           'ubicaciones',
             coalesce(jsonb_agg(DISTINCT v.location) FILTER (WHERE v.status <> 'empty' AND nullif(v.location, '') IS NOT NULL), '[]'::jsonb),
           -- hay = queda algún vial sin gastar y sin caducar
           'hay', count(v.id) FILTER (WHERE v.status <> 'empty' AND (v.expires_at IS NULL OR v.expires_at >= current_date)) > 0
         )
    FROM public.ab_products p
    LEFT JOIN public.fluorochromes f ON f.id = p.fluorochrome_id
    LEFT JOIN public.ab_vials v ON v.product_id = p.id
   WHERE p.id = p_product_id
   GROUP BY p.id, f.name;
$$;

CREATE OR REPLACE FUNCTION public._ab_fichas(p_texto text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(x.ficha ORDER BY x.ficha ->> 'etiqueta'), '[]'::jsonb)
    FROM (SELECT public._ab_ficha(r.product_id) AS ficha FROM public._ab_resolver(p_texto) r) x;
$$;

REVOKE ALL ON FUNCTION public._ab_producto_visible(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._ab_puede(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._ab_resolver(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._ab_ficha(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._ab_fichas(text) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------
-- 3) «¿Queda X?»
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ab_hay_stock(p_texto text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v jsonb;
BEGIN
  IF NOT public._ab_puede('antibodies.view') THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sin_permiso');
  END IF;
  v := public._ab_fichas(p_texto);
  IF jsonb_array_length(v) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'no_encontrado', 'texto', p_texto);
  END IF;
  RETURN jsonb_build_object('ok', true, 'encontrados', jsonb_array_length(v), 'productos', v);
END;
$$;

-- ------------------------------------------------------------------
-- 4) «Se ha acabado X» / «está por acabarse» / «lo he abierto»
-- ------------------------------------------------------------------
-- Estados: open | low | empty (también abierto | por_acabarse | agotado).
-- Qué vial se toca cuando hay varios y no se dice cuál (p_vial_id):
--   agotado       -> el que está por acabarse; si no, el abierto; si no, uno sin abrir
--   por acabarse  -> el abierto; si no, uno sin abrir
--   abierto       -> uno sin abrir
-- y entre iguales, el abierto hace más tiempo y el que antes caduca.
-- La respuesta dice qué vial se ha tocado y cuántos más había en su situación,
-- para poder corregirlo con p_vial_id.
CREATE OR REPLACE FUNCTION public.ab_marcar_estado(p_texto text, p_estado text, p_vial_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_estado text;
  v_ids    uuid[];
  v_vial   public.ab_vials;
  v_otros  int := 0;
  v_ficha  jsonb;
BEGIN
  IF NOT public._ab_puede('antibodies.manage') THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sin_permiso');
  END IF;
  v_estado := CASE lower(trim(coalesce(p_estado, '')))
                WHEN 'empty' THEN 'empty' WHEN 'agotado' THEN 'empty'
                WHEN 'low' THEN 'low' WHEN 'por_acabarse' THEN 'low'
                WHEN 'open' THEN 'open' WHEN 'abierto' THEN 'open'
              END;
  IF v_estado IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'estado_no_valido', 'validos', jsonb_build_array('open', 'low', 'empty'));
  END IF;

  IF p_vial_id IS NOT NULL THEN
    SELECT * INTO v_vial FROM public.ab_vials v
     WHERE v.id = p_vial_id AND public._ab_producto_visible(public.ab_product_lab(v.product_id));
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'motivo', 'no_encontrado');
    END IF;
  ELSE
    SELECT array_agg(r.product_id) INTO v_ids FROM public._ab_resolver(p_texto) r;
    IF v_ids IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'motivo', 'no_encontrado', 'texto', p_texto);
    END IF;
    IF array_length(v_ids, 1) > 1 THEN
      RETURN jsonb_build_object('ok', false, 'motivo', 'ambiguo', 'candidatos', public._ab_fichas(p_texto));
    END IF;

    SELECT * INTO v_vial FROM public.ab_vials v
     WHERE v.product_id = v_ids[1]
       AND v.status = ANY (CASE v_estado
                             WHEN 'empty' THEN ARRAY['low', 'open', 'sealed']
                             WHEN 'low'   THEN ARRAY['open', 'sealed']
                             ELSE ARRAY['sealed'] END)
     ORDER BY array_position(ARRAY['low', 'open', 'sealed'], v.status),
              v.opened_at NULLS LAST, v.expires_at NULLS LAST, v.created_at
     LIMIT 1;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'motivo', 'sin_viales', 'producto', public._ab_ficha(v_ids[1]));
    END IF;
    SELECT count(*) INTO v_otros FROM public.ab_vials v
     WHERE v.product_id = v_vial.product_id AND v.id <> v_vial.id AND v.status = v_vial.status;
  END IF;

  -- El permiso de escritura, en el lab de ESTE producto
  IF NOT public.has_lab_permission('antibodies.manage', public.ab_product_lab(v_vial.product_id)) THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sin_permiso');
  END IF;
  UPDATE public.ab_vials SET status = v_estado WHERE id = v_vial.id;
  v_ficha := public._ab_ficha(v_vial.product_id);
  RETURN jsonb_build_object(
    'ok', true,
    'vial', jsonb_build_object(
      'id', v_vial.id, 'lote', v_vial.lot, 'caducidad', to_char(v_vial.expires_at, 'YYYY-MM-DD'),
      'ubicacion', v_vial.location, 'estado_anterior', v_vial.status, 'estado', v_estado),
    -- otros viales que estaban igual que este: si son > 0, quizá era otro
    'otros_en_la_misma_situacion', v_otros,
    'producto', v_ficha,
    -- no queda ninguno utilizable: conviene pedirlo
    'pedir', NOT (v_ficha ->> 'hay')::boolean);
END;
$$;

CREATE OR REPLACE FUNCTION public.ab_marcar_agotado(p_texto text, p_vial_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.ab_marcar_estado(p_texto, 'empty', p_vial_id);
$$;

-- ------------------------------------------------------------------
-- 5) «Ha llegado X»
-- ------------------------------------------------------------------
-- Da de alta viales sin abrir, uno por unidad. NO toca el pedido: si hay un
-- pedido abierto con esa referencia, la respuesta lo avisa, porque al recibirlo
-- después en LabFlow habría que marcar «no crear vial» para no duplicar.
-- Sin lote o sin caducidad se crean igualmente, y se avisa.
CREATE OR REPLACE FUNCTION public.ab_registrar_recibido(
  p_texto     text,
  p_unidades  int  DEFAULT 1,
  p_lote      text DEFAULT NULL,
  p_caducidad date DEFAULT NULL,
  p_ubicacion text DEFAULT NULL,
  p_sede_id   text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ids     uuid[];
  v_prod    public.ab_products;
  v_n       int := coalesce(p_unidades, 1);
  v_avisos  jsonb := '[]'::jsonb;
  v_pedidos jsonb;
BEGIN
  IF NOT (public._ab_puede('antibodies.manage') OR public._ab_puede('reception.receive')) THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sin_permiso');
  END IF;
  IF v_n < 1 OR v_n > 50 THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'unidades_no_validas');
  END IF;
  IF p_sede_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sedes s WHERE s.id = p_sede_id) THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sede_no_valida');
  END IF;

  SELECT array_agg(r.product_id) INTO v_ids FROM public._ab_resolver(p_texto) r;
  IF v_ids IS NULL THEN
    -- No se crea el producto: hacen falta clon, casa y referencia. Se da de alta en LabFlow.
    RETURN jsonb_build_object('ok', false, 'motivo', 'no_encontrado', 'texto', p_texto);
  END IF;
  IF array_length(v_ids, 1) > 1 THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'ambiguo', 'candidatos', public._ab_fichas(p_texto));
  END IF;
  SELECT * INTO v_prod FROM public.ab_products WHERE id = v_ids[1];
  IF NOT (public.has_lab_permission('antibodies.manage', v_prod.lab_id)
          OR public.has_lab_permission('reception.receive', v_prod.lab_id)) THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sin_permiso');
  END IF;
  -- La sede tiene que ser del lab del producto
  IF p_sede_id IS NOT NULL AND public.sede_lab_id(p_sede_id) IS DISTINCT FROM v_prod.lab_id THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sede_no_valida');
  END IF;

  INSERT INTO public.ab_vials (product_id, sede_id, lot, received_at, expires_at, location, status, notes)
  SELECT v_prod.id, p_sede_id, nullif(trim(p_lote), ''), current_date, p_caducidad,
         nullif(trim(p_ubicacion), ''), 'sealed', 'Registrado por el bot'
    FROM generate_series(1, v_n);

  IF nullif(trim(p_lote), '') IS NULL THEN v_avisos := v_avisos || '"sin_lote"'::jsonb; END IF;
  IF p_caducidad IS NULL THEN v_avisos := v_avisos || '"sin_caducidad"'::jsonb;
  ELSIF p_caducidad < current_date THEN v_avisos := v_avisos || '"ya_caducado"'::jsonb; END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'numero', coalesce(r.request_number, left(r.id::text, 8)), 'estado', r.status)), '[]'::jsonb)
    INTO v_pedidos
    FROM public.requests r
   WHERE r.status = 'Ordered'
     AND r.lab_id = v_prod.lab_id
     AND nullif(public.ab_norm(v_prod.catalog_number), '') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.request_items ri
                  WHERE ri.request_id = r.id
                    AND public.ab_norm(ri.catalog_number) = public.ab_norm(v_prod.catalog_number));
  IF jsonb_array_length(v_pedidos) > 0 THEN v_avisos := v_avisos || '"pedido_abierto"'::jsonb; END IF;

  RETURN jsonb_build_object(
    'ok', true, 'creados', v_n, 'avisos', v_avisos,
    'pedidos_abiertos', v_pedidos,
    'producto', public._ab_ficha(v_prod.id));
END;
$$;

REVOKE ALL ON FUNCTION public.ab_hay_stock(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ab_marcar_estado(text, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ab_marcar_agotado(text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ab_registrar_recibido(text, int, text, date, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ab_hay_stock(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ab_marcar_estado(text, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ab_marcar_agotado(text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ab_registrar_recibido(text, int, text, date, text, text) TO authenticated;

-- ------------------------------------------------------------------
-- 6) Lo mismo con el token de un aparato emparejado (patrón de Sofía)
-- ------------------------------------------------------------------
-- Actúan como la persona dueña del aparato: valen sus permisos y sus labs.
CREATE OR REPLACE FUNCTION public.sofia_ab_hay_stock(p_token text, p_texto text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d public.sofia_devices;
BEGIN
  d := public.sofia_device_by_token(p_token);
  PERFORM public.sofia_act_as(d.owner_id);
  RETURN public.ab_hay_stock(p_texto);
END;
$$;

CREATE OR REPLACE FUNCTION public.sofia_ab_marcar_estado(p_token text, p_texto text, p_estado text, p_vial_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d public.sofia_devices;
BEGIN
  d := public.sofia_device_by_token(p_token);
  PERFORM public.sofia_act_as(d.owner_id);
  RETURN public.ab_marcar_estado(p_texto, p_estado, p_vial_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.sofia_ab_registrar_recibido(
  p_token     text,
  p_texto     text,
  p_unidades  int  DEFAULT 1,
  p_lote      text DEFAULT NULL,
  p_caducidad date DEFAULT NULL,
  p_ubicacion text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d public.sofia_devices;
BEGIN
  d := public.sofia_device_by_token(p_token);
  PERFORM public.sofia_act_as(d.owner_id);
  -- en la sede del aparato
  RETURN public.ab_registrar_recibido(p_texto, p_unidades, p_lote, p_caducidad, p_ubicacion, d.sede_id);
END;
$$;

REVOKE ALL ON FUNCTION public.sofia_ab_hay_stock(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sofia_ab_marcar_estado(text, text, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sofia_ab_registrar_recibido(text, text, int, text, date, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sofia_ab_hay_stock(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sofia_ab_marcar_estado(text, text, text, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sofia_ab_registrar_recibido(text, text, int, text, date, text) TO anon, authenticated;

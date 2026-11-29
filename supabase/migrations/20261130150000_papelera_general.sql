-- Papelera general: ningún borrado de public.* es irrecuperable
-- =================================================================
-- Hasta ahora ~37 tablas permitían DELETE real y definitivo (pedidos, maestros,
-- accesos, citometría...). Desde aquí cada borrado, venga de la web, de una
-- función o del service role, deja una copia en `papelera` y se puede restaurar
-- desde Admin → Papelera.
--
-- Diseño
--   · papelera(tabla, fila_id, datos = to_jsonb(OLD), lab_id, borrado_por,
--     borrado_en, lote = txid_current()). Un borrado en cascada comparte
--     transacción, así que padre e hijos caen en el mismo lote.
--   · Disparador BEFORE DELETE FOR EACH ROW (SECURITY DEFINER, search_path
--     fijo) creado en bucle. Está por debajo de RLS: también registra los
--     borrados con service role (borrado_por queda NULL si no hay sesión).
--   · restaurar_de_papelera(lote) es SECURITY DEFINER (con INVOKER no se podría
--     recrear request_events, que ninguna política deja escribir a los usuarios,
--     y un pedido quedaría sin historial). Compensa comprobando a mano, fila a
--     fila, papelera.view + papelera.restore en el lab y el ámbito x-lab-slug;
--     solo recrea lo que el disparador copió. Una sola llamada: si algo choca,
--     falla entera y no queda nada a medias.
--   · RLS de papelera: solo con papelera.view / papelera.restore en el lab de la
--     fila (los administradores del lab los tienen siempre; un gestor de pedidos no). Las filas sin lab
--     (catálogos globales, perfiles, permisos) las ve solo el propietario.
--
-- Tablas NO cubiertas (y por qué):
--   cv_*                     tienen su propia papelera (20261130140000).
--   papelera, permissions    la papelera no se registra a sí misma; `permissions`
--                            es el catálogo que gestionan las migraciones.
--   fcm_tokens               tokens push que cada dispositivo regenera.
--   avisos_pendientes        cola efímera de avisos.
--   sede_alertas             avisos descartados por usuario (ruido).
--   email_logs               registro de correos enviados; limpiarlo es su fin.
--   sofia_devices,
--   sofia_device_secrets,
--   sofia_pairing            un dispositivo sin su secreto no sirve y los
--                            secretos no se copian a la papelera; se vuelve a
--                            emparejar. sofia_firmware sí está cubierta.
-- Tablas nuevas: SELECT public.papelera_activar('mi_tabla');
--
-- Límites del restaurar (también en el PR):
--   · Reinserta las filas tal cual estaban (mismo id). Falla si el id o una
--     clave única ya está ocupada, o si falta un padre (proveedor, proyecto...).
--   · profiles: borrar un usuario de auth.users arrastra su perfil; sin la
--     cuenta de acceso el perfil no sirve. Esos lotes se marcan como no
--     restaurables. El borrado de la cuenta de auth en sí no es recuperable
--     desde SQL (contraseña, identidades): habría que reinvitar a la persona.
--   · Los disparadores de negocio no deben "reinventar" lo restaurado: con
--     labflow.restaurando=on, el número de pedido, el estado y los eventos de
--     historial se conservan tal cual (ver sección 6).
-- No modifica ni borra ninguna fila existente.
-- Vuelta atrás: supabase/rollback/20261130150000_papelera_general_down.sql

-- ------------------------------------------------------------------
-- 1) Permisos nuevos (por defecto solo Admin)
-- ------------------------------------------------------------------
INSERT INTO public.permissions (key, label, description, category, sort_order) VALUES
  ('papelera.view',    'Ver la papelera',       'Consultar lo que se ha borrado en el laboratorio', 'Administracion', 205),
  ('papelera.restore', 'Restaurar de la papelera', 'Recuperar pedidos y datos maestros borrados',   'Administracion', 206)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.role_permissions (role, permission_key, allowed)
SELECT r.role, p.key, (r.role = 'Admin')
  FROM (VALUES ('Requester'), ('Order Manager'), ('Admin')) AS r(role)
  CROSS JOIN public.permissions p
 WHERE p.key IN ('papelera.view', 'papelera.restore')
ON CONFLICT (role, permission_key) DO NOTHING;

-- ------------------------------------------------------------------
-- 2) Tabla papelera
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.papelera (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tabla          text        NOT NULL,
  fila_id        text        NOT NULL,
  datos          jsonb       NOT NULL,
  lab_id         uuid,
  resumen        text,
  borrado_por    uuid,
  borrado_en     timestamptz NOT NULL DEFAULT now(),
  lote           bigint      NOT NULL,
  restaurado_en  timestamptz,
  restaurado_por uuid
);
CREATE INDEX IF NOT EXISTS papelera_lote_idx      ON public.papelera (lote);
CREATE INDEX IF NOT EXISTS papelera_lab_fecha_idx ON public.papelera (lab_id, borrado_en DESC);
CREATE INDEX IF NOT EXISTS papelera_tabla_idx     ON public.papelera (tabla, borrado_en DESC);

ALTER TABLE public.papelera ENABLE ROW LEVEL SECURITY;

-- Quién puede: miembro del lab (en el ámbito x-lab-slug) con el permiso de la
-- matriz o administrador de ese lab. A diferencia de has_lab_permission, un
-- gestor de pedidos NO lo tiene implícito. Filas sin lab: solo el propietario.
CREATE OR REPLACE FUNCTION public.papelera_puede(p_key text, p_lab uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT CASE WHEN p_lab IS NULL THEN public.am_i_owner()
              ELSE public.user_in_lab(p_lab)
                   AND (public.has_permission(p_key) OR public.is_lab_admin(p_lab))
         END;
$$;
REVOKE ALL ON FUNCTION public.papelera_puede(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.papelera_puede(text, uuid) TO authenticated;

DROP POLICY IF EXISTS papelera_select ON public.papelera;
CREATE POLICY papelera_select ON public.papelera FOR SELECT TO authenticated
  USING (public.papelera_puede('papelera.view', lab_id));

DROP POLICY IF EXISTS papelera_update ON public.papelera;
CREATE POLICY papelera_update ON public.papelera FOR UPDATE TO authenticated
  USING (public.papelera_puede('papelera.restore', lab_id))
  WITH CHECK (public.papelera_puede('papelera.restore', lab_id));

REVOKE ALL ON public.papelera FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.papelera TO authenticated;
GRANT UPDATE (restaurado_en, restaurado_por) ON public.papelera TO authenticated;
GRANT ALL ON public.papelera TO service_role;

-- ------------------------------------------------------------------
-- 3) Disparador genérico
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.papelera_registrar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_old   jsonb := to_jsonb(OLD);
  v_lote  bigint := txid_current();
  v_id    text;
  v_lab   uuid;
  v_res   text;
  k       text;
BEGIN
  -- Identificador de la fila (clave primaria; compuesta → unida con '|').
  SELECT string_agg(v_old ->> c, '|' ORDER BY ord) INTO v_id
    FROM unnest(string_to_array(TG_ARGV[0], ',')) WITH ORDINALITY AS u(c, ord);

  -- Laboratorio al que pertenece la fila.
  IF TG_TABLE_NAME = 'labs' THEN
    v_lab := OLD.id;
  ELSIF v_old ? 'lab_id' THEN
    v_lab := NULLIF(v_old ->> 'lab_id', '')::uuid;
  ELSE
    v_lab := CASE TG_TABLE_NAME
      WHEN 'request_items'  THEN public.request_lab((v_old ->> 'request_id')::uuid)
      WHEN 'request_events' THEN public.request_lab((v_old ->> 'request_id')::uuid)
      WHEN 'invoices'       THEN public.request_lab((v_old ->> 'request_id')::uuid)
      WHEN 'packing_slips'  THEN public.request_lab((v_old ->> 'request_id')::uuid)
      WHEN 'received_items' THEN public.slip_lab((v_old ->> 'slip_id')::uuid)
      WHEN 'invoiced_items' THEN public.invoice_lab((v_old ->> 'invoice_id')::uuid)
      WHEN 'panel_rows'     THEN public.panel_lab((v_old ->> 'panel_id')::uuid)
      WHEN 'panel_mixes'    THEN public.panel_lab((v_old ->> 'panel_id')::uuid)
      WHEN 'panel_reagents' THEN public.panel_lab((v_old ->> 'panel_id')::uuid)
      WHEN 'ab_vials'       THEN public.ab_product_lab((v_old ->> 'product_id')::uuid)
    END;
    -- En un borrado en cascada el padre ya no existe: se hereda el lab del
    -- lote (el disparador del padre se ejecutó antes que el de sus hijos).
    IF v_lab IS NULL AND TG_TABLE_NAME IN
       ('request_items','request_events','invoices','packing_slips','received_items',
        'invoiced_items','panel_rows','panel_mixes','panel_reagents','ab_vials') THEN
      SELECT p.lab_id INTO v_lab FROM public.papelera p
       WHERE p.lote = v_lote AND p.lab_id IS NOT NULL ORDER BY p.id LIMIT 1;
    END IF;
  END IF;

  -- Resumen legible: el primer campo "con nombre" que tenga la fila.
  FOREACH k IN ARRAY ARRAY['request_number','invoice_number','slip_number','name','item_name',
                           'product_name','nombre','template_name','label','title','email',
                           'code','catalog_number','permission_key','event_type'] LOOP
    IF COALESCE(v_old ->> k, '') <> '' THEN
      v_res := v_old ->> k;
      EXIT;
    END IF;
  END LOOP;

  INSERT INTO public.papelera (tabla, fila_id, datos, lab_id, resumen, borrado_por, lote)
  VALUES (TG_TABLE_NAME, v_id, v_old, v_lab, left(v_res, 200), auth.uid(), v_lote);

  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.papelera_registrar() FROM PUBLIC, anon, authenticated;

-- Activa la papelera en una tabla (la usa el bucle de abajo y sirve para tablas nuevas).
CREATE OR REPLACE FUNCTION public.papelera_activar(p_tabla text) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
DECLARE v_pk text;
BEGIN
  SELECT string_agg(a.attname, ',' ORDER BY array_position(i.indkey::int2[], a.attnum))
    INTO v_pk
    FROM pg_index i
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
   WHERE i.indrelid = format('public.%I', p_tabla)::regclass AND i.indisprimary;
  IF v_pk IS NULL THEN
    RAISE EXCEPTION 'La tabla % no tiene clave primaria; no se puede activar la papelera.', p_tabla;
  END IF;
  EXECUTE format('DROP TRIGGER IF EXISTS papelera_registrar ON public.%I', p_tabla);
  EXECUTE format('CREATE TRIGGER papelera_registrar BEFORE DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.papelera_registrar(%L)', p_tabla, v_pk);
END;
$$;
REVOKE ALL ON FUNCTION public.papelera_activar(text) FROM PUBLIC, anon, authenticated;

DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
       AND c.relname NOT LIKE 'cv\_%'
       AND c.relname NOT IN ('papelera','permissions','fcm_tokens','avisos_pendientes','sede_alertas',
                             'email_logs','sofia_devices','sofia_device_secrets','sofia_pairing')
     ORDER BY 1
  LOOP
    PERFORM public.papelera_activar(t);
  END LOOP;
END $$;

-- ------------------------------------------------------------------
-- 4) Ayudantes de lectura
-- ------------------------------------------------------------------
-- ¿Existe todavía la cuenta de acceso? (solo devuelve un booleano)
CREATE OR REPLACE FUNCTION public.papelera_cuenta_existe(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM auth.users WHERE id = p_id); $$;
REVOKE ALL ON FUNCTION public.papelera_cuenta_existe(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.papelera_cuenta_existe(uuid) TO authenticated;

-- Lotes de borrado visibles para quien llama (RLS manda), más recientes primero.
CREATE OR REPLACE FUNCTION public.papelera_lotes(
  p_tabla text DEFAULT NULL,
  p_desde timestamptz DEFAULT NULL,
  p_hasta timestamptz DEFAULT NULL,
  p_incluir_restaurados boolean DEFAULT false,
  p_limite integer DEFAULT 200
) RETURNS TABLE (
  lote bigint, borrado_en timestamptz, borrado_por uuid, borrado_por_nombre text,
  lab_id uuid, tabla text, resumen text, filas integer, tablas jsonb,
  restaurado_en timestamptz, restaurable boolean, motivo text
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp
AS $$
  WITH base AS (
    SELECT p.* FROM public.papelera p
     WHERE (p_incluir_restaurados OR p.restaurado_en IS NULL)
       AND (p_desde IS NULL OR p.borrado_en >= p_desde)
       AND (p_hasta IS NULL OR p.borrado_en <  p_hasta)
  ), lotes AS (
    SELECT b.lote,
           min(b.id) AS raiz,
           count(*)::int AS filas,
           bool_and(b.restaurado_en IS NOT NULL) AS todo_restaurado,
           max(b.restaurado_en) AS ultima_restauracion,
           bool_or(b.tabla = 'profiles' AND b.restaurado_en IS NULL
                   AND NOT public.papelera_cuenta_existe((b.datos ->> 'id')::uuid)) AS sin_cuenta
      FROM base b GROUP BY b.lote
  )
  SELECT l.lote, r.borrado_en, r.borrado_por,
         NULLIF(trim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')), ''),
         r.lab_id, r.tabla, r.resumen, l.filas,
         (SELECT jsonb_object_agg(t.tabla, t.n) FROM (
            SELECT x.tabla, count(*) n FROM base x WHERE x.lote = l.lote GROUP BY x.tabla) t),
         CASE WHEN l.todo_restaurado THEN l.ultima_restauracion END,
         NOT l.sin_cuenta,
         CASE WHEN l.sin_cuenta THEN 'La cuenta de acceso de esta persona ya no existe: restaurar solo el perfil no sirve. Hay que volver a invitarla.' END
    FROM lotes l
    JOIN public.papelera r ON r.id = l.raiz
    LEFT JOIN public.profiles pr ON pr.id = r.borrado_por
   WHERE p_tabla IS NULL OR EXISTS (SELECT 1 FROM base x WHERE x.lote = l.lote AND x.tabla = p_tabla)
   ORDER BY r.borrado_en DESC, l.lote DESC
   LIMIT GREATEST(1, LEAST(coalesce(p_limite, 200), 1000));
$$;
REVOKE ALL ON FUNCTION public.papelera_lotes(text, timestamptz, timestamptz, boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.papelera_lotes(text, timestamptz, timestamptz, boolean, integer) TO authenticated;

-- ------------------------------------------------------------------
-- 5) Restaurar un lote (SECURITY DEFINER con comprobación de permiso por fila)
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.restaurar_de_papelera(p_lote bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_pend     bigint[];
  v_sig      bigint[];
  v_id       bigint;
  r          public.papelera%ROWTYPE;
  v_cols     text;
  v_progreso boolean;
  v_total    integer := 0;
  v_ultimo   text;
  v_constr   text;
  v_resumen  jsonb := '{}'::jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Hay que iniciar sesión para restaurar.' USING ERRCODE = '42501';
  END IF;

  -- Definer: hay que filtrar a mano lo que RLS filtraría (papelera.view + ámbito del lab).
  SELECT array_agg(p.id ORDER BY p.id) INTO v_pend
    FROM public.papelera p
   WHERE p.lote = p_lote AND p.restaurado_en IS NULL
     AND public.papelera_puede('papelera.view', p.lab_id);
  IF v_pend IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.papelera p WHERE p.lote = p_lote AND public.papelera_puede('papelera.view', p.lab_id)) THEN
      RAISE EXCEPTION 'Este borrado ya se restauró.';
    END IF;
    RAISE EXCEPTION 'No se encuentra ese borrado en la papelera (o no tienes acceso).' USING ERRCODE = '42501';
  END IF;

  -- Permiso de restaurar en el lab de cada fila.
  FOR r IN SELECT * FROM public.papelera p WHERE p.id = ANY (v_pend) LOOP
    IF NOT public.papelera_puede('papelera.restore', r.lab_id) THEN
      RAISE EXCEPTION 'No tienes permiso para restaurar elementos de la papelera.' USING ERRCODE = '42501';
    END IF;
    IF r.tabla = 'profiles' AND NOT public.papelera_cuenta_existe((r.datos ->> 'id')::uuid) THEN
      RAISE EXCEPTION 'No se puede restaurar el perfil de % porque su cuenta de acceso ya no existe. Hay que volver a invitar a la persona.',
        coalesce(r.resumen, 'este usuario');
    END IF;
  END LOOP;

  -- Los disparadores de negocio respetan lo que se restaura (número, estado, historial).
  PERFORM set_config('labflow.restaurando', 'on', true);

  -- Se reinserta por pasadas: el orden de la papelera ya es padre → hijo, y las
  -- pasadas resuelven las referencias dentro de una misma tabla (p. ej. paneles).
  LOOP
    v_sig := '{}';
    v_progreso := false;
    FOREACH v_id IN ARRAY v_pend LOOP
      SELECT * INTO r FROM public.papelera WHERE id = v_id;
      IF to_regclass(format('public.%I', r.tabla)) IS NULL THEN
        RAISE EXCEPTION 'La tabla % ya no existe; no se puede restaurar % (%).', r.tabla, r.resumen, r.fila_id;
      END IF;

      -- Solo las columnas que existían al borrar y siguen existiendo (sin generadas):
      -- las columnas nuevas toman su valor por defecto.
      SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO v_cols
        FROM pg_attribute a
       WHERE a.attrelid = format('public.%I', r.tabla)::regclass
         AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
         AND r.datos ? a.attname;

      BEGIN
        EXECUTE format(
          'INSERT INTO public.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I, $1)',
          r.tabla, v_cols) USING r.datos;
        v_progreso := true;
        v_total := v_total + 1;
        v_resumen := jsonb_set(v_resumen, ARRAY[r.tabla],
                               to_jsonb(coalesce((v_resumen ->> r.tabla)::int, 0) + 1));
        UPDATE public.papelera SET restaurado_en = now(), restaurado_por = auth.uid() WHERE id = v_id;
      EXCEPTION
        WHEN foreign_key_violation THEN
          GET STACKED DIAGNOSTICS v_constr = CONSTRAINT_NAME;
          v_ultimo := format('Falta un registro del que depende «%s» (%s, restricción %s). Restaura o recrea antes ese elemento.',
                             coalesce(r.resumen, r.fila_id), r.tabla, v_constr);
          v_sig := v_sig || v_id;
        WHEN unique_violation THEN
          GET STACKED DIAGNOSTICS v_constr = CONSTRAINT_NAME;
          RAISE EXCEPTION 'Conflicto al restaurar «%» (%): ya existe un registro con el mismo identificador o los mismos datos (%). Renómbralo o bórralo antes de restaurar.',
            coalesce(r.resumen, r.fila_id), r.tabla, v_constr USING ERRCODE = '23505';
      END;
    END LOOP;

    EXIT WHEN cardinality(v_sig) = 0;
    IF NOT v_progreso THEN
      RAISE EXCEPTION '%', v_ultimo USING ERRCODE = '23503';
    END IF;
    v_pend := v_sig;
  END LOOP;

  PERFORM set_config('labflow.restaurando', 'off', true);
  RETURN jsonb_build_object('lote', p_lote, 'filas', v_total, 'tablas', v_resumen);
END;
$$;
REVOKE ALL ON FUNCTION public.restaurar_de_papelera(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restaurar_de_papelera(bigint) TO authenticated;

-- ------------------------------------------------------------------
-- 6) Disparadores de negocio que no deben reinventar lo restaurado
--    (mismo cuerpo que antes + salida si labflow.restaurando = on)
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_request_number() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
    current_year TEXT;
    next_val INT;
    formatted_seq TEXT;
BEGIN
    IF current_setting('labflow.restaurando', true) = 'on' AND NEW.request_number IS NOT NULL THEN
      RETURN NEW;
    END IF;
    current_year := TO_CHAR(NOW(), 'YYYY');
    next_val := NEXTVAL('request_number_seq');
    formatted_seq := LPAD(next_val::TEXT, 4, '0');
    NEW.request_number := current_year || '-' || formatted_seq;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.requests_estado_inicial() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'public', 'extensions'
AS $function$
BEGIN
  IF current_setting('labflow.restaurando', true) = 'on' THEN
    RETURN NEW;
  END IF;
  NEW.status := 'Pending';
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.log_request_row_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Al restaurar, el historial vuelve con el pedido: no se duplica el evento "created".
    IF current_setting('labflow.restaurando', true) = 'on' THEN
      RETURN NEW;
    END IF;
    INSERT INTO public.request_events (created_at, request_id, actor_id, event_type, payload)
    VALUES (
      COALESCE(NEW.created_at, now()),
      NEW.id,
      public.request_event_actor(NEW.requester_id),
      'created',
      jsonb_build_object(
        'request_number', NEW.request_number,
        'status', NEW.status
      )
    );
    RETURN NEW;
  END IF;

  IF OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.request_events (request_id, actor_id, event_type, payload)
    VALUES (
      NEW.id,
      public.request_event_actor(NEW.requester_id),
      'status_changed',
      jsonb_build_object('from', OLD.status, 'to', NEW.status)
    );
  END IF;

  IF COALESCE(OLD.quote_url, '') IS DISTINCT FROM COALESCE(NEW.quote_url, '')
     AND NEW.quote_url IS NOT NULL AND NEW.quote_url <> '' THEN
    INSERT INTO public.request_events (request_id, actor_id, event_type, payload)
    VALUES (
      NEW.id,
      public.request_event_actor(),
      'quote_attached',
      jsonb_build_object('quote_url', NEW.quote_url)
    );
  END IF;

  IF COALESCE(OLD.po_url, '') IS DISTINCT FROM COALESCE(NEW.po_url, '')
     OR COALESCE(OLD.po_number, '') IS DISTINCT FROM COALESCE(NEW.po_number, '') THEN
    IF (NEW.po_url IS NOT NULL AND NEW.po_url <> '')
       OR (NEW.po_number IS NOT NULL AND NEW.po_number <> '') THEN
      INSERT INTO public.request_events (request_id, actor_id, event_type, payload)
      VALUES (
        NEW.id,
        public.request_event_actor(),
        'po_updated',
        jsonb_build_object(
          'po_number', NEW.po_number,
          'po_url', NEW.po_url
        )
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.log_invoice_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF current_setting('labflow.restaurando', true) = 'on' THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.request_events (created_at, request_id, actor_id, event_type, payload)
  VALUES (
    COALESCE(NEW.invoiced_at, now()),
    NEW.request_id,
    public.request_event_actor(NEW.invoiced_by),
    'invoice',
    jsonb_build_object(
      'invoice_id', NEW.id,
      'invoice_number', NEW.invoice_number
    )
  );
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.log_packing_slip_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF current_setting('labflow.restaurando', true) = 'on' THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.request_events (created_at, request_id, actor_id, event_type, payload)
  VALUES (
    COALESCE(NEW.received_at, now()),
    NEW.request_id,
    public.request_event_actor(NEW.received_by),
    'packing_slip',
    jsonb_build_object(
      'slip_id', NEW.id,
      'slip_number', NEW.slip_number,
      'items', '[]'::jsonb
    )
  );
  RETURN NEW;
END;
$function$;

-- ------------------------------------------------------------------
-- 7) Purga (no se programa sola salvo que pg_cron esté disponible)
--    · lo ya restaurado se conserva 30 días (rastro de quién restauró)
--    · lo no restaurado se conserva 365 días
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.papelera_purgar(
  p_restaurado_dias integer DEFAULT 30,
  p_pendiente_dias  integer DEFAULT 365
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE v_n integer;
BEGIN
  IF p_restaurado_dias < 1 OR p_pendiente_dias < 1 THEN
    RAISE EXCEPTION 'Los plazos de purga deben ser de al menos 1 día.';
  END IF;
  DELETE FROM public.papelera
   WHERE (restaurado_en IS NOT NULL AND restaurado_en < now() - make_interval(days => p_restaurado_dias))
      OR (restaurado_en IS NULL     AND borrado_en    < now() - make_interval(days => p_pendiente_dias));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
-- Solo la plataforma (service role / cron). Nadie desde la web.
REVOKE ALL ON FUNCTION public.papelera_purgar(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.papelera_purgar(integer, integer) TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
    PERFORM cron.unschedule('papelera_purgar')
      WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'papelera_purgar');
    PERFORM cron.schedule('papelera_purgar', '30 3 * * 0', 'SELECT public.papelera_purgar()');
  ELSE
    RAISE NOTICE 'pg_cron no está disponible: papelera_purgar() queda como función manual.';
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'No se pudo programar la purga (%): papelera_purgar() queda como función manual.', SQLERRM;
END $$;

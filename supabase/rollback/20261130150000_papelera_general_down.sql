-- Vuelta atrás de 20261130150000_papelera_general.sql
-- =================================================================
-- Quita la papelera. OJO: BORRA el contenido de public.papelera (lo que haya
-- allí sin restaurar se pierde). Si hay algo que importe, restáuralo antes o
-- exporta la tabla (COPY public.papelera TO ...). No toca datos de negocio.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('papelera_purgar')
      WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'papelera_purgar');
  END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid
     WHERE g.tgname = 'papelera_registrar' AND c.relnamespace = 'public'::regnamespace
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS papelera_registrar ON public.%I', t);
  END LOOP;
END $$;

DROP FUNCTION IF EXISTS public.papelera_purgar(integer, integer);
DROP FUNCTION IF EXISTS public.restaurar_de_papelera(bigint);
DROP FUNCTION IF EXISTS public.papelera_lotes(text, timestamptz, timestamptz, boolean, integer);
DROP FUNCTION IF EXISTS public.papelera_cuenta_existe(uuid);
DROP FUNCTION IF EXISTS public.papelera_activar(text);
DROP FUNCTION IF EXISTS public.papelera_registrar();
DROP TABLE IF EXISTS public.papelera;
DROP FUNCTION IF EXISTS public.papelera_puede(text, uuid);

DELETE FROM public.role_permissions WHERE permission_key IN ('papelera.view', 'papelera.restore');
DELETE FROM public.user_permissions WHERE permission_key IN ('papelera.view', 'papelera.restore');
DELETE FROM public.permissions WHERE key IN ('papelera.view', 'papelera.restore');

-- Disparadores de negocio: vuelven a su cuerpo original (sin la salida labflow.restaurando).
CREATE OR REPLACE FUNCTION public.generate_request_number() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
    current_year TEXT;
    next_val INT;
    formatted_seq TEXT;
BEGIN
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
  NEW.status := 'Pending';
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.log_request_row_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.request_events (created_at, request_id, actor_id, event_type, payload)
    VALUES (COALESCE(NEW.created_at, now()), NEW.id, public.request_event_actor(NEW.requester_id), 'created',
            jsonb_build_object('request_number', NEW.request_number, 'status', NEW.status));
    RETURN NEW;
  END IF;

  IF OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.request_events (request_id, actor_id, event_type, payload)
    VALUES (NEW.id, public.request_event_actor(NEW.requester_id), 'status_changed',
            jsonb_build_object('from', OLD.status, 'to', NEW.status));
  END IF;

  IF COALESCE(OLD.quote_url, '') IS DISTINCT FROM COALESCE(NEW.quote_url, '')
     AND NEW.quote_url IS NOT NULL AND NEW.quote_url <> '' THEN
    INSERT INTO public.request_events (request_id, actor_id, event_type, payload)
    VALUES (NEW.id, public.request_event_actor(), 'quote_attached',
            jsonb_build_object('quote_url', NEW.quote_url));
  END IF;

  IF COALESCE(OLD.po_url, '') IS DISTINCT FROM COALESCE(NEW.po_url, '')
     OR COALESCE(OLD.po_number, '') IS DISTINCT FROM COALESCE(NEW.po_number, '') THEN
    IF (NEW.po_url IS NOT NULL AND NEW.po_url <> '')
       OR (NEW.po_number IS NOT NULL AND NEW.po_number <> '') THEN
      INSERT INTO public.request_events (request_id, actor_id, event_type, payload)
      VALUES (NEW.id, public.request_event_actor(), 'po_updated',
              jsonb_build_object('po_number', NEW.po_number, 'po_url', NEW.po_url));
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.log_invoice_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.request_events (created_at, request_id, actor_id, event_type, payload)
  VALUES (COALESCE(NEW.invoiced_at, now()), NEW.request_id, public.request_event_actor(NEW.invoiced_by), 'invoice',
          jsonb_build_object('invoice_id', NEW.id, 'invoice_number', NEW.invoice_number));
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.log_packing_slip_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.request_events (created_at, request_id, actor_id, event_type, payload)
  VALUES (COALESCE(NEW.received_at, now()), NEW.request_id, public.request_event_actor(NEW.received_by), 'packing_slip',
          jsonb_build_object('slip_id', NEW.id, 'slip_number', NEW.slip_number, 'items', '[]'::jsonb));
  RETURN NEW;
END;
$function$;

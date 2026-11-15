-- Pedidos abiertos para un aparato emparejado (el asistente personal)
-- =================================================================
-- El asistente personal del propietario se empareja como un aparato más
-- (misma página Dispositivos, mismo token) y necesita ver de una vez todas
-- las solicitudes que siguen en marcha, con el tiempo que llevan en su
-- estado, para avisar de las que se han quedado paradas y para saber a
-- qué pedido se refiere un correo de un proveedor.
--
-- sofia_ultimos_pedidos no sirve para esto: da como mucho 10 y mezcla las
-- ya recibidas. Esta función solo lee; no cambia nada.
CREATE OR REPLACE FUNCTION public.sofia_pedidos_abiertos(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d     public.sofia_devices;
  v_res jsonb;
BEGIN
  d := public.sofia_device_by_token(p_token);
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'desde'), '[]'::jsonb) INTO v_res FROM (
    SELECT jsonb_build_object(
             'id',        r.id,
             'numero',    coalesce(r.request_number, left(r.id::text, 8)),
             'estado',    r.status,
             'alta',      to_char(r.created_at, 'YYYY-MM-DD'),
             -- desde cuándo está en este estado: el último cambio de estado apuntado, o el alta
             'desde',     to_char(coalesce(
                            (SELECT max(e.created_at) FROM public.request_events e
                              WHERE e.request_id = r.id AND e.event_type IN ('created', 'status_changed')),
                            r.created_at), 'YYYY-MM-DD'),
             'proveedor', v.name,
             'correos_proveedor', array_remove(ARRAY[v.email, v.email_presupuesto, v.email_pedido], NULL),
             'po',        r.po_number,
             'quien',     trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')),
             'mio',       r.requester_id = d.owner_id,
             'lineas',    left(coalesce((SELECT string_agg(ri.quantity || ' x ' || ri.product_name
                                                  || coalesce(' (' || nullif(ri.catalog_number, '') || ')', ''),
                                                  '; ' ORDER BY ri.product_name)
                                           FROM public.request_items ri WHERE ri.request_id = r.id), ''), 400)
           ) AS x
      FROM public.requests r
      LEFT JOIN public.vendors v ON v.id = r.vendor_id
      LEFT JOIN public.profiles p ON p.id = r.requester_id
     WHERE r.status IN ('Pending', 'Quote Requested', 'PO Requested', 'Ordered')
  ) t;
  RETURN jsonb_build_object('pedidos', v_res);
END;
$$;

REVOKE ALL ON FUNCTION public.sofia_pedidos_abiertos(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sofia_pedidos_abiertos(text) TO anon, authenticated;

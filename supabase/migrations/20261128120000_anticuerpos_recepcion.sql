-- Pedido -> inventario de anticuerpos (fase 3).
-- =================================================================
-- Al recibir un pedido, las líneas que son anticuerpos (receive_items recibe
-- un objeto "antibody" por línea) crean un vial por unidad recibida, con lote y
-- caducidad, en la MISMA transacción que el albarán y el inventario general.
-- El inventario general (inventory) se sigue actualizando como hasta ahora.
--
-- Vuelta atrás de albaranes:
--   * delete_packing_slip y revert_request_reception borran received_items; los
--     viales cuelgan de esa fila (ON DELETE CASCADE) y desaparecen con ella.
--   * corregir la cantidad de una línea recibida ajusta los viales (trigger).
--
-- Vuelta atrás de esta migración: supabase/rollback/20261128120000_anticuerpos_recepcion_down.sql

alter table public.ab_vials
  add column if not exists received_item_id uuid
  references public.received_items(id) on delete cascade;
create index if not exists ab_vials_received_item_idx on public.ab_vials (received_item_id);

create or replace function public.ab_received_item_qty_changed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dif integer := new.quantity_received - old.quantity_received;
  v_tpl public.ab_vials;
begin
  if v_dif = 0 then
    return new;
  end if;

  if v_dif < 0 then
    -- Se quitan primero los viales sin abrir, y entre ellos los más nuevos.
    delete from public.ab_vials
     where id in (
       select id from public.ab_vials
        where received_item_id = new.id
        order by (status = 'sealed') desc, created_at desc, id
        limit (-v_dif)
     );
  else
    select * into v_tpl from public.ab_vials
     where received_item_id = new.id
     order by created_at, id
     limit 1;
    if found then
      insert into public.ab_vials
        (product_id, sede_id, lot, received_at, expires_at, location, status,
         request_id, request_item_id, received_item_id)
      select v_tpl.product_id, v_tpl.sede_id, v_tpl.lot, v_tpl.received_at,
             v_tpl.expires_at, v_tpl.location, 'sealed',
             v_tpl.request_id, v_tpl.request_item_id, new.id
        from generate_series(1, v_dif);
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.ab_received_item_qty_changed() from public, anon, authenticated;

drop trigger if exists trg_ab_received_item_qty on public.received_items;
create trigger trg_ab_received_item_qty
  after update of quantity_received on public.received_items
  for each row execute function public.ab_received_item_qty_changed();

-- receive_items: igual que en 20261108120000 salvo el bloque marcado "Anticuerpo".
-- p_items: [{ request_item_id, quantity_received, storage_location,
--             antibody: { product_id, lot, expires_at (YYYY-MM-DD), location } | null }]
create or replace function public.receive_items(
  p_request_id uuid,
  p_slip_number text,
  p_slip_url text,
  p_sede_id text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_status text;
  v_sede text;
  v_addr uuid;
  v_slip public.packing_slips;
  v_item jsonb;
  v_ri public.request_items;
  v_qty integer;
  v_prev integer;
  v_loc text;
  v_num text;
  v_completa boolean;
  v_rid uuid;
  v_ab jsonb;
  v_prod uuid;
  v_lot text;
  v_exp date;
begin
  if auth.uid() is null then
    raise exception 'Debes iniciar sesión para recibir artículos.';
  end if;
  if not public.has_permission('reception.receive') then
    raise exception 'No tienes permiso para recibir artículos.';
  end if;
  if not public._solicitud_visible(p_request_id) then
    raise exception 'Solicitud no encontrada.';
  end if;

  -- Bloquea la solicitud: dos recepciones a la vez se turnan.
  select status::text, sede_id, shipping_address_id
    into v_status, v_sede, v_addr
    from public.requests
   where id = p_request_id
     for update;

  if v_status not in ('Ordered', 'Received') then
    raise exception 'Solo se puede recibir una solicitud ya pedida (estado actual: %).', v_status;
  end if;

  if v_sede is null and v_addr is not null then
    select sede_id into v_sede from public.shipping_addresses where id = v_addr;
  end if;
  v_sede := coalesce(v_sede, nullif(trim(p_sede_id), ''));

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'No hay artículos que recibir.';
  end if;

  v_num := coalesce(
    nullif(trim(p_slip_number), ''),
    'SLIP-' || (extract(epoch from clock_timestamp()) * 1000)::bigint
  );

  begin
    insert into public.packing_slips (request_id, slip_number, received_by, slip_url)
    values (p_request_id, v_num, auth.uid(), nullif(p_slip_url, ''))
    returning * into v_slip;
  exception when unique_violation then
    raise exception 'Ya hay un albarán con el número "%" en esta solicitud.', v_num;
  end;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item ->> 'quantity_received')::integer;
    v_loc := nullif(trim(coalesce(v_item ->> 'storage_location', '')), '');

    if v_qty is null or v_qty < 0 then
      raise exception 'Cantidad recibida no válida.';
    end if;

    select * into v_ri
      from public.request_items
     where id = (v_item ->> 'request_item_id')::uuid
       and request_id = p_request_id;
    if not found then
      raise exception 'Un artículo no pertenece a esta solicitud.';
    end if;

    select coalesce(sum(quantity_received), 0) into v_prev
      from public.received_items
     where request_item_id = v_ri.id;

    if v_prev + v_qty > v_ri.quantity then
      raise exception 'No se pueden recibir % de "%": se pidieron % y ya hay % recibidas.',
        v_qty, v_ri.product_name, v_ri.quantity, v_prev;
    end if;

    insert into public.received_items (slip_id, request_item_id, quantity_received)
    values (v_slip.id, v_ri.id, v_qty)
    returning id into v_rid;

    if v_qty > 0 then
      perform public.add_or_update_inventory_item(
        v_ri.product_name, v_ri.catalog_number, v_ri.brand, v_qty,
        v_ri.unit_price, v_ri.format, v_sede
      );
      if v_loc is not null then
        update public.inventory
           set location = v_loc
         where product_name = v_ri.product_name
           and catalog_number = v_ri.catalog_number
           and sede_id is not distinct from v_sede;
      end if;
    end if;

    -- Anticuerpo de citometría: un vial por unidad recibida, con lote y caducidad.
    v_ab := v_item -> 'antibody';
    if v_qty > 0 and v_ab is not null and jsonb_typeof(v_ab) = 'object' then
      v_prod := nullif(v_ab ->> 'product_id', '')::uuid;
      if v_prod is not null then
        if not exists (select 1 from public.ab_products where id = v_prod) then
          raise exception 'Anticuerpo no encontrado para "%".', v_ri.product_name;
        end if;
        v_lot := nullif(trim(coalesce(v_ab ->> 'lot', '')), '');
        v_exp := nullif(v_ab ->> 'expires_at', '')::date;
        if v_lot is null or v_exp is null then
          raise exception 'Faltan el lote o la caducidad de "%".', v_ri.product_name;
        end if;
        insert into public.ab_vials
          (product_id, sede_id, lot, received_at, expires_at, location, status,
           request_id, request_item_id, received_item_id)
        select v_prod, v_sede, v_lot, current_date, v_exp,
               coalesce(nullif(trim(coalesce(v_ab ->> 'location', '')), ''), v_loc),
               'sealed', p_request_id, v_ri.id, v_rid
          from generate_series(1, v_qty);
      end if;
    end if;
  end loop;

  if nullif(p_slip_url, '') is not null then
    update public.requests set slip_url = p_slip_url where id = p_request_id;
  end if;

  v_completa := public._solicitud_completa(p_request_id);
  if v_completa and v_status <> 'Received' then
    update public.requests set status = 'Received' where id = p_request_id;
  end if;

  return jsonb_build_object(
    'id', v_slip.id,
    'request_id', p_request_id,
    'slip_number', v_slip.slip_number,
    'completa', v_completa
  );
end;
$$;

-- Precio: no se guarda en el producto; sale del último pedido de LabFlow con el
-- mismo número de catálogo (se ignoran denegados y cancelados).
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
revoke execute on function public.ab_last_prices() from public, anon;
grant execute on function public.ab_last_prices() to authenticated;

revoke execute on function public.receive_items(uuid, text, text, text, jsonb) from public, anon;
grant execute on function public.receive_items(uuid, text, text, text, jsonb) to authenticated;

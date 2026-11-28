-- Deshace 20261128120000_anticuerpos_recepcion.sql.
-- receive_items vuelve a la versión de 20261108120000_integridad_recepcion.sql:
-- vuelve a ejecutar el bloque "create or replace function public.receive_items" de ese archivo.
drop trigger if exists trg_ab_received_item_qty on public.received_items;
drop function if exists public.ab_received_item_qty_changed();
alter table public.ab_vials drop column if exists received_item_id;

-- Step 10. Courier handover: our own numbers are not accepted as a courier AWB, and a handover can be undone.
-- Run it after 09_hardening.sql. Running it twice does no harm.

-- Who gave the parcel away last, and how the order was before, so that it can be put back.
alter table public.orders add column if not exists handed jsonb;

create or replace function public.hand_over(p_courier text, p_rows jsonb, p_same_ok boolean default false) returns integer language plpgsql security definer set search_path = public as $$
declare r record; o orders; twin text; n integer := 0;
begin
  if not crm_is('orders','admin') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if nullif(trim(p_courier), '') is null then raise exception 'Choose the courier.'; end if;
  for r in select x->>'order_id' as id, nullif(upper(trim(x->>'awb')), '') as awb from jsonb_array_elements(p_rows) x loop
    if r.awb is null then raise exception 'Order % has no courier AWB number.', r.id; end if;
    select * into o from orders where order_id = r.id for update;
    if o.order_id is null then raise exception 'Order % was not found.', r.id; end if;
    if o.shipment_status in ('cancelled','returned','delivered') and coalesce(o.awb_no, '') <> '' or o.shipment_status = 'cancelled' then raise exception 'Order % is already %. Nothing was saved.', r.id, o.shipment_status; end if;
    if coalesce(o.awb_no, '') <> '' and o.awb_no <> r.awb then raise exception 'Someone has already given order % the courier AWB %. Nothing was saved.', r.id, o.awb_no; end if;
    select order_id into twin from orders where forwarding_number = r.awb or order_id = r.awb limit 1;
    if twin is not null then raise exception '% is our own number, on the label of order %. Scan the courier''s AWB instead. Nothing was saved.', r.awb, twin; end if;
    if not p_same_ok then
      select order_id into twin from orders where awb_no = r.awb and order_id <> r.id and created_at > now() - interval '200 days' limit 1;
      if twin is not null then raise exception 'Courier AWB % is already on order %. Nothing was saved.', r.awb, twin using errcode = 'CRM02'; end if;
    end if;
    update orders set awb_no = r.awb, courier_partner = trim(p_courier), shipment_status = case when shipment_status = 'booked' then 'picked_up' else shipment_status end,
      handed = jsonb_build_object('by', crm_email(), 'at', now(), 'awb', o.awb_no, 'courier', o.courier_partner, 'status', o.shipment_status) where order_id = r.id;
    if o.shipment_status = 'booked' then insert into order_events (order_id, event, location, note, created_by) values (r.id, 'picked_up', o.origin, 'Given to ' || trim(p_courier), crm_email()); end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.hand_over(text,jsonb,boolean) from public, anon;
grant execute on function public.hand_over(text,jsonb,boolean) to authenticated;

-- Puts back a handover that went wrong: [{"order_id": "...", "awb": "..."}]. All parcels, or none.
create or replace function public.undo_hand_over(p_rows jsonb) returns integer language plpgsql security definer set search_path = public as $$
declare r record; o orders; n integer := 0;
begin
  if not crm_is('orders','admin') then raise exception 'Not allowed' using errcode = '42501'; end if;
  for r in select x->>'order_id' as id, upper(trim(x->>'awb')) as awb from jsonb_array_elements(p_rows) x loop
    select * into o from orders where order_id = r.id for update;
    if o.order_id is null then raise exception 'Order % was not found.', r.id; end if;
    if o.handed is null or o.handed->>'by' <> crm_email() or (o.handed->>'at')::timestamptz < now() - interval '15 minutes' then raise exception 'Only your own handover can be undone, within 15 minutes. Correct order % by hand.', r.id; end if;
    if o.awb_no is distinct from r.awb or o.shipment_status <> (case when o.handed->>'status' = 'booked' then 'picked_up' else o.handed->>'status' end) then raise exception 'Order % has changed since. Nothing was undone.', r.id; end if;
    if o.handed->>'status' = 'booked' then
      update order_events set taken_back = true where id = (select id from order_events where order_id = r.id and event = 'picked_up' and not taken_back order by created_at desc limit 1);
    end if;
    update orders set awb_no = o.handed->>'awb', courier_partner = o.handed->>'courier', shipment_status = o.handed->>'status', handed = null where order_id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.undo_hand_over(jsonb) from public, anon;
grant execute on function public.undo_hand_over(jsonb) to authenticated;

insert into public.crm_settings (key, value) values ('schema', '{"version":10}') on conflict (key) do update set value = excluded.value where (crm_settings.value->>'version')::numeric < 10;
notify pgrst, 'reload schema';
select 'Step 10 done.' as result;

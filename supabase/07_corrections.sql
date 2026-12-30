-- ============================================================
-- EPS CRM, step 7: putting mistakes right, courier handover, and leads that change hands
-- Run AFTER 01 to 06. Safe to run more than once.
-- (If you ever run an earlier script again, run every later one again after it.)
-- It ADDS columns, one table, functions, rules and triggers. It deletes nothing.
-- ============================================================
do $$ begin
  if to_regclass('public.payment_notes') is null then raise exception 'Run 06_daily_work.sql first.'; end if;
end $$;

-- ---------- Shipments ----------
alter table public.orders add column if not exists courier_partner text;                       -- who carried it
alter table public.order_events add column if not exists taken_back boolean not null default false; -- recorded by mistake
create index if not exists orders_courier_awb on public.orders (awb_no) where awb_no is not null;

-- A parcel that is delivered or returned stays so, unless the mistake is put right with the function below.
create or replace function public.crm_orders_final() returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated','anon') and new.shipment_status is distinct from old.shipment_status and old.shipment_status in ('delivered','returned') then
    raise exception 'This order is already %. Use Correct status if that is wrong.', old.shipment_status;
  end if;
  return new;
end $$;
drop trigger if exists crm_orders_final on public.orders;
create trigger crm_orders_final before update on public.orders for each row execute function public.crm_orders_final();

create or replace function public.crm_ship_rank(s text) returns integer language sql immutable as $$
  select coalesce(array_position(array['booked','picked_up','in_transit','out_for_delivery','delivered','returned'], s), 0)
$$;
-- Whoever recorded the last step can take it back for 15 minutes. After that an admin can correct it, with a reason.
create or replace function public.take_back_shipment(p_orders text[], p_to text default null, p_reason text default null) returns integer language plpgsql security definer set search_path = public as $$
declare o orders; e order_events; target text; k text; n integer := 0;
begin
  if not crm_is('orders','admin') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_to is not null and not crm_is('admin') then raise exception 'Ask an admin to correct the status.'; end if;
  if p_to is not null and p_to not in ('booked','picked_up','in_transit','out_for_delivery','delivered','returned') then raise exception 'That is not a shipment status.'; end if;
  if p_to is not null and nullif(trim(p_reason), '') is null then raise exception 'Give a reason for the correction.'; end if;
  foreach k in array p_orders loop
    select * into o from orders where order_id = k for update;
    if o.order_id is null then raise exception 'Order % was not found.', k; end if;
    if o.shipment_status = 'cancelled' then raise exception 'Order % was cancelled, so its shipment cannot be changed.', k; end if;
    if p_to is null then
      select * into e from order_events where order_id = k and not taken_back order by created_at desc, crm_ship_rank(event) desc limit 1;
      if e.id is null or e.event <> o.shipment_status or e.event = 'booked' then raise exception 'Order % has changed since. Open it again.', k; end if;
      if lower(e.created_by) <> crm_email() or e.created_at < now() - interval '15 minutes' then raise exception 'Only the last step you recorded can be undone, within 15 minutes. Ask an admin to correct it.'; end if;
      update order_events set taken_back = true where id = e.id;
      select event into target from order_events where order_id = k and not taken_back order by created_at desc, crm_ship_rank(event) desc limit 1;
      target := coalesce(target, 'booked');
    else
      if p_to = o.shipment_status then raise exception 'Order % is already %.', k, replace(p_to, '_', ' '); end if;
      target := p_to;
      update order_events set taken_back = true where order_id = k and not taken_back and (crm_ship_rank(event) >= crm_ship_rank(p_to) and event <> 'booked');
      insert into order_events (order_id, event, note, created_by) values (k, p_to, 'Corrected: ' || trim(p_reason), crm_email());
    end if;
    update orders set shipment_status = target,
      status = case when target = 'delivered' and payment_tracked then 'completed' when status = 'completed' and payment_tracked then case when amount_paid >= coalesce(amount, 0) and amount_paid > 0 then 'paid' else 'pending' end else status end
      where order_id = k;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.take_back_shipment(text[],text,text) from public, anon;
grant execute on function public.take_back_shipment(text[],text,text) to authenticated;

-- One courier collects many parcels: [{"order_id": "...", "awb": "..."}]. All are saved, or none.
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
    if not p_same_ok then
      select order_id into twin from orders where awb_no = r.awb and order_id <> r.id and created_at > now() - interval '200 days' limit 1;
      if twin is not null then raise exception 'Courier AWB % is already on order %. Nothing was saved.', r.awb, twin using errcode = 'CRM02'; end if;
    end if;
    update orders set awb_no = r.awb, courier_partner = trim(p_courier), shipment_status = case when shipment_status = 'booked' then 'picked_up' else shipment_status end where order_id = r.id;
    if o.shipment_status = 'booked' then insert into order_events (order_id, event, location, note, created_by) values (r.id, 'picked_up', o.origin, 'Given to ' || trim(p_courier), crm_email()); end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.hand_over(text,jsonb,boolean) from public, anon;
grant execute on function public.hand_over(text,jsonb,boolean) to authenticated;

-- The same next step for several parcels. All are saved, or none.
create or replace function public.move_shipments(p_orders text[], p_event text, p_note text default null) returns integer language plpgsql security definer set search_path = public as $$
declare k text; o orders; n integer := 0;
begin
  if not crm_is('orders','admin') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_event not in ('picked_up','in_transit','out_for_delivery','delivered','returned') then raise exception 'That is not a shipment status.'; end if;
  foreach k in array p_orders loop
    select * into o from orders where order_id = k for update;
    if o.order_id is null then raise exception 'Order % was not found.', k; end if;
    if o.shipment_status in ('delivered','returned','cancelled') then raise exception 'Order % is already %. Nothing was saved.', k, o.shipment_status; end if;
    if o.shipment_status = p_event then continue; end if;
    update orders set shipment_status = p_event, status = case when p_event = 'delivered' and payment_tracked then 'completed' else status end where order_id = k;
    insert into order_events (order_id, event, location, note, created_by) values (k, p_event, case when p_event in ('out_for_delivery','delivered') then o.destination when p_event = 'picked_up' then o.origin end, nullif(trim(p_note), ''), crm_email());
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.move_shipments(text[],text,text) from public, anon;
grant execute on function public.move_shipments(text[],text,text) to authenticated;

-- Tracking leaves out steps that were recorded by mistake, and gives the number to call.
create or replace function public.track_shipment(ref text, phone_last4 text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('order_id', o.order_id, 'forwarding_number', o.forwarding_number, 'origin', o.origin, 'destination', o.destination,
    'status', o.shipment_status, 'expected_delivery', o.expected_delivery, 'boxes', o.boxes, 'booked_at', o.created_at, 'help_phone', (select value->>'phone' from crm_settings where key = 'company'),
    'events', coalesce((select jsonb_agg(jsonb_build_object('event', e.event, 'location', e.location, 'at', e.created_at) order by e.created_at desc) from order_events e where e.order_id = o.order_id and not e.taken_back), '[]'::jsonb))
  from orders o
  where length(phone_last4) = 4 and upper(trim(ref)) in (upper(o.order_id), upper(o.forwarding_number), o.xpresion_awb)
    and phone_last4 in (right(regexp_replace(coalesce(o.phone,''),'\D','','g'),4), right(regexp_replace(coalesce(o.receiver_phone,''),'\D','','g'),4))
  order by o.created_at desc limit 1
$$;
grant execute on function public.track_shipment(text,text) to anon, authenticated;

-- ---------- Giving back part of a payment ----------
-- The order's amount goes down by the same sum, so nothing looks unpaid afterwards. Admins see every one.
create or replace function public.give_back(p_order text, p_amount numeric, p_reason text, p_mode text, p_reference text, p_on date, p_request uuid) returns text language plpgsql security definer set search_path = public as $$
declare o orders; held numeric; no text;
begin
  if not crm_is('collections','admin') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into o from orders where order_id = p_order for update;
  if o.order_id is null then raise exception 'Order % was not found.', p_order; end if;
  select refund_no into no from refunds where request_id = p_request; if no is not null then return no; end if;   -- a repeat
  if o.shipment_status = 'cancelled' then raise exception 'This order was cancelled. Use Record refund.'; end if;
  if o.client_type is null then raise exception 'Order % is also tax invoice %, so its amount cannot be changed. Ask accounts how to correct it.', p_order, p_order; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter how much is given back.'; end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Give the reason.'; end if;
  held := coalesce(o.amount_paid, 0) - coalesce(o.amount_refunded, 0);
  if held > coalesce(o.amount, 0) + 0.005 then raise exception 'A refund of % is already due on this order. Pay that first.', to_char(held - o.amount, 'FM99,99,99,990.00'); end if;
  if held < coalesce(o.amount, 0) - 0.005 then raise exception '% is still unpaid on this order. Lower its amount instead.', to_char(o.amount - held, 'FM99,99,99,990.00'); end if;
  if p_amount > held + 0.005 then raise exception 'Only % has been received.', to_char(held, 'FM99,99,99,990.00'); end if;
  update orders set amount = amount - p_amount, amount_note = to_char(p_amount, 'FM99,99,99,990.00') || ' given back: ' || trim(p_reason) where order_id = p_order;
  insert into refunds (order_id, amount, mode, reference, reason, refunded_on, request_id) values (p_order, p_amount, p_mode, p_reference, trim(p_reason), p_on, p_request) returning refund_no into no;
  return no;
end $$;
revoke all on function public.give_back(text,numeric,text,text,text,date,uuid) from public, anon;
grant execute on function public.give_back(text,numeric,text,text,text,date,uuid) to authenticated;

-- ---------- Receipts ----------
-- The counter can take back its own typing mistake on the same day. The reason is required by step 6.
drop policy if exists crm_own_void on public.collections;
create policy crm_own_void on public.collections for update to authenticated
  using ((select public.crm_is('orders')) and mode <> 'Razorpay' and lower(created_by) = (select public.crm_email()) and (created_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date)
  with check ((select public.crm_is('orders')) and status = 'void');
create or replace function public.crm_receipts_check() returns trigger language plpgsql as $$
begin
  if current_user not in ('authenticated','anon') then return new; end if;
  if new.mode is null or new.mode not in ('Cash','UPI','Cheque','Bank Transfer','Card') then raise exception 'Choose how it was paid.'; end if;
  if new.received_on < (now() at time zone 'Asia/Kolkata')::date - 366 and coalesce(new.remarks, '') not like '%(old booking %' then raise exception 'This date is over a year ago. Check the year.'; end if;
  return new;
end $$;
drop trigger if exists crm_receipts_check on public.collections;
create trigger crm_receipts_check before insert on public.collections for each row execute function public.crm_receipts_check();
drop policy if exists crm_undo on public.payment_notes;
create policy crm_undo on public.payment_notes for delete to authenticated using (kind = 'reminded' and lower(created_by) = (select public.crm_email()) and created_at > now() - interval '10 minutes');
grant delete on public.payment_notes to authenticated;

-- ---------- Leads that change hands ----------
alter table public.follow_ups add column if not exists follow_up_time time;
-- What was promised to a client goes with the lead.
create or replace function public.crm_contacts_owner() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.assigned_to is distinct from old.assigned_to and new.assigned_to is not null then
    update follow_ups set user_id = new.assigned_to where contact_id = new.id and status = 'pending' and user_id is distinct from new.assigned_to;
    update reminders r set created_by = p.email from user_profiles p where p.id::text = new.assigned_to::text and r.contact_id = new.id and r.status = 'pending';
  end if;
  return null;
end $$;
drop trigger if exists crm_contacts_owner on public.contacts;
create trigger crm_contacts_owner after update on public.contacts for each row execute function public.crm_contacts_owner();
-- When someone leaves: share all their leads out over the people given, or set them free.
create or replace function public.hand_over_leads(p_from uuid, p_to uuid[]) returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not crm_is('admin') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if exists (select 1 from unnest(p_to) t where not exists (select 1 from user_profiles p where p.id = t and p.role = 'telecaller')) then raise exception 'Leads can only go to telecallers.'; end if;
  if coalesce(array_length(p_to, 1), 0) = 0 then
    update contacts set assigned_to = null, claimed_by = null, assigned_at = null, status = 'new' where assigned_to::text = p_from::text;
  else
    with q as (select id, (row_number() over (order by (stage in ('won','lost')), created_at) - 1) % array_length(p_to, 1) + 1 as i from contacts where assigned_to::text = p_from::text)
    update contacts c set assigned_to = p_to[q.i], claimed_by = p_to[q.i], assigned_at = now(), status = 'assigned' from q where c.id = q.id;
  end if;
  get diagnostics n = row_count; return n;
end $$;
revoke all on function public.hand_over_leads(uuid,uuid[]) from public, anon;
grant execute on function public.hand_over_leads(uuid,uuid[]) to authenticated;

-- ---------- Figures that incentives are paid on ----------
create or replace function public.crm_calls_check() returns trigger language plpgsql as $$
begin if current_user in ('authenticated','anon') then new.created_at := now(); end if; return new; end $$;
drop trigger if exists crm_calls_check on public.calls;
create trigger crm_calls_check before insert on public.calls for each row execute function public.crm_calls_check();
create or replace function public.crm_meetings_check() returns trigger language plpgsql as $$
begin
  if current_user not in ('authenticated','anon') then return new; end if;
  new.created_at := case when tg_op = 'INSERT' then now() else old.created_at end;
  if new.status in ('attended','completed','not_met') and new.date > (now() at time zone 'Asia/Kolkata')::date then raise exception 'This meeting has not happened yet.'; end if;
  return new;
end $$;
drop trigger if exists crm_meetings_check on public.meetings;
create trigger crm_meetings_check before insert or update on public.meetings for each row execute function public.crm_meetings_check();

-- ---------- Client registration: the field executive can correct it until it is approved ----------
drop policy if exists crm_own_edit on public.client_registrations;
create policy crm_own_edit on public.client_registrations for update to authenticated
  using ((select public.crm_is('field_exec')) and lower(field_exec_email) = (select public.crm_email()) and status = 'submitted')
  with check ((select public.crm_is('field_exec')) and lower(field_exec_email) = (select public.crm_email()) and status = 'submitted');

-- ---------- What the last billing check found, for the dashboards ----------
create table if not exists public.bill_summary (month text primary key, id bigint generated always as identity, check (month ~ '^\d{4}-\d{2}$'), found jsonb not null, updated_by text, updated_at timestamptz not null default now());
grant select, insert, update on public.bill_summary to authenticated; grant all on public.bill_summary to service_role;
alter table public.bill_summary enable row level security;
drop policy if exists crm_all on public.bill_summary;
create policy crm_all on public.bill_summary for all to authenticated using ((select public.crm_is('admin','accounts'))) with check ((select public.crm_is('admin','accounts')));

insert into public.crm_settings (key, value) values ('schema', '{"version":7}') on conflict (key) do update set value = excluded.value where (crm_settings.value->>'version')::numeric < 7;
notify pgrst, 'reload schema';
select 'Step 7 done.' as result;

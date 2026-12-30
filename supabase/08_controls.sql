-- ============================================================
-- EPS CRM, step 8: honest figures for incentives, salary instalments, no doubles in the registers
-- Run AFTER 01 to 07. Safe to run more than once.
-- (If you ever run an earlier script again, run every later one again after it.)
-- It ADDS one column, functions, rules and triggers. It deletes nothing.
-- ============================================================
do $$ begin
  if to_regclass('public.bill_summary') is null then raise exception 'Run 07_corrections.sql first.'; end if;
end $$;

-- ---------- Meetings: incentives are paid on them ----------
-- A meeting can be added up to 2 days late (Saturday's visit on Monday). Only an admin can go further back.
create or replace function public.crm_meetings_check() returns trigger language plpgsql as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if current_user not in ('authenticated','anon') then return new; end if;
  new.created_at := case when tg_op = 'INSERT' then now() else old.created_at end;
  if tg_op = 'UPDATE' then new.created_by := old.created_by; end if;
  if new.status in ('attended','completed','not_met') and new.date > today then raise exception 'This meeting has not happened yet.'; end if;
  if not public.crm_is('admin') then
    if tg_op = 'INSERT' and new.date < today - 2 then raise exception 'A meeting can be added up to 2 days late. Ask an admin to add an older one.'; end if;
    if tg_op = 'UPDATE' and new.date is distinct from old.date and new.date < today then raise exception 'A meeting can only be moved to today or later.'; end if;
    if tg_op = 'UPDATE' and new.assigned_to is distinct from old.assigned_to and (lower(old.created_by) <> public.crm_email() or old.status <> 'scheduled') then raise exception 'Only the person who booked it, or an admin, can give a meeting to someone else.'; end if;
  end if;
  return new;
end $$;
drop trigger if exists crm_meetings_check on public.meetings;
create trigger crm_meetings_check before insert or update on public.meetings for each row execute function public.crm_meetings_check();

-- ---------- Shipments do not go backwards ----------
create or replace function public.crm_orders_final() returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated','anon') and new.shipment_status is distinct from old.shipment_status then
    if old.shipment_status in ('delivered','returned') then raise exception 'This order is already %. Use Correct status if that is wrong.', old.shipment_status; end if;
    if new.shipment_status in ('booked','picked_up','in_transit','out_for_delivery') and crm_ship_rank(new.shipment_status) < crm_ship_rank(old.shipment_status) then raise exception 'This order is already %. An admin can correct it with Correct status.', replace(old.shipment_status, '_', ' '); end if;
  end if;
  return new;
end $$;
-- Parcels that are already further along are left as they are, and not counted.
create or replace function public.move_shipments(p_orders text[], p_event text, p_note text default null) returns integer language plpgsql security definer set search_path = public as $$
declare k text; o orders; n integer := 0;
begin
  if not crm_is('orders','admin') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_event not in ('picked_up','in_transit','out_for_delivery','delivered','returned') then raise exception 'That is not a shipment status.'; end if;
  foreach k in array p_orders loop
    select * into o from orders where order_id = k for update;
    if o.order_id is null then raise exception 'Order % was not found.', k; end if;
    if o.shipment_status in ('delivered','returned','cancelled') then raise exception 'Order % is already %. Nothing was saved.', k, o.shipment_status; end if;
    if crm_ship_rank(p_event) <= crm_ship_rank(o.shipment_status) then continue; end if;
    update orders set shipment_status = p_event, status = case when p_event = 'delivered' and payment_tracked then 'completed' else status end where order_id = k;
    insert into order_events (order_id, event, location, note, created_by) values (k, p_event, case when p_event in ('out_for_delivery','delivered') then o.destination when p_event = 'picked_up' then o.origin end, nullif(trim(p_note), ''), crm_email());
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.move_shipments(text[],text,text) from public, anon;
grant execute on function public.move_shipments(text[],text,text) to authenticated;

-- ---------- Refunds cannot be written into a day that was counted long ago ----------
create or replace function public.crm_refunds_date() returns trigger language plpgsql as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if coalesce(auth.role(), '') = 'service_role' or auth.uid() is null then return new; end if;
  if new.refunded_on > today then raise exception 'This date is in the future.'; end if;
  if new.refunded_on < today - 7 and not public.crm_is('admin') then raise exception 'A refund can be dated up to 7 days back. Ask an admin to record an older one.'; end if;
  if new.refunded_on < today - 366 then raise exception 'This date is over a year ago. Check the year.'; end if;
  return new;
end $$;
drop trigger if exists crm_refunds_date on public.refunds;
create trigger crm_refunds_date before insert on public.refunds for each row execute function public.crm_refunds_date();

-- ---------- No doubles in the registers ----------
-- Only new and changed records are checked, so doubles that are already there do not stop anything.
create or replace function public.crm_no_double() returns trigger language plpgsql security definer set search_path = public as $$
declare twin text;
begin
  if tg_table_name = 'vehicles' then
    new.registration_number := upper(trim(new.registration_number));
    if tg_op = 'UPDATE' and new.registration_number = old.registration_number then return new; end if;
    select registration_number into twin from vehicles where id <> new.id and regexp_replace(upper(registration_number), '[^A-Z0-9]', '', 'g') = regexp_replace(new.registration_number, '[^A-Z0-9]', '', 'g') limit 1;
    if twin is not null then raise exception 'Vehicle % is already in the list.', twin; end if;
  else
    if coalesce(trim(new.email), '') = '' or (tg_op = 'UPDATE' and lower(trim(new.email)) = lower(trim(old.email))) then return new; end if;
    select name into twin from employees where id <> new.id and lower(trim(email)) = lower(trim(new.email)) limit 1;
    if twin is not null then raise exception '% already has this email. Each person needs their own login email, because calls and meetings are counted by it.', twin; end if;
  end if;
  return new;
end $$;
drop trigger if exists crm_no_double on public.vehicles;
create trigger crm_no_double before insert or update on public.vehicles for each row execute function public.crm_no_double();
drop trigger if exists crm_no_double on public.employees;
create trigger crm_no_double before insert or update on public.employees for each row execute function public.crm_no_double();

-- ---------- Salary paid in parts: each payment is kept, as [{"amount": 10000, "day": "2026-12-05", "through": "Cash"}] ----------
alter table public.payroll_entries add column if not exists payments jsonb;

-- ---------- A promise noted by mistake can be taken off in the first 10 minutes ----------
drop policy if exists crm_undo on public.payment_notes;
create policy crm_undo on public.payment_notes for delete to authenticated using (lower(created_by) = (select public.crm_email()) and created_at > now() - interval '10 minutes');

-- ---------- Who can read leads and calls ----------
-- A field executive sees the leads they visit or brought in, not everyone's phone numbers.
create or replace function public.crm_my_visits() returns setof text language sql stable security definer set search_path = public as $$
  select m.contact_id::text from meetings m where m.contact_id is not null and crm_email() in (lower(m.assigned_to), lower(m.created_by))
$$;
revoke all on function public.crm_my_visits() from public, anon; grant execute on function public.crm_my_visits() to authenticated;
drop policy if exists crm_read on public.contacts;
create policy crm_read on public.contacts for select to authenticated using ((select public.crm_is('telecaller','admin')) or ((select public.crm_is('field_exec')) and (created_by::text = auth.uid()::text or id::text in (select public.crm_my_visits()))));
-- Is this phone number a lead already? Gives only the name, for the message on the business card form.
create or replace function public.lead_by_phone(p_phone text) returns text language sql stable security definer set search_path = public as $$
  select name from contacts where crm_is('telecaller','field_exec','admin') and length(right(regexp_replace(coalesce(p_phone,''), '\D', '', 'g'), 10)) = 10 and right(regexp_replace(coalesce(phone,''), '\D', '', 'g'), 10) = right(regexp_replace(p_phone, '\D', '', 'g'), 10) limit 1
$$;
revoke all on function public.lead_by_phone(text) from public, anon; grant execute on function public.lead_by_phone(text) to authenticated;
-- A telecaller sees their own calls, and the history of leads that are theirs or free.
create or replace function public.crm_open_leads() returns setof text language sql stable security definer set search_path = public as $$
  select c.id::text from contacts c where c.assigned_to is null or c.assigned_to::text = auth.uid()::text
$$;
revoke all on function public.crm_open_leads() from public, anon; grant execute on function public.crm_open_leads() to authenticated;
drop policy if exists crm_read on public.calls;
create policy crm_read on public.calls for select to authenticated using ((select public.crm_is('admin')) or ((select public.crm_is('telecaller')) and (user_id::text = auth.uid()::text or contact_id::text in (select public.crm_open_leads()))));

-- ---------- Salaries are kept in two places: Employees (admin) and Payroll staff (accounts) ----------
-- Says only for whom they differ, never how much, because neither side sees the other's figures.
create or replace function public.crm_salary_gap() returns setof text language sql stable security definer set search_path = public as $$
  select p.name from payroll_employees p join employees e on lower(trim(e.name)) = lower(trim(p.name))
  where crm_is('accounts','admin') and p.active and coalesce(e.status,'active') = 'active' and coalesce(e.salary,0) > 0 and e.salary <> p.gross_salary
$$;
revoke all on function public.crm_salary_gap() from public, anon; grant execute on function public.crm_salary_gap() to authenticated;

insert into public.crm_settings (key, value) values ('schema', '{"version":8}') on conflict (key) do update set value = excluded.value where (crm_settings.value->>'version')::numeric < 8;
notify pgrst, 'reload schema';
select 'Step 8 done.' as result;

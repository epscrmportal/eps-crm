-- ============================================================
-- EPS CRM, step 3: walk-in orders, the Xpresion link and Xpresion invoices
-- Run AFTER 01_upgrade.sql and 02_security.sql. Safe to run more than once.
-- (If you ever run an earlier script again, run every later one again after it.)
-- It only ADDS columns, functions, rules and one trigger. Orders already in the
-- CRM are left as they are and are never sent to Xpresion.
-- ============================================================
do $$ begin
  if to_regprocedure('public.crm_is(text[])') is null or to_regclass('public.order_events') is null then raise exception 'Run 01_upgrade.sql first.'; end if;
end $$;

alter table public.orders add column if not exists client_type text;              -- 'walk_in' for orders made from now on
alter table public.orders add column if not exists receiver_state text;
alter table public.orders add column if not exists receiver_country text;
alter table public.orders add column if not exists xpresion_awb text;             -- the AWB number Xpresion gave
alter table public.orders add column if not exists xpresion_status text not null default 'not_sent';
alter table public.orders add column if not exists xpresion_error text;
alter table public.orders add column if not exists xpresion_sent_at timestamptz;
-- The invoice Xpresion made for this order. The PDF is kept in the private file store.
alter table public.orders add column if not exists xpresion_invoice_no text;
alter table public.orders add column if not exists xpresion_invoice_date date;
alter table public.orders add column if not exists xpresion_invoice_amount numeric;
alter table public.orders add column if not exists xpresion_invoice_path text;
alter table public.orders add column if not exists xpresion_invoice_by text;     -- 'xpresion', or the email of whoever added it by hand
alter table public.orders add column if not exists xpresion_invoice_note text;   -- why there is no invoice yet, if something is wrong
-- Invoices found to cover more than one customer. They are never shown on any order.
create table if not exists public.crm_shared_invoices (invoice_no text primary key, found_at timestamptz not null default now());
alter table public.crm_shared_invoices add column if not exists fy text not null default '';
alter table public.crm_shared_invoices drop constraint if exists crm_shared_invoices_pkey;
alter table public.crm_shared_invoices add primary key (invoice_no, fy);
alter table public.crm_shared_invoices enable row level security;
grant all on public.crm_shared_invoices to service_role;
create index if not exists orders_xpresion_invoice on public.orders (xpresion_invoice_no) where xpresion_invoice_no is not null;
alter table public.orders drop constraint if exists orders_xpresion_status_check;
alter table public.orders add constraint orders_xpresion_status_check check (xpresion_status in ('not_sent','sending','sent','failed','check'));
alter table public.orders add column if not exists corporate_note text;          -- why an admin allowed a walk-in order for a corporate match
-- One Xpresion AWB can only belong to one order.
create unique index if not exists orders_xpresion_awb_once on public.orders (xpresion_awb) where xpresion_awb is not null;

-- ---------- Is this a corporate client? ----------
-- Looks in client registrations and in contracts that have not ended. Gives back the firm's name, or nothing.
-- The corporate list an admin uploads from Xpresion. Registrations and contracts in the CRM are used as well.
create table if not exists public.corporate_clients (id bigint generated always as identity primary key, name text not null, phone text, gstin text, added_by text, created_at timestamptz not null default now());
grant select, insert, delete on public.corporate_clients to authenticated; grant all on public.corporate_clients to service_role;
alter table public.corporate_clients enable row level security;
drop policy if exists crm_admin on public.corporate_clients;
create policy crm_admin on public.corporate_clients for all to authenticated using ((select public.crm_is('admin'))) with check ((select public.crm_is('admin')));
create or replace function public.crm_firm_key(t text) returns text language sql immutable as $$
  select regexp_replace(regexp_replace(lower(coalesce(t,'')), '^\s*(m\s*/\s*s|messrs)\M\.?|\m(pvt|private|ltd|limited|llp)\M', '', 'g'), '[^a-z0-9]', '', 'g')
$$;
create or replace function public.crm_phone_key(t text) returns text language sql immutable as $$
  select case when length(regexp_replace(coalesce(t,''), '\D', '', 'g')) >= 10 then right(regexp_replace(t, '\D', '', 'g'), 10) end
$$;
create or replace function public.crm_corporate_match(p_phone text, p_gstin text, p_name text) returns text language sql stable security definer set search_path = public as $$
  with q as (select crm_phone_key(p_phone) as phone, nullif(upper(trim(p_gstin)), '') as gstin, nullif(crm_firm_key(p_name), '') as firm)
  select x.firm_name from (
    select r.firm_name from client_registrations r, q
      where coalesce(r.status,'') <> 'rejected'
        and (q.phone in (crm_phone_key(r.director_phone), crm_phone_key(r.accounts_phone)) or q.gstin = upper(trim(r.gst_no)) or q.firm in (crm_firm_key(r.firm_name), crm_firm_key(r.billing_name)))
    union all
    select coalesce(nullif(c.company_name,''), c.client_name) from client_contracts c, q
      where coalesce(c.contract_end_date, current_date) >= (now() at time zone 'Asia/Kolkata')::date
        and (q.phone = crm_phone_key(c.client_phone) or q.firm in (crm_firm_key(c.client_name), crm_firm_key(c.company_name)))
    union all
    select k.name from corporate_clients k, q where q.phone = crm_phone_key(k.phone) or q.gstin = upper(trim(k.gstin)) or q.firm = crm_firm_key(k.name)
  ) x limit 1
$$;
revoke all on function public.crm_corporate_match(text,text,text) from public, anon, authenticated;
-- What the order form calls. Only the orders desk and admins can ask.
create or replace function public.corporate_client(phone text, gstin text, name text) returns text language plpgsql stable security definer set search_path = public as $$
begin
  if not public.crm_is('orders','admin') then raise exception 'Not allowed' using errcode = '42501'; end if;
  return public.crm_corporate_match(phone, gstin, name);
end $$;
revoke all on function public.corporate_client(text,text,text) from public, anon;
grant execute on function public.corporate_client(text,text,text) to authenticated;

-- A name that is nearly a corporate client's, such as "Lotus Garment" or "Lotus Garments (Andheri)". Staff are asked; it does not block.
create or replace function public.crm_firm_loose(t text) returns text language sql immutable as $$
  select coalesce(string_agg(regexp_replace(w, 's$', ''), '' order by i), '') from regexp_split_to_table(regexp_replace(regexp_replace(lower(coalesce(t,'')), '^\s*(m\s*/\s*s|messrs)\M\.?', ''), '\([^)]*\)', ' ', 'g'), '[^a-z0-9]+') with ordinality x(w, i)
  where w <> '' and w not in ('and','the','co','company','corp','corporation','inc','pvt','private','ltd','limited','llp','india')
$$;
create or replace function public.corporate_like(name text) returns text language plpgsql stable security definer set search_path = public as $$
declare me text := crm_firm_loose(name); hit text;
begin
  if not public.crm_is('orders','admin') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if length(me) < 6 then return null; end if;
  select f into hit from (
    select r.firm_name from client_registrations r where coalesce(r.status,'') <> 'rejected' union all select r.billing_name from client_registrations r where coalesce(r.status,'') <> 'rejected'
    union all select c.company_name from client_contracts c where coalesce(c.contract_end_date, current_date) >= current_date union all select k.name from corporate_clients k) x(f)
  where length(crm_firm_loose(f)) >= 6 and (me like crm_firm_loose(f) || '%' or crm_firm_loose(f) like me || '%') limit 1;
  return hit;
end $$;
revoke all on function public.corporate_like(text) from public, anon;
grant execute on function public.corporate_like(text) to authenticated;

-- ---------- Invoice numbers ----------
-- Xpresion gives every number, in one unbroken series. The CRM never makes, changes or reuses one.
-- A number is unique within a financial year (April to March), so the same number can return next year.
create or replace function public.crm_fy(d date) returns text language sql immutable as $$
  select (extract(year from d - interval '3 months'))::int::text
$$;
create or replace function public.crm_invoice_fy(o public.orders) returns text language sql stable as $$
  select public.crm_fy(coalesce(o.xpresion_invoice_date, (coalesce(o.created_at, now()) at time zone 'Asia/Kolkata')::date))
$$;

-- ---------- The rule itself, kept by the database ----------
create or replace function public.crm_walk_in_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare firm text; other text; staff boolean := coalesce(auth.role(),'') in ('authenticated','anon');
begin
  new.xpresion_awb := nullif(upper(trim(new.xpresion_awb)), '');
  new.xpresion_invoice_no := nullif(upper(trim(new.xpresion_invoice_no)), '');
  -- An invoice that also covers another customer must never be shown to this one.
  if new.xpresion_invoice_no is not null and (tg_op = 'INSERT' or (new.xpresion_invoice_no, new.xpresion_invoice_date) is distinct from (old.xpresion_invoice_no, old.xpresion_invoice_date)) then
    perform pg_advisory_xact_lock(hashtext('xpresion-invoice-' || new.xpresion_invoice_no));   -- one at a time per invoice
    if exists (select 1 from crm_shared_invoices s where s.invoice_no = new.xpresion_invoice_no and s.fy = crm_invoice_fy(new)) then raise exception 'Invoice % covers more than one customer, so it cannot be shown here. Do not delete it in Xpresion. Ask accounts how to correct it.', new.xpresion_invoice_no; end if;
    select o.order_id into other from orders o where o.xpresion_invoice_no = new.xpresion_invoice_no and o.id <> new.id and crm_invoice_fy(o) = crm_invoice_fy(new) and crm_phone_key(o.phone) is distinct from crm_phone_key(new.phone) limit 1;
    if other is not null then raise exception 'Invoice % is already on order %, for a different customer. Check the number.', new.xpresion_invoice_no, other; end if;
  end if;
  if new.xpresion_invoice_path is not null then new.xpresion_invoice_note := null; end if;
  if not staff then return new; end if;                          -- the server and database admins
  if not crm_is('admin') then new.corporate_note := case when tg_op = 'UPDATE' then old.corporate_note end; end if;
  if tg_op = 'INSERT' then
    new.client_type := 'walk_in'; new.xpresion_status := 'not_sent'; new.xpresion_error := null; new.xpresion_sent_at := null; new.xpresion_awb := null;
    new.xpresion_invoice_no := null; new.xpresion_invoice_date := null; new.xpresion_invoice_amount := null; new.xpresion_invoice_path := null; new.xpresion_invoice_note := null; new.xpresion_invoice_by := null;
  else
    new.xpresion_invoice_by := old.xpresion_invoice_by; if new.xpresion_invoice_path is null then new.xpresion_invoice_note := old.xpresion_invoice_note; end if;
    new.client_type := old.client_type; new.xpresion_status := old.xpresion_status; new.xpresion_error := old.xpresion_error; new.xpresion_sent_at := old.xpresion_sent_at;
    if new.xpresion_awb is distinct from old.xpresion_awb then     -- typed in by hand
      if new.xpresion_awb is null then raise exception 'Enter the Xpresion AWB number.'; end if;
      if new.xpresion_awb !~ '^[A-Z0-9-]{5,25}$' or new.xpresion_awb !~ '[0-9]{3}' then raise exception 'Check the AWB number. It has 5 to 25 letters, digits or -, with no spaces.'; end if;
      if old.xpresion_awb is not null and old.xpresion_invoice_no is not null then raise exception 'This order already has invoice %, so its AWB number cannot be changed.', old.xpresion_invoice_no; end if;
      if old.xpresion_awb is not null and not crm_is('admin') then raise exception 'Ask an admin to correct the AWB number.'; end if;
      new.xpresion_status := 'sent'; new.xpresion_error := null; new.xpresion_sent_at := now();
    end if;
    if (new.xpresion_invoice_no, new.xpresion_invoice_date, new.xpresion_invoice_amount, new.xpresion_invoice_path) is distinct from (old.xpresion_invoice_no, old.xpresion_invoice_date, old.xpresion_invoice_amount, old.xpresion_invoice_path) then  -- added by hand
      if old.xpresion_invoice_no is not null and (old.xpresion_invoice_by = 'xpresion' or not crm_is('admin')) then raise exception 'Invoice % is already on this order and cannot be changed.%', old.xpresion_invoice_no, case when old.xpresion_invoice_by = 'xpresion' then ' It came from Xpresion.' else ' If it was typed wrongly, ask an admin to correct it.' end; end if;
      if new.xpresion_awb is null then raise exception 'Add the Xpresion AWB number first.'; end if;
      if new.xpresion_invoice_no is null or new.xpresion_invoice_date is null or coalesce(new.xpresion_invoice_path,'') not like 'xpresion-invoices/' || new.order_id || '/%' then raise exception 'Give the invoice number, its date and its PDF together.'; end if;
      if new.xpresion_invoice_no !~ '^[A-Z0-9/-]{1,16}$' then raise exception 'Check the invoice number. It can have up to 16 letters, digits, - and /.'; end if;
      new.xpresion_invoice_by := crm_email();
    end if;
  end if;
  if new.client_type = 'walk_in' and (tg_op = 'INSERT' or (new.phone, new.customer_gstin, new.customer_name) is distinct from (old.phone, old.customer_gstin, old.customer_name)) then
    firm := public.crm_corporate_match(new.phone, new.customer_gstin, new.customer_name);
    if firm is not null and not (crm_is('admin') and nullif(trim(new.corporate_note), '') is not null) then raise exception '% is a corporate client. Book this shipment in Xpresion, not here.', firm; end if;
  end if;
  return new;
end $$;
drop trigger if exists crm_walk_in_guard on public.orders;
create trigger crm_walk_in_guard before insert or update on public.orders for each row execute function public.crm_walk_in_guard();

-- An order that has an invoice stays on record. Cancel it instead.
create or replace function public.crm_keep_invoiced() returns trigger language plpgsql as $$
begin
  if old.xpresion_invoice_no is not null and coalesce(auth.role(),'') in ('authenticated','anon') then raise exception 'This order has invoice %, so it cannot be deleted. Cancel the order instead.', old.xpresion_invoice_no; end if;
  return old;
end $$;
drop trigger if exists crm_keep_invoiced on public.orders;
create trigger crm_keep_invoiced before delete on public.orders for each row execute function public.crm_keep_invoiced();

-- ---------- Keep an invoice that came from Xpresion (used by the server only) ----------
-- Gives back 'saved', or 'shared' when the invoice covers more than one customer.
create or replace function public.save_xpresion_invoice(p_order text, p_awb text, p_no text, p_date date, p_amount numeric, p_path text) returns text language plpgsql security definer set search_path = public as $$
declare me orders; no text := upper(trim(p_no)); y text; note text;
begin
  perform pg_advisory_xact_lock(hashtext('xpresion-invoice-' || no));
  select * into me from orders where order_id = p_order and xpresion_awb = p_awb;
  if me.id is null then return 'gone'; end if;
  y := crm_fy(coalesce(p_date, (coalesce(me.created_at, now()) at time zone 'Asia/Kolkata')::date));
  note := 'Xpresion invoice ' || no || ' covers more than one customer, so it is not shown. Do not delete it in Xpresion, because its number must stay in the series. Ask accounts how to correct it.';
  if exists (select 1 from crm_shared_invoices s where s.invoice_no = no and s.fy = y)
     or exists (select 1 from orders o where o.xpresion_invoice_no = no and o.id <> me.id and o.xpresion_invoice_by = 'xpresion' and crm_invoice_fy(o) = y and crm_phone_key(o.phone) is distinct from crm_phone_key(me.phone)) then
    insert into crm_shared_invoices (invoice_no, fy) values (no, y) on conflict do nothing;
    update orders o set xpresion_invoice_no = null, xpresion_invoice_date = null, xpresion_invoice_amount = null, xpresion_invoice_path = null, xpresion_invoice_by = null, xpresion_invoice_note = note
      where o.id = me.id or (o.xpresion_invoice_no = no and crm_invoice_fy(o) = y);
    return 'shared';
  end if;
  -- Someone typed this number on another customer's order by mistake: Xpresion's answer wins.
  update orders o set xpresion_invoice_no = null, xpresion_invoice_date = null, xpresion_invoice_amount = null, xpresion_invoice_path = null, xpresion_invoice_by = null, xpresion_invoice_note = 'Invoice ' || no || ' was added here by hand, but Xpresion says it belongs to another customer. Add the right one.'
    where o.xpresion_invoice_no = no and o.id <> me.id and crm_invoice_fy(o) = y and crm_phone_key(o.phone) is distinct from crm_phone_key(me.phone);
  update orders set xpresion_invoice_no = no, xpresion_invoice_date = p_date, xpresion_invoice_amount = p_amount, xpresion_invoice_path = p_path, xpresion_invoice_by = 'xpresion' where id = me.id;
  return 'saved';
end $$;
revoke all on function public.save_xpresion_invoice(text,text,text,date,numeric,text) from public, anon, authenticated;
grant execute on function public.save_xpresion_invoice(text,text,text,date,numeric,text) to service_role;

-- ---------- Which orders still need their invoice (used by the server only) ----------
-- Remembers when each order was last looked up, so Xpresion is not asked over and over.
create table if not exists public.crm_invoice_checks (order_id text primary key, checked_at timestamptz not null);
alter table public.crm_invoice_checks enable row level security;
grant all on public.crm_invoice_checks to service_role;
create or replace function public.xpresion_invoices_due(one text default null, lim integer default 20) returns table (order_id text, xpresion_awb text) language sql security definer set search_path = public as $$
  with due as (
    select o.order_id, o.xpresion_awb from orders o left join crm_invoice_checks c on c.order_id = o.order_id
    where o.client_type = 'walk_in' and o.xpresion_awb is not null and o.xpresion_invoice_path is null
      and (o.shipment_status <> 'cancelled' or o.updated_at > now() - interval '30 days')   -- a cancelled order may still have an invoice
      and case when one is not null then o.order_id = one else coalesce(c.checked_at, '-infinity') < now() - interval '10 minutes' and o.created_at > now() - interval '120 days' end
    order by c.checked_at nulls first, o.created_at limit lim),
  mark as (insert into crm_invoice_checks as k select d.order_id, now() from due d on conflict on constraint crm_invoice_checks_pkey do update set checked_at = excluded.checked_at returning 1)
  select d.order_id, d.xpresion_awb from due d
$$;
revoke all on function public.xpresion_invoices_due(text,integer) from public, anon, authenticated;
grant execute on function public.xpresion_invoices_due(text,integer) to service_role;

-- ---------- Who can open the invoice PDFs ----------
do $$ begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists crm_xpresion_invoice_read on storage.objects';
    execute 'create policy crm_xpresion_invoice_read on storage.objects for select to authenticated using (bucket_id = ''crm-documents'' and name like ''xpresion-invoices/%'' and public.crm_is(''orders'',''collections'',''accounts'',''admin''))';
    execute 'drop policy if exists crm_xpresion_invoice_add on storage.objects';
    execute 'create policy crm_xpresion_invoice_add on storage.objects for insert to authenticated with check (bucket_id = ''crm-documents'' and name like ''xpresion-invoices/%'' and public.crm_is(''orders'',''admin''))';
  end if;
end $$;

-- ---------- Tracking also accepts the Xpresion AWB printed on the label ----------
create or replace function public.track_shipment(ref text, phone_last4 text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('order_id', o.order_id, 'forwarding_number', o.forwarding_number, 'origin', o.origin, 'destination', o.destination,
    'status', o.shipment_status, 'expected_delivery', o.expected_delivery, 'boxes', o.boxes, 'booked_at', o.created_at,
    'events', coalesce((select jsonb_agg(jsonb_build_object('event', e.event, 'location', e.location, 'at', e.created_at) order by e.created_at desc) from order_events e where e.order_id = o.order_id), '[]'::jsonb))
  from orders o
  where length(phone_last4) = 4 and upper(trim(ref)) in (upper(o.order_id), upper(o.forwarding_number), o.xpresion_awb)
    and phone_last4 in (right(regexp_replace(coalesce(o.phone,''),'\D','','g'),4), right(regexp_replace(coalesce(o.receiver_phone,''),'\D','','g'),4))
  order by o.created_at desc limit 1
$$;
grant execute on function public.track_shipment(text,text) to anon, authenticated;

insert into public.crm_settings (key, value) values ('schema', '{"version":3}') on conflict (key) do update set value = excluded.value where (crm_settings.value->>'version')::numeric < 3;
notify pgrst, 'reload schema';
select 'Step 3 done. New CRM orders are now for walk-in clients only.' as result;

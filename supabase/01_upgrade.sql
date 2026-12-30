-- ============================================================
-- EPS CRM v2, step 1 of 2: database upgrade
-- Run in Supabase > SQL Editor. Safe to run more than once.
-- It only ADDS tables, columns, functions and triggers. It does not
-- delete or rename anything, and it does not change who can see what
-- (that is step 2).
-- ============================================================
create extension if not exists pgcrypto;

-- ---------- Tables the CRM already uses ----------
-- These lines do nothing if the table is already there.
create table if not exists public.user_profiles (id uuid primary key, email text, full_name text, role text, created_at timestamptz default now());
create table if not exists public.contacts (id uuid primary key default gen_random_uuid(), user_id uuid, name text not null, phone text, email text, company text, city text, lead_status text, notes text, status text default 'new', assigned_to uuid, claimed_by uuid, assigned_at timestamptz, created_by uuid, created_at timestamptz default now());
create table if not exists public.calls (id uuid primary key default gen_random_uuid(), contact_id uuid, user_id uuid, call_status text, duration_minutes numeric, interested text, discussion_notes text, email_sent text, created_at timestamptz default now());
create table if not exists public.follow_ups (id uuid primary key default gen_random_uuid(), contact_id uuid, user_id uuid, follow_up_date date, follow_up_type text, follow_up_notes text, status text default 'pending', created_at timestamptz default now());
create table if not exists public.reminders (id uuid primary key default gen_random_uuid(), contact_id uuid, contact_name text, reminder_date timestamptz, reminder_text text, status text default 'pending', created_by text, created_at timestamptz default now());
create table if not exists public.email_templates (id uuid primary key default gen_random_uuid(), user_id uuid, template_name text, subject text, body text, created_at timestamptz default now());
create table if not exists public.meetings (id uuid primary key default gen_random_uuid(), contact_id uuid, contact_name text, assigned_to text, date date, time time, agenda text, status text default 'scheduled', feedback text, attended_at timestamptz, created_by text, created_at timestamptz default now());
create table if not exists public.activities (id uuid primary key default gen_random_uuid(), field_exec_email text, activity_type text, event_name text, activity_date date, notes text, created_at timestamptz default now());
create table if not exists public.business_cards (id uuid primary key default gen_random_uuid(), field_exec_email text, contact_name text, company text, designation text, email text, phone text, how_met text, lead_potential text, notes text, created_at timestamptz default now());
create table if not exists public.client_registrations (id uuid primary key default gen_random_uuid(), field_exec_email text, firm_name text, registered_address text, pickup_address text, org_status text, org_other text, business_type text, business_other text, year_established text, director_name text, director_phone text, accounts_name text, accounts_phone text, accounts_email text, pan_no text, gst_no text, msme_no text, billing_name text, billing_address text, billing_email text, submitted_date timestamptz default now());
create table if not exists public.orders (id uuid primary key default gen_random_uuid(), order_id text, forwarding_number text, employee_name text, employee_id text, customer_name text, email text, phone text, alternative_phone text, sender_address text, sender_pincode text, receiver_name text, receiver_phone text, receiver_address text, receiver_pincode text, origin text, destination text, service_type text, shipping_method text, boxes integer, weight numeric, length numeric, width numeric, height numeric, item_description text, amount numeric, payment_method text, payment_id text, status text default 'pending', notes text, created_on text, created_at timestamptz default now());
create table if not exists public.employees (id uuid primary key default gen_random_uuid(), name text, email text, phone text, role text, department text, joining_date date, employment_type text, salary numeric, status text default 'active', created_at timestamptz default now());
create table if not exists public.employee_incentives (id uuid primary key default gen_random_uuid(), employee_id uuid, month text, salary numeric, incentive_earned numeric, status text default 'pending', created_at timestamptz default now());
create table if not exists public.vendor_registrations (id uuid primary key default gen_random_uuid(), vendor_name text, organization_status text, year_established integer, nature_of_business text, address_1 text, address_2 text, contact_person text, contact_designation text, phone text, email text, tin_no text, pan_no text, aadhar_no text, gst_reg_no text, beneficiary_name text, bank_name text, bank_address text, account_no text, ifsc_code text, micr_code text, branch_code text, form_completed_by text, form_designation text, form_date date, vendor_registered boolean default false, registration_code text, approved_by text, approved_at timestamptz, created_at timestamptz default now());
create table if not exists public.client_contracts (id uuid primary key default gen_random_uuid(), client_name text, company_name text, contact_person text, client_email text, client_phone text, contract_type text, contract_value numeric, contract_start_date date, contract_end_date date, contract_terms text, renewal_reminder_days integer default 30, created_by text, created_at timestamptz default now());
create table if not exists public.vehicles (id uuid primary key default gen_random_uuid(), registration_number text, vehicle_type text, manufacturer text, vehicle_model text, engine_number text, chassis_number text, owner_name text, purchase_date date, puc_expiry_date date, insurance_policy_no text, insurance_expiry_date date, rc_number text, tax_invoice_date date, tax_expiry_date date, permit_number text, permit_expiry_date date, last_service_date date, last_service_type text, last_service_km integer, next_service_date date, service_interval_days integer, service_interval_km integer, notes text, created_by text, vehicle_status text default 'active', created_at timestamptz default now());
create table if not exists public.audit_trail (id uuid primary key default gen_random_uuid(), user_email text, user_role text, action text, module text, details jsonb, "timestamp" timestamptz default now(), ip_address text);
create table if not exists public.payroll_employees (sr_no integer primary key, name text, branch text, gross_salary numeric default 0, leave_pending numeric default 0, advance numeric default 0, loan numeric default 0, active boolean default true);
create table if not exists public.payroll_entries (id uuid primary key default gen_random_uuid(), sr_no integer, month text, attendance jsonb, ot_days numeric, adding_leaves numeric, advance numeric, loan numeric, ptax numeric, income_tax numeric, salary_paid numeric, salary_date date, through text, remarks text, unique (sr_no, month));

-- ---------- New columns ----------
do $$
begin
  -- First run only: note which orders existed before payments were tracked.
  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='orders' and column_name='payment_tracked') then
    alter table public.orders add column payment_tracked boolean not null default false;
    alter table public.orders alter column payment_tracked set default true;
    alter table public.orders add column amount_paid numeric not null default 0;
    alter table public.orders add column shipment_status text not null default 'booked';
    update public.orders set amount_paid = coalesce(amount,0) where status = 'paid';
    update public.orders set shipment_status = 'delivered' where status = 'completed';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='contacts' and column_name='stage') then
    alter table public.contacts add column stage text not null default 'new';
    update public.contacts c set stage = 'contacted' where exists (select 1 from public.calls k where k.contact_id::text = c.id::text);
  end if;
end $$;

alter table public.contacts add column if not exists source text;
alter table public.contacts add column if not exists expected_value numeric;
alter table public.contacts add column if not exists lost_reason text;
alter table public.contacts add column if not exists updated_at timestamptz default now();
alter table public.meetings add column if not exists location text;
alter table public.follow_ups add column if not exists follow_up_type text;
alter table public.orders add column if not exists customer_state text;
alter table public.orders add column if not exists customer_gstin text;
alter table public.orders add column if not exists awb_no text;
alter table public.orders add column if not exists expected_delivery date;
alter table public.orders add column if not exists razorpay_order_id text;
alter table public.orders add column if not exists cancel_reason text;
alter table public.orders add column if not exists created_by text;
alter table public.orders add column if not exists updated_at timestamptz default now();
alter table public.client_registrations add column if not exists status text default 'submitted';
alter table public.employee_incentives add column if not exists achievement numeric;
alter table public.payroll_entries add column if not exists leave_opening numeric;

-- ---------- New tables ----------
create table if not exists public.collections (
  id uuid primary key default gen_random_uuid(),
  receipt_no text unique not null,
  order_id text,
  customer_name text, phone text,
  amount numeric not null check (amount > 0),
  mode text not null,
  reference text,
  received_on date not null default ((now() at time zone 'Asia/Kolkata')::date),
  status text not null default 'received' check (status in ('received','cheque_pending','bounced','void')),
  remarks text, created_by text, created_at timestamptz not null default now());
create unique index if not exists collections_razorpay_once on public.collections (reference) where mode = 'Razorpay';
create index if not exists collections_order on public.collections (order_id);

create table if not exists public.order_events (
  id uuid primary key default gen_random_uuid(), order_id text not null, event text not null,
  location text, note text, created_by text, created_at timestamptz not null default now());
create index if not exists order_events_order on public.order_events (order_id, created_at);

create table if not exists public.crm_settings (key text primary key, value jsonb not null, updated_by text, updated_at timestamptz default now());
create table if not exists public.crm_counters (key text primary key, n integer not null);
create table if not exists public.crm_documents (
  id uuid primary key default gen_random_uuid(), entity text not null, entity_id text not null, kind text,
  file_name text not null, path text not null, size integer, uploaded_by text, created_at timestamptz not null default now());

create index if not exists calls_created on public.calls (created_at);
create index if not exists calls_user on public.calls (user_id, created_at);
create index if not exists calls_contact on public.calls (contact_id);
create index if not exists contacts_assigned on public.contacts (assigned_to);
create index if not exists follow_ups_user on public.follow_ups (user_id, status);
create index if not exists orders_created on public.orders (created_at);
create index if not exists orders_order_id on public.orders (order_id);

grant select, insert, update, delete on public.collections, public.order_events, public.crm_settings, public.crm_documents to authenticated, service_role;
grant all on public.crm_counters to service_role;
-- New tables start locked; step 2 opens them to the right roles.
alter table public.collections enable row level security;
alter table public.order_events enable row level security;
alter table public.crm_settings enable row level security;
alter table public.crm_documents enable row level security;
alter table public.crm_counters enable row level security;

-- ---------- Who is asking? ----------
create or replace function public.crm_role() returns text language sql stable security definer set search_path = public as $$
  select case when lower(coalesce(auth.jwt()->>'email','')) = 'accounts@epsworldwide.in' then 'accounts'
    else (select p.role from public.user_profiles p where p.id::text = auth.uid()::text limit 1) end
$$;
create or replace function public.crm_email() returns text language sql stable as $$ select lower(coalesce(auth.jwt()->>'email','')) $$;
create or replace function public.crm_is(variadic roles text[]) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.crm_role() = any(roles), false)
$$;

-- ---------- Numbers that never repeat (orders and receipts) ----------
create or replace function public.next_number(prefix text) returns text language plpgsql security definer set search_path = public as $$
declare k text; start_at integer := 0; v integer;
begin
  if prefix = 'ORD' then
    if not public.crm_is('orders','admin') then raise exception 'Not allowed' using errcode = '42501'; end if;
  elsif prefix = 'COL' then
    if not (public.crm_is('collections','orders','admin') or coalesce(auth.role(),'') = 'service_role') then raise exception 'Not allowed' using errcode = '42501'; end if;
  else raise exception 'Unknown number type'; end if;
  k := prefix || '-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYYMMDD');
  if not exists (select 1 from crm_counters where key = k) then
    if prefix = 'ORD' then
      select coalesce(max(substring(order_id from '[0-9]+$')::integer),0) into start_at from orders where order_id ~ ('^' || k || '-[0-9]{1,8}$');
    else
      select coalesce(max(substring(receipt_no from '[0-9]+$')::integer),0) into start_at from collections where receipt_no ~ ('^' || k || '-[0-9]{1,8}$');
    end if;
  end if;
  insert into crm_counters as c (key, n) values (k, start_at + 1) on conflict (key) do update set n = c.n + 1 returning n into v;
  return k || '-' || lpad(v::text, 4, '0');
end $$;
revoke all on function public.next_number(text) from public, anon;
grant execute on function public.next_number(text) to authenticated, service_role;

-- ---------- Paid amount always equals the receipts ----------
create or replace function public.crm_orders_guard() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    if current_user in ('authenticated','anon') then new.amount_paid := 0; new.payment_tracked := true; new.status := 'pending'; new.payment_id := null; end if;
  elsif pg_trigger_depth() = 1 and current_user in ('authenticated','anon') then
    new.amount_paid := old.amount_paid; new.payment_tracked := old.payment_tracked; new.order_id := old.order_id;
    new.payment_id := old.payment_id;
    if new.status = 'paid' and old.status is distinct from 'paid' then new.status := old.status; end if;
    if new.amount is distinct from old.amount and old.amount_paid > coalesce(new.amount,0) then
      raise exception 'The amount cannot be less than what has already been received (%).', old.amount_paid;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists crm_orders_guard on public.orders;
create trigger crm_orders_guard before insert or update on public.orders for each row execute function public.crm_orders_guard();

create or replace function public.crm_sync_paid() returns trigger language plpgsql security definer set search_path = public as $$
declare oid text; total numeric;
begin
  foreach oid in array array_remove(array[case when tg_op <> 'INSERT' then old.order_id end, case when tg_op <> 'DELETE' then new.order_id end], null) loop
    select coalesce(sum(amount),0) into total from collections where order_id = oid and status = 'received';
    update orders set amount_paid = total, payment_tracked = true,
      status = case when status = 'completed' then status when total >= coalesce(amount,0) and total > 0 then 'paid' else 'pending' end,
      payment_id = coalesce((select reference from collections where order_id = oid and mode = 'Razorpay' and status = 'received' order by created_at desc limit 1), payment_id)
      where order_id = oid;
  end loop;
  return null;
end $$;
drop trigger if exists crm_sync_paid on public.collections;
create trigger crm_sync_paid after insert or update or delete on public.collections for each row execute function public.crm_sync_paid();

-- ---------- Audit log written by the database itself ----------
create or replace function public.crm_audit() returns trigger language plpgsql security definer set search_path = public as $$
declare n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) else '{}'::jsonb end;
        o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) else '{}'::jsonb end;
        r jsonb; d jsonb; k text; changed text[] := '{}'; vals jsonb := '{}';
begin
  r := case when tg_op = 'DELETE' then o else n end;
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(n) loop
      if n->k is distinct from o->k and k <> 'updated_at' then
        changed := changed || k;
        if k in ('status','shipment_status','stage','assigned_to','role','vendor_registered') then
          vals := vals || jsonb_build_object(k, jsonb_build_object('from', o->k, 'to', n->k));
        end if;
      end if;
    end loop;
    if array_length(changed,1) is null then return null; end if;
  end if;
  d := jsonb_strip_nulls(jsonb_build_object('record', coalesce(r->>'order_id', r->>'receipt_no', r->>'registration_number', r->>'vendor_name', r->>'client_name', r->>'name', r->>'email', r->>'key', r->>'id', r->>'sr_no'),
    'id', coalesce(r->>'id', r->>'sr_no'), 'month', r->>'month', 'changed', case when tg_op='UPDATE' then to_jsonb(changed) end, 'values', case when vals <> '{}'::jsonb then vals end));
  begin
    insert into audit_trail (user_email, user_role, action, module, details, "timestamp", ip_address)
    values (coalesce(nullif(crm_email(),''), 'system'), coalesce(crm_role(), 'system'), case tg_op when 'INSERT' then 'CREATE' else tg_op end, tg_argv[0], d, now(), 'database');
  exception when others then raise warning 'audit skipped: %', sqlerrm;
  end;
  return null;
end $$;
do $$
declare t text[];
begin
  foreach t slice 1 in array array[['contacts','Leads'],['orders','Orders'],['collections','Collections'],['employees','Employees'],['employee_incentives','Incentives'],
    ['vendor_registrations','Vendors'],['client_contracts','Contracts'],['vehicles','Vehicles'],['user_profiles','Logins'],['crm_settings','Settings'],['payroll_entries','Payroll'],['payroll_employees','Payroll']] loop
    execute format('drop trigger if exists crm_audit on public.%I', t[1]);
    execute format('create trigger crm_audit after insert or update or delete on public.%I for each row execute function public.crm_audit(%L)', t[1], t[2]);
  end loop;
end $$;

-- ---------- Customer tracking page (needs order number AND last 4 phone digits) ----------
create or replace function public.track_shipment(ref text, phone_last4 text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('order_id', o.order_id, 'forwarding_number', o.forwarding_number, 'origin', o.origin, 'destination', o.destination,
    'status', o.shipment_status, 'expected_delivery', o.expected_delivery, 'boxes', o.boxes, 'booked_at', o.created_at,
    'events', coalesce((select jsonb_agg(jsonb_build_object('event', e.event, 'location', e.location, 'at', e.created_at) order by e.created_at desc) from order_events e where e.order_id = o.order_id), '[]'::jsonb))
  from orders o
  where length(phone_last4) = 4 and upper(trim(ref)) in (upper(o.order_id), upper(o.forwarding_number))
    and phone_last4 in (right(regexp_replace(coalesce(o.phone,''),'\D','','g'),4), right(regexp_replace(coalesce(o.receiver_phone,''),'\D','','g'),4))
  order by o.created_at desc limit 1
$$;
grant execute on function public.track_shipment(text,text) to anon, authenticated;

-- ---------- Logins that have no role yet (admin only) ----------
create or replace function public.crm_logins_without_role() returns table (id uuid, email text, created_at timestamptz) language sql stable security definer set search_path = public as $$
  select u.id, u.email::text, u.created_at from auth.users u
  where public.crm_role() = 'admin' and lower(u.email) <> 'accounts@epsworldwide.in'
    and not exists (select 1 from public.user_profiles p where p.id::text = u.id::text and p.role is not null)
$$;
revoke all on function public.crm_logins_without_role() from public, anon;
grant execute on function public.crm_logins_without_role() to authenticated;

-- ---------- Private file storage ----------
do $$ begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public) values ('crm-documents','crm-documents', false) on conflict (id) do nothing;
  end if;
end $$;

-- ---------- Live updates ----------
do $$ declare t text; begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['contacts','calls','meetings','orders','collections','follow_ups'] loop
      begin execute format('alter publication supabase_realtime add table public.%I', t); exception when duplicate_object then null; end;
    end loop;
  end if;
end $$;

insert into public.crm_settings (key, value) values
  ('targets', '{"telecaller":{"daily":{"calls":45,"connected":30,"meetings":2},"weekly":{"calls":270,"connected":180,"meetings":12},"monthly":{"calls":1080,"connected":720,"meetings":48}},"field_exec":{"daily":{"meetings":1},"weekly":{"meetings":5},"monthly":{"meetings":20,"nonbni":20,"bni_oto":15,"bni_lead":20}}}'),
  ('incentive_tiers', '[{"min":100,"pct":25},{"min":90,"pct":20},{"min":75,"pct":15},{"min":60,"pct":10}]')
on conflict (key) do nothing;
insert into public.crm_settings (key, value) values ('schema', '{"version":2}') on conflict (key) do nothing;

notify pgrst, 'reload schema';
select 'Step 1 done. Now run 02_security.sql.' as result;

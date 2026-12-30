-- ============================================================
-- EPS CRM, step 5: records that cannot be doubled, overwritten or quietly changed
-- Run AFTER 01 to 04. Safe to run more than once.
-- (If you ever run an earlier script again, run every later one again after it.)
-- It ADDS columns, one table, functions, rules and triggers. It deletes nothing.
-- ============================================================
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'orders' and column_name = 'corporate_note') then raise exception 'Run the new 03_walk_in_xpresion.sql first.'; end if;
  if to_regclass('public.bill_files') is null then raise exception 'Run 04_billing_check.sql first.'; end if;
end $$;

-- ---------- The same form is never saved twice ----------
-- Every form gets a number when it opens. If the reply is lost and staff press Save again, the database already knows it.
do $$ declare t text; begin
  foreach t in array array['orders','collections','client_registrations','contacts','calls','meetings','activities','business_cards','follow_ups','bill_files'] loop
    execute format('alter table public.%I add column if not exists request_id uuid', t);
    execute format('create unique index if not exists %I on public.%I (request_id)', t || '_request_once', t);
  end loop;
end $$;

alter table public.orders add column if not exists amount_refunded numeric not null default 0;
alter table public.orders add column if not exists amount_note text;                              -- why the amount was lowered
alter table public.collections add column if not exists allow_over boolean not null default false; -- staff confirmed it is more than the balance
alter table public.bill_files add column if not exists columns_used jsonb;                         -- so next month's bill is read the same way
-- The salary each month was worked out on, so a raise does not change old payslips.
alter table public.payroll_entries add column if not exists gross_salary numeric;
update public.payroll_entries e set gross_salary = p.gross_salary from public.payroll_employees p where p.sr_no = e.sr_no and e.gross_salary is null;

-- ---------- Orders ----------
create or replace function public.crm_orders_safe() returns trigger language plpgsql as $$
begin
  if current_user not in ('authenticated','anon') then return new; end if;     -- the server and the receipts themselves
  if coalesce(new.amount, 0) <= 0 and (tg_op = 'INSERT' or new.amount is distinct from old.amount) then raise exception 'The amount must be more than 0.'; end if;
  if tg_op = 'INSERT' then
    new.created_at := now(); new.created_by := crm_email(); new.amount_refunded := 0; new.shipment_status := 'booked'; new.amount_note := null; return new;
  end if;
  new.created_at := old.created_at; new.created_by := old.created_by; new.amount_refunded := old.amount_refunded; new.forwarding_number := old.forwarding_number; new.request_id := old.request_id;
  if new.shipment_status is distinct from old.shipment_status then
    if old.shipment_status = 'cancelled' then raise exception 'This order was cancelled, so its shipment cannot be updated.'; end if;
    if new.shipment_status not in ('booked','picked_up','in_transit','out_for_delivery','delivered','returned','cancelled') then raise exception 'That is not a shipment status.'; end if;
    if new.shipment_status = 'cancelled' and nullif(trim(new.cancel_reason), '') is null then raise exception 'Give a reason for cancelling.'; end if;
  end if;
  if new.amount is distinct from old.amount then
    if old.shipment_status = 'cancelled' then raise exception 'This order was cancelled, so its amount cannot be changed.'; end if;
    if new.amount < old.amount and (nullif(trim(new.amount_note), '') is null or new.amount_note is not distinct from old.amount_note) then raise exception 'Give a reason for lowering the amount.'; end if;
  end if;
  -- An order from before Xpresion billing is itself a tax invoice, already given to the customer.
  if old.client_type is null and (new.amount, new.customer_name, new.sender_address, new.sender_pincode, new.origin, new.destination, new.customer_state, new.customer_gstin, new.service_type, new.shipping_method, new.boxes, new.weight, new.length, new.width, new.height, new.item_description, new.receiver_name, new.receiver_address, new.receiver_pincode)
     is distinct from (old.amount, old.customer_name, old.sender_address, old.sender_pincode, old.origin, old.destination, old.customer_state, old.customer_gstin, old.service_type, old.shipping_method, old.boxes, old.weight, old.length, old.width, old.height, old.item_description, old.receiver_name, old.receiver_address, old.receiver_pincode) then
    raise exception 'Order % is also tax invoice %, so what is printed on it cannot be changed. Ask accounts how to correct it.', old.order_id, old.order_id;
  end if;
  return new;
end $$;
drop trigger if exists crm_orders_safe on public.orders;
create trigger crm_orders_safe before insert or update on public.orders for each row execute function public.crm_orders_safe();

-- An order that is an invoice, or that has money against it, stays on record. Cancel it instead.
create or replace function public.crm_keep_invoiced() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(),'') not in ('authenticated','anon') then return old; end if;
  if old.xpresion_invoice_no is not null then raise exception 'This order has invoice %, so it cannot be deleted. Cancel the order instead.', old.xpresion_invoice_no; end if;
  if old.client_type is null then raise exception 'Order % is also tax invoice %. Deleting it would leave a gap in the invoice series. Cancel the order instead.', old.order_id, old.order_id; end if;
  if exists (select 1 from collections c where c.order_id = old.order_id) then raise exception 'This order has receipts, so it cannot be deleted. Cancel the order instead.'; end if;
  return old;
end $$;

-- ---------- Receipts ----------
create or replace function public.crm_receipts_safe() returns trigger language plpgsql security definer set search_path = public as $$
declare o record; already numeric;
begin
  if coalesce(auth.role(),'') not in ('authenticated','anon') then return new; end if;
  if tg_op = 'UPDATE' then
    if (new.receipt_no, new.order_id, new.customer_name, new.phone, new.amount, new.mode, new.reference, new.received_on, new.remarks, new.created_by, new.created_at, new.request_id, new.allow_over)
       is distinct from (old.receipt_no, old.order_id, old.customer_name, old.phone, old.amount, old.mode, old.reference, old.received_on, old.remarks, old.created_by, old.created_at, old.request_id, old.allow_over) then raise exception 'A saved receipt cannot be changed. Void it and make a new one.'; end if;
    if new.status is distinct from old.status and not ((old.status = 'cheque_pending' and new.status in ('received','bounced','void')) or (old.status = 'received' and new.status = 'void')) then raise exception 'Someone has already changed this receipt. Open it again.'; end if;
    return new;
  end if;
  new.created_at := now(); new.status := case when new.mode = 'Cheque' then 'cheque_pending' else 'received' end;
  if new.received_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The date is in the future.'; end if;
  if new.order_id is not null then
    select * into o from orders where order_id = new.order_id for update;      -- one receipt at a time per order
    if o.order_id is null then raise exception 'Order % was not found.', new.order_id; end if;
    if new.request_id is not null and exists (select 1 from collections c where c.request_id = new.request_id) then return new; end if; -- a repeat, stopped by the unique index
    if o.shipment_status = 'cancelled' then raise exception 'Order % was cancelled, so no payment can be added.', new.order_id; end if;
    select greatest(coalesce(sum(amount), 0), case when o.payment_tracked then 0 else coalesce(o.amount_paid, 0) end) into already from collections where order_id = new.order_id and status in ('received','cheque_pending');
    if not new.allow_over and already - coalesce(o.amount_refunded, 0) + new.amount > coalesce(o.amount, 0) + 0.5 then
      raise exception '% of % is already recorded for %. This payment would be more than what is left.', to_char(already - coalesce(o.amount_refunded, 0), 'FM99,99,99,990.00'), to_char(o.amount, 'FM99,99,99,990.00'), new.order_id using errcode = 'CRM01';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists crm_receipts_safe on public.collections;
create trigger crm_receipts_safe before insert or update on public.collections for each row execute function public.crm_receipts_safe();

-- ---------- Refunds ----------
create table if not exists public.refunds (
  id uuid primary key default gen_random_uuid(), refund_no text unique, order_id text not null, amount numeric not null check (amount > 0),
  mode text not null, reference text, reason text not null, refunded_on date not null, status text not null default 'done' check (status in ('done','void')),
  request_id uuid unique, created_by text, created_at timestamptz not null default now());
create index if not exists refunds_order on public.refunds (order_id);
create or replace function public.crm_refunds_safe() returns trigger language plpgsql security definer set search_path = public as $$
declare o record; free numeric; k text; v integer;
begin
  if tg_op = 'UPDATE' then
    if (to_jsonb(new) - 'status') is distinct from (to_jsonb(old) - 'status') or old.status <> 'done' or new.status <> 'void' then raise exception 'A saved refund cannot be changed. Void it and make a new one.'; end if;
    return new;
  end if;
  select * into o from orders where order_id = new.order_id for update;
  if o.order_id is null then raise exception 'Order % was not found.', new.order_id; end if;
  if new.request_id is not null and exists (select 1 from refunds r where r.request_id = new.request_id) then new.refund_no := null; return new; end if;
  free := coalesce(o.amount_paid, 0) - coalesce(o.amount_refunded, 0) - case when o.shipment_status = 'cancelled' then 0 else coalesce(o.amount, 0) end;
  if new.amount > free + 0.005 then raise exception 'Only % is left to refund on %.', to_char(greatest(free, 0), 'FM99,99,99,990.00'), new.order_id; end if;
  if new.refunded_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The date is in the future.'; end if;
  k := 'REF-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYYMMDD');
  insert into crm_counters as c (key, n) values (k, 1) on conflict (key) do update set n = c.n + 1 returning n into v;
  new.refund_no := k || '-' || lpad(v::text, 4, '0'); new.created_at := now(); new.status := 'done'; new.created_by := coalesce(nullif(crm_email(), ''), new.created_by);
  return new;
end $$;
drop trigger if exists crm_refunds_safe on public.refunds;
create trigger crm_refunds_safe before insert or update on public.refunds for each row execute function public.crm_refunds_safe();
create or replace function public.crm_sync_refunded() returns trigger language plpgsql security definer set search_path = public as $$
begin update orders set amount_refunded = (select coalesce(sum(amount), 0) from refunds where order_id = new.order_id and status = 'done') where order_id = new.order_id; return null; end $$;
drop trigger if exists crm_sync_refunded on public.refunds;
create trigger crm_sync_refunded after insert or update on public.refunds for each row execute function public.crm_sync_refunded();
grant select, insert, update on public.refunds to authenticated; grant all on public.refunds to service_role;
alter table public.refunds enable row level security;
drop policy if exists crm_read on public.refunds; drop policy if exists crm_add on public.refunds; drop policy if exists crm_edit on public.refunds;
create policy crm_read on public.refunds for select to authenticated using ((select public.crm_is('collections','orders','accounts','admin')));
create policy crm_add on public.refunds for insert to authenticated with check ((select public.crm_is('collections','admin')));
create policy crm_edit on public.refunds for update to authenticated using ((select public.crm_is('admin'))) with check ((select public.crm_is('admin')));

-- ---------- Unpaid orders from before payments were tracked ----------
create or replace function public.review_old_order(p_order text, p_paid boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if not crm_is('collections','admin') then raise exception 'Not allowed' using errcode = '42501'; end if;
  update orders set payment_tracked = not p_paid, status = case when p_paid then 'paid' else status end, amount_paid = case when p_paid then coalesce(amount, 0) else 0 end
    where order_id = p_order and not payment_tracked and status = 'pending' and shipment_status <> 'cancelled';
  if not found then raise exception 'Someone has already sorted out this order.'; end if;
end $$;
revoke all on function public.review_old_order(text,boolean) from public, anon;
grant execute on function public.review_old_order(text,boolean) to authenticated;

-- ---------- Audit log: keep the old and the new figure ----------
-- Salaries are left out on purpose, because admins read this log and payroll is for Accounts only.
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
        if k in ('status','shipment_status','stage','assigned_to','role','vendor_registered','amount_note','cancel_reason','xpresion_awb','xpresion_invoice_no','awb_no')
           or (tg_argv[0] in ('Orders','Collections','Refunds') and k in ('amount','amount_paid','amount_refunded')) then
          vals := vals || jsonb_build_object(k, jsonb_build_object('from', o->k, 'to', n->k));
        end if;
      end if;
    end loop;
    if array_length(changed,1) is null then return null; end if;
  elsif tg_argv[0] in ('Orders','Collections','Refunds') then
    vals := jsonb_build_object('amount', jsonb_build_object('from', o->'amount', 'to', n->'amount'));
  end if;
  d := jsonb_strip_nulls(jsonb_build_object('record', coalesce(r->>'refund_no', r->>'receipt_no', r->>'order_id', r->>'registration_number', r->>'vendor_name', r->>'client_name', r->>'firm_name', r->>'name', r->>'email', r->>'key', r->>'id', r->>'sr_no'),
    'id', coalesce(r->>'id', r->>'sr_no'), 'month', r->>'month', 'changed', case when tg_op='UPDATE' then to_jsonb(changed) end, 'values', case when vals <> '{}'::jsonb then vals end));
  begin
    insert into audit_trail (user_email, user_role, action, module, details, "timestamp", ip_address)
    values (coalesce(nullif(crm_email(),''), 'system'), coalesce(crm_role(), 'system'), case tg_op when 'INSERT' then 'CREATE' else tg_op end, tg_argv[0], d, now(), 'database');
  exception when others then raise warning 'audit skipped: %', sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists crm_audit on public.refunds;
create trigger crm_audit after insert or update or delete on public.refunds for each row execute function public.crm_audit('Refunds');
drop trigger if exists crm_audit on public.client_registrations;
create trigger crm_audit after insert or update or delete on public.client_registrations for each row execute function public.crm_audit('Client registration');

insert into public.crm_settings (key, value) values ('schema', '{"version":5}') on conflict (key) do update set value = excluded.value where (crm_settings.value->>'version')::numeric < 5;
notify pgrst, 'reload schema';
select 'Step 5 done.' as result;

-- ============================================================
-- EPS CRM, step 13: figures that are corrected later stay right
-- Run AFTER 01 to 12. Safe to run more than once.
-- (If you ever run an earlier script again, run every later one again after it.)
-- It fills one empty payroll figure and adds functions and triggers. It deletes nothing.
-- ============================================================
do $$ begin
  if to_regprocedure('public.corporate_ended(text,text)') is null then raise exception 'Run 12_ended_contracts.sql first.'; end if;
end $$;

-- ---------- Payroll ----------
-- A saved month keeps the leave it was worked out with. Until now an empty one followed today's balance,
-- so a new balance changed salaries that were already paid.
update public.payroll_entries e set leave_opening = coalesce(p.leave_pending, 0), seen = e.rev from public.payroll_employees p where p.sr_no = e.sr_no and e.leave_opening is null;
create or replace function public.crm_leave_kept() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.leave_opening is null then
    if tg_op = 'UPDATE' then new.leave_opening := old.leave_opening; end if;
    if new.leave_opening is null then select coalesce(leave_pending, 0) into new.leave_opening from payroll_employees where sr_no = new.sr_no; end if;
  end if;
  return new;
end $$;
drop trigger if exists crm_leave_kept on public.payroll_entries;
create trigger crm_leave_kept before insert or update on public.payroll_entries for each row execute function public.crm_leave_kept();

-- Nobody can pay back more than they owe. Otherwise correcting the figure afterwards made a debt out of nothing.
create or replace function public.crm_advance_left() returns trigger language plpgsql security definer set search_path = public as $$
declare more numeric := coalesce(new.advance, 0) - case when tg_op = 'UPDATE' then coalesce(old.advance, 0) else 0 end; p record;
begin
  if more <> 0 then
    select name, coalesce(advance, 0) as owed into p from payroll_employees where sr_no = new.sr_no for update;
    if more > coalesce(p.owed, 0) + 0.005 then raise exception '% owes only % now, so % cannot be taken back. Add a new advance under Payroll staff first.', p.name, to_char(coalesce(p.owed, 0), 'FM99,99,99,990.00'), to_char(more, 'FM99,99,99,990.00'); end if;
    update payroll_employees set advance = greatest(0, p.owed - more) where sr_no = new.sr_no;
  end if;
  return null;
end $$;

-- ---------- Orders ----------
-- What EPS still holds is what was received less what was given back. Raising an amount is always allowed.
create or replace function public.crm_orders_guard() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    if current_user in ('authenticated','anon') then
      new.amount_paid := 0; new.payment_tracked := true; new.status := 'pending'; new.payment_id := null;
      if exists (select 1 from public.orders o where o.order_id = new.order_id) and not (new.request_id is not null and exists (select 1 from public.orders o where o.request_id = new.request_id)) then raise exception 'Order number % is already used.', new.order_id; end if;
    end if;
  elsif pg_trigger_depth() = 1 and current_user in ('authenticated','anon') then
    new.amount_paid := old.amount_paid; new.payment_tracked := old.payment_tracked; new.order_id := old.order_id;
    new.payment_id := old.payment_id;
    if new.status = 'paid' and old.status is distinct from 'paid' then new.status := old.status; end if;
    if coalesce(new.amount, 0) < coalesce(old.amount, 0) and coalesce(old.amount_paid, 0) - coalesce(old.amount_refunded, 0) > coalesce(new.amount, 0) + 0.005 then
      raise exception 'The amount cannot be less than what has already been received (%).', coalesce(old.amount_paid, 0) - coalesce(old.amount_refunded, 0);
    end if;
  end if;
  return new;
end $$;

-- Old orders: version 1 had one box for paid and delivered, so a delivered order does not say whether it was paid.
create or replace function public.review_old_orders(p_orders text[], p_paid boolean) returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not crm_is('collections','admin') then raise exception 'Not allowed' using errcode = '42501'; end if;
  update orders set payment_tracked = not p_paid, status = case when p_paid then 'paid' else status end, amount_paid = case when p_paid then coalesce(amount, 0) else 0 end
    where order_id = any(p_orders) and not payment_tracked and status in ('pending','completed') and shipment_status <> 'cancelled';
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Someone has already sorted this out. Reload the page.'; end if;
  return n;
end $$;
revoke all on function public.review_old_orders(text[],boolean) from public, anon;
grant execute on function public.review_old_orders(text[],boolean) to authenticated;

-- ---------- Receipts ----------
-- A payment that was saved without an order can be put on one later. Nothing else on the receipt changes.
create or replace function public.crm_receipts_safe() returns trigger language plpgsql security definer set search_path = public as $$
declare o record; already numeric;
begin
  if coalesce(auth.role(),'') not in ('authenticated','anon') then return new; end if;
  if tg_op = 'UPDATE' then
    if old.order_id is null and new.order_id is not null and current_setting('crm.use_receipt', true) = old.id::text and (to_jsonb(new) - 'order_id') = (to_jsonb(old) - 'order_id') then return new; end if;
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
create or replace function public.use_receipt(p_receipt text, p_order text) returns void language plpgsql security definer set search_path = public as $$
declare r collections; o orders; already numeric;
begin
  if not crm_is('collections','admin') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into o from orders where order_id = p_order for update;
  if o.order_id is null then raise exception 'Order % was not found.', p_order; end if;
  if o.shipment_status = 'cancelled' then raise exception 'Order % was cancelled.', p_order; end if;
  select * into r from collections where id::text = p_receipt for update;
  if r.id is null or r.order_id is not null or r.status not in ('received','cheque_pending') then raise exception 'Someone has already used this receipt. Reload the page.'; end if;
  select coalesce(sum(amount), 0) into already from collections where order_id = p_order and status in ('received','cheque_pending');
  if already - coalesce(o.amount_refunded, 0) + r.amount > coalesce(o.amount, 0) + 0.5 then raise exception 'Order % has only % left to pay.', p_order, to_char(greatest(0, coalesce(o.amount, 0) + coalesce(o.amount_refunded, 0) - already), 'FM99,99,99,990.00'); end if;
  perform set_config('crm.use_receipt', r.id::text, true);
  update collections set order_id = p_order where id = r.id;
  perform set_config('crm.use_receipt', '', true);
end $$;
revoke all on function public.use_receipt(text,text) from public, anon;
grant execute on function public.use_receipt(text,text) to authenticated;

-- Cash is counted every evening, so older cash needs an admin. Bank payments can turn up later.
create or replace function public.crm_receipts_check() returns trigger language plpgsql as $$
begin
  if current_user not in ('authenticated','anon') then return new; end if;
  if new.mode is null or new.mode not in ('Cash','UPI','Cheque','Bank Transfer','Card') then raise exception 'Choose how it was paid.'; end if;
  if coalesce(new.remarks, '') like '%(old booking %' then return new; end if;
  if new.received_on < (now() at time zone 'Asia/Kolkata')::date - 366 then raise exception 'This date is over a year ago. Check the year.'; end if;
  if new.mode = 'Cash' and new.received_on < (now() at time zone 'Asia/Kolkata')::date - 7 and not public.crm_is('admin') then raise exception 'That day''s cash is already counted. Ask an admin to add cash from more than 7 days ago.'; end if;
  return new;
end $$;

-- ---------- Small gaps ----------
-- Nobody approves their own client registration, and a shipment step is dated when it is recorded.
create or replace function public.crm_registration_new() returns trigger language plpgsql as $$
begin if current_user in ('authenticated','anon') and not public.crm_is('admin') then new.status := 'submitted'; end if; return new; end $$;
drop trigger if exists crm_registration_new on public.client_registrations;
create trigger crm_registration_new before insert on public.client_registrations for each row execute function public.crm_registration_new();
create or replace function public.crm_events_now() returns trigger language plpgsql as $$
begin if current_user in ('authenticated','anon') then new.created_at := now(); new.taken_back := false; end if; return new; end $$;
drop trigger if exists crm_events_now on public.order_events;
create trigger crm_events_now before insert on public.order_events for each row execute function public.crm_events_now();

insert into public.crm_settings (key, value) values ('schema', '{"version":13}') on conflict (key) do update set value = excluded.value where (crm_settings.value->>'version')::numeric < 13;
notify pgrst, 'reload schema';
select 'Step 13 done.' as result;

-- ============================================================
-- EPS CRM, step 6: faster pages, meeting results, payment promises and safer receipts
-- Run AFTER 01 to 05. Safe to run more than once.
-- (If you ever run an earlier script again, run every later one again after it.)
-- ============================================================
do $$ begin
  if to_regclass('public.refunds') is null then raise exception 'Run 05_safe_records.sql first.'; end if;
end $$;

-- ---------- Speed: pages ask only for what changed since they last looked ----------
alter table public.contacts add column if not exists phone_wrong boolean not null default false;
create or replace function public.crm_contacts_touch() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and new.phone is distinct from old.phone then new.phone_wrong := false; end if;   -- a new number is worth calling
  return new;
end $$;
drop trigger if exists crm_contacts_touch on public.contacts;
create trigger crm_contacts_touch before insert or update on public.contacts for each row execute function public.crm_contacts_touch();
update public.contacts set updated_at = coalesce(created_at, now()) where updated_at is null;
update public.orders set updated_at = coalesce(created_at, now()) where updated_at is null;
create index if not exists contacts_updated on public.contacts (updated_at);
create index if not exists orders_updated on public.orders (updated_at);
create index if not exists orders_phone on public.orders (public.crm_phone_key(phone));
create index if not exists collections_received on public.collections (received_on);
-- A returning customer's last orders. The normal access rules decide who gets an answer.
create or replace function public.customer_orders(p_phone text) returns setof public.orders language sql stable set search_path = public as $$
  select * from orders where crm_phone_key(phone) = crm_phone_key(p_phone) order by created_at desc limit 8
$$;
revoke all on function public.customer_orders(text) from public, anon;
grant execute on function public.customer_orders(text) to authenticated;

-- ---------- Calls: a wrong tap can be taken back for five minutes ----------
drop policy if exists crm_undo on public.calls;
create policy crm_undo on public.calls for delete to authenticated using (user_id::text = auth.uid()::text and created_at > now() - interval '5 minutes');

-- ---------- Meetings: met, not there, and what happens next ----------
alter table public.meetings add column if not exists phone text;
create or replace function public.meeting_result(p_id text, p_result text, p_feedback text, p_next text default null, p_next_on date default null) returns text language plpgsql security definer set search_path = public as $$
declare m meetings; who uuid; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select * into m from meetings where id::text = p_id for update;
  if m.id is null then raise exception 'That meeting was not found.'; end if;
  if not (crm_is('admin') or (crm_is('field_exec','telecaller') and crm_email() in (lower(m.assigned_to), lower(m.created_by)))) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_result not in ('attended','not_met') then raise exception 'Choose what happened.'; end if;
  if m.status = 'cancelled' then raise exception 'This meeting was cancelled.'; end if;
  if m.date > today then raise exception 'This meeting is on %. Give the result after it, or move it.', to_char(m.date, 'DD Mon YYYY'); end if;
  if nullif(trim(p_feedback), '') is null then raise exception 'Write what happened.'; end if;
  update meetings set status = p_result, feedback = p_feedback, attended_at = case when p_result = 'attended' then coalesce(attended_at, now()) end where id = m.id;
  if p_next_on is null or m.contact_id is null then return 'saved'; end if;
  -- The follow-up goes to the telecaller who looks after the lead, or who booked the meeting.
  select p.id into who from contacts c join user_profiles p on p.id::text = c.assigned_to::text where c.id::text = m.contact_id::text;
  if who is null then select p.id into who from user_profiles p where lower(p.email) = lower(m.created_by) and p.role = 'telecaller'; end if;
  if who is null then return 'nobody'; end if;
  insert into follow_ups (contact_id, user_id, follow_up_date, follow_up_type, follow_up_notes, status)
    values (m.contact_id, who, greatest(p_next_on, today), 'Call', left(case when p_result = 'attended' then 'After the meeting: ' else 'Client was not there: ' end || coalesce(nullif(trim(p_next), ''), p_feedback), 300), 'pending');
  return coalesce((select full_name from user_profiles where id = who), 'the telecaller');
end $$;
revoke all on function public.meeting_result(text,text,text,text,date) from public, anon;
grant execute on function public.meeting_result(text,text,text,text,date) to authenticated;

-- ---------- Chasing payments: who was reminded, and what they promised ----------
create table if not exists public.payment_notes (
  id uuid primary key default gen_random_uuid(), customer_key text not null, customer_name text, kind text not null check (kind in ('reminded','promised')),
  promised_on date, amount numeric, note text, request_id uuid unique, created_by text, created_at timestamptz not null default now());
create index if not exists payment_notes_customer on public.payment_notes (customer_key, created_at);
grant select, insert on public.payment_notes to authenticated; grant all on public.payment_notes to service_role;
alter table public.payment_notes enable row level security;
drop policy if exists crm_read on public.payment_notes; drop policy if exists crm_add on public.payment_notes;
create policy crm_read on public.payment_notes for select to authenticated using ((select public.crm_is('collections','accounts','admin')));
create policy crm_add on public.payment_notes for insert to authenticated with check ((select public.crm_is('collections','admin')) and lower(created_by) = (select public.crm_email()));

-- ---------- Voiding a receipt needs a reason, and an admin after the same day ----------
alter table public.collections add column if not exists void_reason text;
alter table public.collections add column if not exists voided_by text;
alter table public.collections add column if not exists voided_at timestamptz;
create or replace function public.crm_receipts_void() returns trigger language plpgsql as $$
begin
  if current_user not in ('authenticated','anon') then return new; end if;
  if new.status = 'void' and old.status <> 'void' then
    if nullif(trim(new.void_reason), '') is null then raise exception 'Give a reason for voiding the receipt.'; end if;
    if not crm_is('admin') and (old.created_at at time zone 'Asia/Kolkata')::date < (now() at time zone 'Asia/Kolkata')::date then raise exception 'Only an admin can void a receipt after the day it was made.'; end if;
    new.voided_by := crm_email(); new.voided_at := now();
  else new.void_reason := old.void_reason; new.voided_by := old.voided_by; new.voided_at := old.voided_at; end if;
  return new;
end $$;
drop trigger if exists crm_receipts_void on public.collections;
create trigger crm_receipts_void before update on public.collections for each row execute function public.crm_receipts_void();

-- ---------- Payroll: an advance is taken off once ----------
-- What is deducted in a month comes off what the person still owes. Changing the month gives the difference back.
create or replace function public.crm_advance_left() returns trigger language plpgsql security definer set search_path = public as $$
declare more numeric := coalesce(new.advance, 0) - case when tg_op = 'UPDATE' then coalesce(old.advance, 0) else 0 end;
begin
  if more <> 0 then update payroll_employees set advance = greatest(0, coalesce(advance, 0) - more) where sr_no = new.sr_no; end if;
  return null;
end $$;
drop trigger if exists crm_advance_left on public.payroll_entries;
create trigger crm_advance_left after insert or update on public.payroll_entries for each row execute function public.crm_advance_left();

insert into public.crm_settings (key, value) values ('schema', '{"version":6}') on conflict (key) do update set value = excluded.value where (crm_settings.value->>'version')::numeric < 6;
notify pgrst, 'reload schema';
select 'Step 6 done.' as result;

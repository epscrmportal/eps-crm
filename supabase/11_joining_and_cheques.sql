-- Step 11. Joining date and last day for payroll staff, the day a cheque bounced, and readable payroll lines in the audit log.
-- Run it after 10_handover.sql. Running it twice does no harm.

-- Salary counts from the first to the last day. No date means: always been here, or still here.
alter table public.payroll_employees add column if not exists joined_on date;
alter table public.payroll_employees add column if not exists left_on date;
alter table public.payroll_employees drop constraint if exists payroll_employees_dates;
alter table public.payroll_employees add constraint payroll_employees_dates check (left_on is null or joined_on is null or left_on >= joined_on);

-- The day a cheque came back, so that whoever asks for the money can see it.
alter table public.collections add column if not exists bounced_at timestamptz;
create or replace function public.crm_bounced() returns trigger language plpgsql as $$
begin
  if new.status = 'bounced' and old.status is distinct from 'bounced' then new.bounced_at := now(); else new.bounced_at := old.bounced_at; end if;
  return new;
end $$;
drop trigger if exists zz_crm_bounced on public.collections;
create trigger zz_crm_bounced before update on public.collections for each row execute function public.crm_bounced();

-- The audit log names the person whose payroll changed. It gives no salary figures: only accounts may see those.
create or replace function public.crm_audit() returns trigger language plpgsql security definer set search_path = public as $$
declare n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) else '{}'::jsonb end;
        o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) else '{}'::jsonb end;
        r jsonb; d jsonb; k text; changed text[] := '{}'; vals jsonb := '{}'; person text;
begin
  r := case when tg_op = 'DELETE' then o else n end;
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(n) loop
      if n->k is distinct from o->k and k not in ('updated_at','rev','seen') then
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
  if tg_table_name = 'payroll_entries' then select name into person from payroll_employees where sr_no = (r->>'sr_no')::integer; end if;
  d := jsonb_strip_nulls(jsonb_build_object('record', coalesce(person, r->>'refund_no', r->>'receipt_no', r->>'order_id', r->>'registration_number', r->>'vendor_name', r->>'client_name', r->>'firm_name', r->>'name', r->>'email', r->>'key', r->>'id', r->>'sr_no'),
    'id', coalesce(r->>'id', r->>'sr_no'), 'month', r->>'month', 'changed', case when tg_op='UPDATE' then to_jsonb(changed) end, 'values', case when vals <> '{}'::jsonb then vals end));
  insert into audit_trail (user_email, user_role, action, module, details, "timestamp", ip_address)
  values (coalesce(nullif(crm_email(),''), 'system'), coalesce(crm_role(), 'system'), case tg_op when 'INSERT' then 'CREATE' else tg_op end, tg_argv[0], d, now(), 'database');
  return null;
end $$;

insert into public.crm_settings (key, value) values ('schema', '{"version":11}') on conflict (key) do update set value = excluded.value where (crm_settings.value->>'version')::numeric < 11;
notify pgrst, 'reload schema';
select 'Step 11 done.' as result;

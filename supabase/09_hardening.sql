-- ============================================================
-- EPS CRM, step 9: impossible dates, payroll by two people, numbers without gaps, guessing on the tracking page
-- Run AFTER 01 to 08. Safe to run more than once.
-- (If you ever run an earlier script again, run every later one again after it.)
-- It ADDS one table, two columns, functions and triggers. It deletes nothing.
-- ============================================================
do $$ begin
  if to_regprocedure('public.crm_no_double()') is null then raise exception 'Run 08_controls.sql first.'; end if;
end $$;

-- ---------- A mistyped year (22026) must never be saved: one such date could stop a page for everyone ----------
create or replace function public.crm_sane_dates() returns trigger language plpgsql as $$
declare n jsonb := to_jsonb(new); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end; k text; y integer;
begin
  foreach k in array tg_argv loop
    if n->>k is null or n->k is not distinct from o->k then continue; end if;
    y := coalesce(substring(n->>k from '^(\d+)-')::integer, 0);
    if y < 1900 or y > 2100 or n->>k ~* 'BC|infinity' then raise exception 'Check the year of the date: %.', n->>k; end if;
  end loop;
  return new;
end $$;
do $$ declare r record; begin
  for r in select c.table_name t, string_agg(quote_literal(c.column_name), ',') cols from information_schema.columns c join information_schema.tables b on b.table_schema = c.table_schema and b.table_name = c.table_name and b.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and c.data_type in ('date','timestamp with time zone','timestamp without time zone') and c.column_name not in ('created_at','updated_at') and c.table_name not in ('audit_trail','crm_track_tries') and c.table_name not like 'crm\_%' group by 1 loop
    execute format('drop trigger if exists crm_sane_dates on public.%I', r.t);
    execute format('create trigger crm_sane_dates before insert or update on public.%I for each row execute function public.crm_sane_dates(%s)', r.t, r.cols);
  end loop;
end $$;

-- ---------- Payroll: the second person to save is told, instead of wiping out the first ----------
-- rev counts the saves of a row. The CRM sends the count it started from in "seen".
alter table public.payroll_entries add column if not exists rev integer not null default 0;
alter table public.payroll_entries add column if not exists seen integer not null default 0;
create or replace function public.crm_payroll_rev() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then new.rev := 0; return new; end if;
  if new.seen is distinct from old.rev then raise exception using errcode = 'CRM03', message = 'Someone else saved this payroll in the meantime. Reload the page and check.'; end if;
  new.rev := old.rev + 1; new.seen := new.rev;
  return new;
end $$;
drop trigger if exists crm_payroll_rev on public.payroll_entries;
create trigger crm_payroll_rev before insert or update on public.payroll_entries for each row execute function public.crm_payroll_rev();

-- ---------- Order and receipt numbers are given at the moment of saving ----------
-- The CRM sends the word NEW. If the save fails, the number is not used up, so there is no gap.
create or replace function public.crm_take_number() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'orders' then if new.order_id = 'NEW' then new.order_id := public.next_number('ORD'); end if;
  elsif new.receipt_no = 'NEW' then new.receipt_no := public.next_number('COL'); end if;
  return new;
end $$;
drop trigger if exists aa_crm_take_number on public.orders;
create trigger aa_crm_take_number before insert on public.orders for each row execute function public.crm_take_number();
drop trigger if exists aa_crm_take_number on public.collections;
create trigger aa_crm_take_number before insert on public.collections for each row execute function public.crm_take_number();

-- ---------- Tracking page: guessing the last 4 digits ----------
-- After 10 wrong tries for one number, or 40 from one place, tracking waits for an hour.
create table if not exists public.crm_track_tries (id bigint generated always as identity primary key, ref text not null, place text, at timestamptz not null default now());
create index if not exists crm_track_tries_ref on public.crm_track_tries (ref, at);
create index if not exists crm_track_tries_place on public.crm_track_tries (place, at);
alter table public.crm_track_tries enable row level security;
revoke all on public.crm_track_tries from public, anon, authenticated;
create or replace function public.track_shipment(ref text, phone_last4 text) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare k text := left(upper(trim(coalesce(ref, ''))), 40); last4 text := phone_last4; h json := nullif(current_setting('request.headers', true), '')::json; p text; res jsonb; key text;
begin
  if k = '' or coalesce(last4, '') !~ '^\d{4}$' then return null; end if;
  p := coalesce(nullif(h->>'cf-connecting-ip', ''), nullif(trim(split_part(h->>'x-forwarded-for', ',', 1)), ''));
  select upper(o.order_id) into key from orders o where k in (upper(o.order_id), upper(o.forwarding_number), upper(o.xpresion_awb)) order by o.created_at desc limit 1;
  key := coalesce(key, k);   -- an order has three numbers; tries on all of them count together
  perform pg_advisory_xact_lock(hashtext('track ' || key)); if p is not null then perform pg_advisory_xact_lock(hashtext('track from ' || p)); end if;
  if (select count(*) from crm_track_tries t where t.ref = key and t.at > now() - interval '1 hour') >= 10
     or (p is not null and (select count(*) from crm_track_tries t where t.place = p and t.at > now() - interval '1 hour') >= 40) then
    raise exception using errcode = 'CRM04', message = 'Too many wrong tries. Please wait an hour, or call us.';
  end if;
  select jsonb_build_object('order_id', o.order_id, 'forwarding_number', o.forwarding_number, 'origin', o.origin, 'destination', o.destination,
    'status', o.shipment_status, 'expected_delivery', o.expected_delivery, 'boxes', o.boxes, 'booked_at', o.created_at, 'help_phone', (select value->>'phone' from crm_settings where crm_settings.key = 'company'),
    'events', coalesce((select jsonb_agg(jsonb_build_object('event', e.event, 'location', e.location, 'at', e.created_at) order by e.created_at desc) from order_events e where e.order_id = o.order_id and not e.taken_back), '[]'::jsonb))
  into res from orders o
  where k in (upper(o.order_id), upper(o.forwarding_number), upper(o.xpresion_awb))
    and last4 in (right(regexp_replace(coalesce(o.phone,''),'\D','','g'),4), right(regexp_replace(coalesce(o.receiver_phone,''),'\D','','g'),4))
  order by o.created_at desc limit 1;
  if res is null then
    delete from crm_track_tries t where t.at < now() - interval '1 day';
    insert into crm_track_tries (ref, place) values (key, p);
  end if;
  return res;
end $$;
revoke all on function public.track_shipment(text,text) from public;
grant execute on function public.track_shipment(text,text) to anon, authenticated;

-- ---------- Activity log: a change that cannot be logged is not saved ----------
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
  insert into audit_trail (user_email, user_role, action, module, details, "timestamp", ip_address)
  values (coalesce(nullif(crm_email(),''), 'system'), coalesce(crm_role(), 'system'), case tg_op when 'INSERT' then 'CREATE' else tg_op end, tg_argv[0], d, now(), 'database');
  return null;
end $$;

insert into public.crm_settings (key, value) values ('schema', '{"version":9}') on conflict (key) do update set value = excluded.value where (crm_settings.value->>'version')::numeric < 9;
notify pgrst, 'reload schema';
select 'Step 9 done.' as result;

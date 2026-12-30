-- Step 12. A corporate contract that ended a short time ago is asked about before a walk-in order is booked.
-- Run it after 11_joining_and_cheques.sql. Running it twice does no harm.

-- The name and last day of a contract that ended in the last 90 days, when this phone or name belongs to it.
create or replace function public.corporate_ended(phone text, name text) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare hit jsonb; day date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.crm_is('orders','admin') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select jsonb_build_object('name', coalesce(nullif(c.company_name,''), c.client_name), 'ended', c.contract_end_date) into hit from client_contracts c
    where c.contract_end_date < day and c.contract_end_date >= day - 90
      and (crm_phone_key(corporate_ended.phone) = crm_phone_key(c.client_phone) or nullif(crm_firm_key(corporate_ended.name), '') in (crm_firm_key(c.client_name), crm_firm_key(c.company_name)))
    order by c.contract_end_date desc limit 1;
  return hit;
end $$;
revoke all on function public.corporate_ended(text,text) from public, anon;
grant execute on function public.corporate_ended(text,text) to authenticated;

insert into public.crm_settings (key, value) values ('schema', '{"version":12}') on conflict (key) do update set value = excluded.value where (crm_settings.value->>'version')::numeric < 12;
notify pgrst, 'reload schema';
select 'Step 12 done.' as result;

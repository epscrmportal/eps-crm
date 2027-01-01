-- Puts back the access rules that were in place before 02_security.sql.
begin;
do $$ declare r record; t text; begin
  if to_regclass('public.crm_policy_backup') is null then raise exception 'Nothing to undo: 02_security.sql has not been run.'; end if;
  for r in select p.tablename, p.policyname from pg_policies p where p.schemaname='public' and p.policyname like 'crm\_%' loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
  for r in select * from public.crm_policy_backup where kind = 'policy' order by id loop
    execute format('create policy %I on public.%I as %s for %s to %s %s %s', r.policyname, r.tablename, r.permissive, r.cmd,
      (select string_agg(case when x = 'public' then 'public' else quote_ident(x) end, ', ') from unnest(r.roles) x),
      case when r.qual is not null then 'using (' || r.qual || ')' else '' end, case when r.with_check is not null then 'with check (' || r.with_check || ')' else '' end);
  end loop;
  for r in select * from public.crm_policy_backup where kind = 'table' loop
    execute format('alter table public.%I %s row level security', r.tablename, case when r.rls_on then 'enable' else 'disable' end);
  end loop;
  drop table public.crm_policy_backup;
  -- These rules would also stop version 1 from marking an order as paid. To go back to version 2, run 01 to 13 again.
  foreach t in array array['crm_orders_guard','crm_orders_safe','crm_walk_in_guard','crm_keep_invoiced','crm_orders_final'] loop execute format('drop trigger if exists %I on public.orders', t); end loop;
  drop trigger if exists crm_advance_left on public.payroll_entries; drop trigger if exists crm_meetings_check on public.meetings; drop trigger if exists crm_no_double on public.vehicles; drop trigger if exists crm_no_double on public.employees;
end $$;
commit;

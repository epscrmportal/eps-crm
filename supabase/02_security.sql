-- ============================================================
-- EPS CRM v2, step 2 of 2: who can see and change what
-- Run AFTER 01_upgrade.sql. Safe to run more than once.
--
-- This REPLACES the access rules on the CRM tables. Your old rules are
-- saved first; 99_undo_security.sql puts them back.
-- It stops without changing anything if no admin login exists.
-- ============================================================
begin;

do $$ begin
  if to_regclass('public.crm_settings') is null then raise exception 'Run 01_upgrade.sql first.'; end if;
  if not exists (select 1 from public.user_profiles where role = 'admin') then
    raise exception 'No admin found in user_profiles. Give at least one person the role "admin" first, otherwise nobody could manage the CRM.';
  end if;
end $$;

create table if not exists public.crm_policy_backup (id serial primary key, kind text, tablename text, policyname text, permissive text, roles name[], cmd text, qual text, with_check text, rls_on boolean, saved_at timestamptz default now());
alter table public.crm_policy_backup enable row level security;

create temp table crm_tables (t text) on commit drop;
insert into crm_tables values ('user_profiles'),('contacts'),('calls'),('follow_ups'),('reminders'),('email_templates'),('meetings'),('activities'),('business_cards'),
  ('client_registrations'),('orders'),('employees'),('employee_incentives'),('vendor_registrations'),('client_contracts'),('vehicles'),('vehicle_documents'),('employee_performance'),
  ('audit_trail'),('payroll_employees'),('payroll_entries'),('goals'),('action_items'),('collections'),('order_events'),('crm_settings'),('crm_documents'),('crm_counters');
delete from crm_tables where to_regclass('public.' || t) is null;

do $$ declare r record; begin
  if not exists (select 1 from public.crm_policy_backup) then
    insert into public.crm_policy_backup (kind, tablename, rls_on) select 'table', t, (select relrowsecurity from pg_class where oid = to_regclass('public.' || t)) from crm_tables;
    insert into public.crm_policy_backup (kind, tablename, policyname, permissive, roles, cmd, qual, with_check)
      select 'policy', p.tablename, p.policyname, p.permissive, p.roles, p.cmd, p.qual, p.with_check from pg_policies p join crm_tables c on c.t = p.tablename where p.schemaname = 'public';
  end if;
  for r in select p.tablename, p.policyname from pg_policies p join crm_tables c on c.t = p.tablename where p.schemaname = 'public' loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
  for r in select t from crm_tables loop execute format('alter table public.%I enable row level security', r.t); end loop;
end $$;

-- Staff list: every role can read names; only admin can change roles.
create policy crm_read on public.user_profiles for select to authenticated using (id::text = auth.uid()::text or (select public.crm_role()) is not null);
create policy crm_admin on public.user_profiles for all to authenticated using ((select public.crm_is('admin'))) with check ((select public.crm_is('admin')));

-- Leads: the sales team sees all leads. A telecaller can change leads that are free or theirs.
create policy crm_read on public.contacts for select to authenticated using ((select public.crm_is('telecaller','field_exec','admin')));
create policy crm_add on public.contacts for insert to authenticated with check ((select public.crm_is('telecaller','field_exec','admin')) and created_by::text = auth.uid()::text and (assigned_to is null or assigned_to::text = auth.uid()::text or (select public.crm_is('admin'))));
create policy crm_edit on public.contacts for update to authenticated using ((select public.crm_is('telecaller')) and (assigned_to is null or assigned_to::text = auth.uid()::text)) with check (assigned_to is null or assigned_to::text = auth.uid()::text);
create policy crm_admin on public.contacts for all to authenticated using ((select public.crm_is('admin'))) with check ((select public.crm_is('admin')));

create policy crm_read on public.calls for select to authenticated using ((select public.crm_is('telecaller','field_exec','admin')));
create policy crm_add on public.calls for insert to authenticated with check ((select public.crm_is('telecaller','admin')) and user_id::text = auth.uid()::text);
create policy crm_admin on public.calls for all to authenticated using ((select public.crm_is('admin'))) with check ((select public.crm_is('admin')));

create policy crm_own on public.follow_ups for all to authenticated using ((select public.crm_is('telecaller','field_exec')) and user_id::text = auth.uid()::text) with check ((select public.crm_is('telecaller','field_exec')) and user_id::text = auth.uid()::text);
create policy crm_admin on public.follow_ups for all to authenticated using ((select public.crm_is('admin'))) with check ((select public.crm_is('admin')));
create policy crm_own on public.reminders for all to authenticated using ((select public.crm_role()) is not null and lower(created_by::text) = (select public.crm_email())) with check ((select public.crm_role()) is not null and lower(created_by::text) = (select public.crm_email()));
create policy crm_own on public.email_templates for all to authenticated using ((select public.crm_role()) is not null and user_id::text = auth.uid()::text) with check ((select public.crm_role()) is not null and user_id::text = auth.uid()::text);

create policy crm_read on public.meetings for select to authenticated using ((select public.crm_is('telecaller','admin')) or ((select public.crm_is('field_exec')) and (select public.crm_email()) in (lower(assigned_to), lower(created_by))));
create policy crm_add on public.meetings for insert to authenticated with check ((select public.crm_is('telecaller','field_exec','admin')) and lower(created_by) = (select public.crm_email()));
create policy crm_edit on public.meetings for update to authenticated using ((select public.crm_is('telecaller','field_exec')) and (select public.crm_email()) in (lower(assigned_to), lower(created_by))) with check ((select public.crm_is('telecaller','field_exec')));
create policy crm_admin on public.meetings for all to authenticated using ((select public.crm_is('admin'))) with check ((select public.crm_is('admin')));

do $$ declare t text; begin
  foreach t in array array['activities','business_cards'] loop
    execute format('create policy crm_own on public.%I for all to authenticated using (public.crm_is(''field_exec'') and lower(field_exec_email) = public.crm_email()) with check (public.crm_is(''field_exec'') and lower(field_exec_email) = public.crm_email())', t);
    execute format('create policy crm_admin on public.%I for all to authenticated using (public.crm_is(''admin'')) with check (public.crm_is(''admin''))', t);
  end loop;
  -- Admin-only registers
  foreach t in array array['employees','employee_incentives','vendor_registrations','client_contracts','vehicles','vehicle_documents','employee_performance','crm_documents','goals','action_items'] loop
    if to_regclass('public.' || t) is not null then
      execute format('create policy crm_admin on public.%I for all to authenticated using (public.crm_is(''admin'')) with check (public.crm_is(''admin''))', t);
    end if;
  end loop;
  -- Payroll: accounts only. Admin does not see individual salaries here.
  foreach t in array array['payroll_employees','payroll_entries'] loop
    execute format('create policy crm_accounts on public.%I for all to authenticated using (public.crm_is(''accounts'')) with check (public.crm_is(''accounts''))', t);
  end loop;
end $$;

create policy crm_read on public.client_registrations for select to authenticated using ((select public.crm_is('admin','accounts')) or ((select public.crm_is('field_exec')) and lower(field_exec_email) = (select public.crm_email())));
create policy crm_add on public.client_registrations for insert to authenticated with check ((select public.crm_is('field_exec','admin')) and lower(field_exec_email) = (select public.crm_email()));
create policy crm_admin on public.client_registrations for update to authenticated using ((select public.crm_is('admin'))) with check ((select public.crm_is('admin')));

-- Orders are never deleted by staff (they carry tax invoices): cancel instead. Admin can delete.
create policy crm_read on public.orders for select to authenticated using ((select public.crm_is('orders','collections','accounts','admin')));
create policy crm_add on public.orders for insert to authenticated with check ((select public.crm_is('orders','admin')));
create policy crm_edit on public.orders for update to authenticated using ((select public.crm_is('orders','admin'))) with check ((select public.crm_is('orders','admin')));
create policy crm_delete on public.orders for delete to authenticated using ((select public.crm_is('admin')));
create policy crm_read on public.order_events for select to authenticated using ((select public.crm_is('orders','collections','admin')));
create policy crm_add on public.order_events for insert to authenticated with check ((select public.crm_is('orders','admin')) and lower(created_by) = (select public.crm_email()));

-- Receipts are corrected by voiding, not deleting. "Razorpay" receipts only come from the payment server.
create policy crm_read on public.collections for select to authenticated using ((select public.crm_is('collections','orders','accounts','admin')));
create policy crm_add on public.collections for insert to authenticated with check ((select public.crm_is('collections','orders','admin')) and lower(created_by) = (select public.crm_email()) and mode <> 'Razorpay');
create policy crm_edit on public.collections for update to authenticated using ((select public.crm_is('collections','admin')) and mode <> 'Razorpay') with check ((select public.crm_is('collections','admin')) and mode <> 'Razorpay');

create policy crm_read on public.crm_settings for select to authenticated using ((select public.crm_role()) is not null);
create policy crm_admin on public.crm_settings for all to authenticated using ((select public.crm_is('admin'))) with check ((select public.crm_is('admin')));

create policy crm_read on public.audit_trail for select to authenticated using ((select public.crm_is('admin')));
create policy crm_add on public.audit_trail for insert to authenticated with check (lower(user_email) = (select public.crm_email()) and action in ('LOGIN','LOGOUT'));

do $$ begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists crm_documents_admin on storage.objects';
    execute 'create policy crm_documents_admin on storage.objects for all to authenticated using (bucket_id = ''crm-documents'' and public.crm_is(''admin'')) with check (bucket_id = ''crm-documents'' and public.crm_is(''admin''))';
  end if;
end $$;
commit;

-- Check this list. These logins have no role, so they can no longer open the CRM.
-- An admin can give them a role in the CRM under Logins and roles.
select u.email as login_without_role, u.created_at from auth.users u
where lower(u.email) <> 'accounts@epsworldwide.in' and not exists (select 1 from public.user_profiles p where p.id::text = u.id::text and p.role is not null);

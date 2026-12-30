-- ============================================================
-- EPS CRM, step 4: courier bills compared with client billing
-- Run AFTER 01_upgrade.sql and 02_security.sql. Safe to run more than once.
-- It only ADDS three tables. Courier rates and margins are private, so only
-- the Admin and Accounts logins can see them.
-- ============================================================
do $$ begin if to_regprocedure('public.crm_is(text[])') is null then raise exception 'Run 01_upgrade.sql first.'; end if; end $$;

create table if not exists public.bill_files (
  id uuid primary key default gen_random_uuid(), side text not null check (side in ('courier','client')), party text not null,
  month text not null check (month ~ '^\d{4}-\d{2}$'), file_name text not null, lines integer not null, total numeric not null,
  created_by text, created_at timestamptz not null default now());
create table if not exists public.bill_lines (
  id uuid primary key default gen_random_uuid(), file_id uuid not null references public.bill_files (id) on delete cascade,
  side text not null check (side in ('courier','client')), party text not null, month text not null,
  awb text not null, ref_awb text, client text, invoice_no text, line_date date, destination text, weight numeric, amount numeric not null,
  created_at timestamptz not null default now());
alter table public.bill_files add column if not exists stated_total numeric;   -- the total printed on the bill
alter table public.bill_lines add column if not exists shared numeric not null default 0;   -- its share of charges made on the whole bill
alter table public.bill_lines add column if not exists carrier text;
alter table public.bill_lines add column if not exists note text;
-- What the office has done about a shipment, so the same rows are not worked on twice.
create table if not exists public.bill_checks (
  key text primary key, id bigint generated always as identity, status text not null check (status in ('claimed','billed','accepted','open')), problems text not null default '', note text,
  updated_by text, updated_at timestamptz not null default now());
create index if not exists bill_lines_month on public.bill_lines (month, side);
create index if not exists bill_lines_file on public.bill_lines (file_id);
grant select, insert, delete on public.bill_files, public.bill_lines to authenticated;
grant select, insert, update on public.bill_checks to authenticated;
grant all on public.bill_files, public.bill_lines, public.bill_checks to service_role;
alter table public.bill_checks enable row level security;
alter table public.bill_files enable row level security;
alter table public.bill_lines enable row level security;

-- (select ...) asks for the role once per query instead of once per row. With 27,000 rows that is 9 ms instead of 1.6 seconds.
drop policy if exists crm_read on public.bill_files; drop policy if exists crm_add on public.bill_files; drop policy if exists crm_delete on public.bill_files;
create policy crm_read on public.bill_files for select to authenticated using ((select public.crm_is('admin','accounts')));
create policy crm_add on public.bill_files for insert to authenticated with check ((select public.crm_is('admin','accounts')) and lower(created_by) = (select public.crm_email()));
create policy crm_delete on public.bill_files for delete to authenticated using ((select public.crm_is('admin','accounts')));
drop policy if exists crm_read on public.bill_lines; drop policy if exists crm_add on public.bill_lines; drop policy if exists crm_delete on public.bill_lines;
create policy crm_read on public.bill_lines for select to authenticated using ((select public.crm_is('admin','accounts')));
create policy crm_add on public.bill_lines for insert to authenticated with check ((select public.crm_is('admin','accounts')));
create policy crm_delete on public.bill_lines for delete to authenticated using ((select public.crm_is('admin','accounts')));

drop policy if exists crm_read on public.bill_checks; drop policy if exists crm_add on public.bill_checks; drop policy if exists crm_edit on public.bill_checks;
create policy crm_read on public.bill_checks for select to authenticated using ((select public.crm_is('admin','accounts')));
create policy crm_add on public.bill_checks for insert to authenticated with check ((select public.crm_is('admin','accounts')) and lower(updated_by) = (select public.crm_email()));
create policy crm_edit on public.bill_checks for update to authenticated using ((select public.crm_is('admin','accounts'))) with check (lower(updated_by) = (select public.crm_email()));

drop trigger if exists crm_audit on public.bill_files;
create trigger crm_audit after insert or delete on public.bill_files for each row execute function public.crm_audit('Billing check');
insert into public.crm_settings (key, value) values ('billing', '{"ready":true}') on conflict (key) do nothing;
notify pgrst, 'reload schema';
select 'Step 4 done. Billing check is ready for Admin and Accounts.' as result;

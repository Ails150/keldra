-- "Held us up": a record of a hold-up that has already happened, made from
-- the "Blocker made. Who owns this?" screen. Plus the append-only history of
-- site calendar changes.
--
-- Adds two tables, three columns on blockers, one lock and two functions.
-- Changes no existing rows.
--
--   1. held_up_records — append-only. The day it happened, how long work was
--      held up (hours or days, turned into hours with the site's hours per
--      day), men affected (optional), the activity (optional), the owner and
--      company, who saved it and when. Never edited: a correction is a new
--      record. Not chased.
--   2. blockers.kind ('needed_by' as now, or 'held_up'), blockers.held_up_id
--      (the record a held-up blocker carries) and blockers.continues_held_up_id
--      (on a normal blocker made with "Still ongoing", which counts time only
--      from the day it is made). Once a blocker is 'held_up', the app can no
--      longer change it (only the SQL editor can).
--   3. site_calendar_changes — append-only history of every site calendar
--      change (public holidays and shutdowns), with who and when.
--      set_site_calendar() saves the calendar and its history row together.

-- 1. Held-up records
create table if not exists public.held_up_records (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references public.organisations(id) on delete cascade,
  project_id        uuid references public.projects(id) on delete cascade,
  blocker_id        uuid not null references public.blockers(id),
  task_id           uuid references public.programme_tasks(id),
  happened_on       date not null,
  duration_value    numeric not null check (duration_value > 0 and duration_value <= 1000),
  duration_unit     text not null check (duration_unit in ('hours', 'days')),
  hours_per_day     numeric not null check (hours_per_day > 0 and hours_per_day <= 24),
  held_hours        numeric not null check (held_hours > 0),
  men_affected      int check (men_affected is null or (men_affected > 0 and men_affected <= 1000)),
  man_hours         numeric check (man_hours is null or man_hours >= 0),
  owner_name        text not null check (length(trim(owner_name)) > 0),
  owner_company     text not null check (length(trim(owner_company)) > 0),
  owner_email       text,
  what_held_up      text,
  logged_days_after int not null default 0 check (logged_days_after >= 0),
  saved_by_user     uuid references auth.users(id),
  saved_by_name     text not null,
  created_at        timestamptz not null default now()
);
create index if not exists held_up_records_org_idx on public.held_up_records(org_id, happened_on desc);
create index if not exists held_up_records_company_idx on public.held_up_records(org_id, lower(owner_company), happened_on);
create unique index if not exists held_up_records_blocker_key on public.held_up_records(blocker_id);

create or replace function public.held_up_records_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'held_up_records is append-only — a correction is a new record';
  end if;
  if tg_op = 'DELETE' and current_user in ('authenticated', 'anon', 'service_role') then
    raise exception 'held_up_records is append-only — records cannot be deleted';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists held_up_records_guard_trg on public.held_up_records;
create trigger held_up_records_guard_trg
  before update or delete on public.held_up_records
  for each row execute function public.held_up_records_guard();

revoke all on public.held_up_records from anon, authenticated;
grant select on public.held_up_records to authenticated;
grant all on public.held_up_records to service_role;
alter table public.held_up_records enable row level security;
drop policy if exists held_up_records_select on public.held_up_records;
create policy held_up_records_select on public.held_up_records for select to authenticated
  using (public.is_superadmin() or org_id = public.auth_org_id());

-- 2. Blocker kind and links
alter table public.blockers
  add column if not exists kind                 text not null default 'needed_by',
  add column if not exists held_up_id           uuid references public.held_up_records(id),
  add column if not exists continues_held_up_id uuid references public.held_up_records(id);
alter table public.blockers drop constraint if exists blockers_kind_chk;
alter table public.blockers add constraint blockers_kind_chk check (kind in ('needed_by', 'held_up'));

-- A held-up blocker is locked once saved: the app can't change or delete it.
create or replace function public.blockers_held_up_lock()
returns trigger language plpgsql as $$
begin
  if old.kind = 'held_up' and current_user in ('authenticated', 'anon', 'service_role') then
    raise exception 'A "held us up" record cannot be changed once saved';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists blockers_held_up_lock_trg on public.blockers;
create trigger blockers_held_up_lock_trg
  before update or delete on public.blockers
  for each row execute function public.blockers_held_up_lock();

-- Save a held-up record and mark its blocker in one transaction.
create or replace function public.record_held_up(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_kind text;
begin
  select kind into v_kind from public.blockers
   where id = (p->>'blocker_id')::uuid and org_id = (p->>'org_id')::uuid
   for update;
  if v_kind is null then raise exception 'Blocker not found in this workspace'; end if;
  if v_kind = 'held_up' then raise exception 'This blocker is already a "held us up" record'; end if;

  insert into public.held_up_records (
    org_id, project_id, blocker_id, task_id, happened_on, duration_value, duration_unit, hours_per_day,
    held_hours, men_affected, man_hours, owner_name, owner_company, owner_email, what_held_up,
    logged_days_after, saved_by_user, saved_by_name)
  values (
    (p->>'org_id')::uuid, nullif(p->>'project_id', '')::uuid, (p->>'blocker_id')::uuid, nullif(p->>'task_id', '')::uuid,
    (p->>'happened_on')::date, (p->>'duration_value')::numeric, p->>'duration_unit', (p->>'hours_per_day')::numeric,
    (p->>'held_hours')::numeric, nullif(p->>'men_affected', '')::int, nullif(p->>'man_hours', '')::numeric,
    p->>'owner_name', p->>'owner_company', nullif(p->>'owner_email', ''), nullif(p->>'what_held_up', ''),
    (p->>'logged_days_after')::int, nullif(p->>'saved_by_user', '')::uuid, p->>'saved_by_name')
  returning id into v_id;

  update public.blockers
     set kind = 'held_up', held_up_id = v_id, state = 'held-up', status = 'recorded',
         current_owner = p->>'owner_name', current_owner_org = p->>'owner_company',
         owner_email = nullif(p->>'owner_email', ''), holds_up = coalesce(nullif(p->>'what_held_up', ''), holds_up)
   where id = (p->>'blocker_id')::uuid and org_id = (p->>'org_id')::uuid;
  return v_id;
end $$;
revoke all on function public.record_held_up(jsonb) from public, anon, authenticated;
grant execute on function public.record_held_up(jsonb) to service_role;

-- 3. Site calendar change history
create table if not exists public.site_calendar_changes (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.organisations(id) on delete cascade,
  project_id       uuid not null references public.projects(id) on delete cascade,
  calendar         jsonb not null,
  summary          text not null,
  changed_by_user  uuid references auth.users(id),
  changed_by_name  text not null,
  created_at       timestamptz not null default now()
);
create index if not exists site_calendar_changes_project_idx on public.site_calendar_changes(project_id, created_at desc);

create or replace function public.site_calendar_changes_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'site_calendar_changes is append-only';
  end if;
  if tg_op = 'DELETE' and current_user in ('authenticated', 'anon', 'service_role') then
    raise exception 'site_calendar_changes is append-only — history cannot be deleted';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists site_calendar_changes_guard_trg on public.site_calendar_changes;
create trigger site_calendar_changes_guard_trg
  before update or delete on public.site_calendar_changes
  for each row execute function public.site_calendar_changes_guard();

revoke all on public.site_calendar_changes from anon, authenticated;
grant select on public.site_calendar_changes to authenticated;
grant all on public.site_calendar_changes to service_role;
alter table public.site_calendar_changes enable row level security;
drop policy if exists site_calendar_changes_select on public.site_calendar_changes;
create policy site_calendar_changes_select on public.site_calendar_changes for select to authenticated
  using (public.is_superadmin() or org_id = public.auth_org_id());

-- Save the calendar and its history row in one transaction.
create or replace function public.set_site_calendar(
  p_org uuid, p_project uuid, p_calendar jsonb, p_summary text, p_user uuid, p_user_name text
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  update public.projects
     set programme_settings = coalesce(programme_settings, '{}'::jsonb) || jsonb_build_object('calendar', p_calendar)
   where id = p_project and org_id = p_org;
  if not found then raise exception 'Project not found in this workspace'; end if;
  insert into public.site_calendar_changes (org_id, project_id, calendar, summary, changed_by_user, changed_by_name)
  values (p_org, p_project, p_calendar, p_summary, p_user, p_user_name)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.set_site_calendar(uuid, uuid, jsonb, text, uuid, text) from public, anon, authenticated;
grant execute on function public.set_site_calendar(uuid, uuid, jsonb, text, uuid, text) to service_role;

notify pgrst, 'reload schema';

-- Check row. Expect: held_up_table 1, held_up_guard 1, blocker_columns 3, held_up_lock 1,
--                    record_function 1, calendar_table 1, calendar_guard 1, calendar_function 1, held_up_rows 0, calendar_rows 0
select
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'held_up_records') as held_up_table,
  (select count(*) from pg_trigger where tgname = 'held_up_records_guard_trg' and tgenabled = 'O') as held_up_guard,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'blockers'
     and column_name in ('kind', 'held_up_id', 'continues_held_up_id')) as blocker_columns,
  (select count(*) from pg_trigger where tgname = 'blockers_held_up_lock_trg' and tgenabled = 'O') as held_up_lock,
  (select count(*) from pg_proc where proname = 'record_held_up') as record_function,
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'site_calendar_changes') as calendar_table,
  (select count(*) from pg_trigger where tgname = 'site_calendar_changes_guard_trg' and tgenabled = 'O') as calendar_guard,
  (select count(*) from pg_proc where proname = 'set_site_calendar') as calendar_function,
  (select count(*) from public.held_up_records) as held_up_rows,
  (select count(*) from public.site_calendar_changes) as calendar_rows;

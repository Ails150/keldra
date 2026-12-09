-- Programme import + daily progress (stage 1 of the programme build).
--
--   1. projects.programme_settings — how the sub is found (activity code, WBS
--      level, task name, or an Excel column), chosen on the first import.
--   2. programme_imports   — one row per import (append-only record).
--   3. programme_calendars — work days, hours per day and holidays per calendar.
--   4. programme_tasks     — one row per programme activity, keyed by its
--      activity ID within the project. Baseline dates are fixed on the first
--      import; re-imports update current dates and keep the same row, so the
--      daily progress recorded against it is kept.
--   5. programme_links     — logic links (FS/SS/FF/SF) with lag, rebuilt on each
--      import.
--   6. task_progress       — daily phone input (% complete, people, hours each),
--      append-only, with who entered it.
--   7. import_programme()  — applies one import in a single transaction.
--
-- Writes go through service-role routes only. Clients get SELECT, scoped to
-- their own org by RLS (superadmin sees all). No existing rows are changed:
-- only new tables, one new column with an empty default, and one function.

begin;

-- 1. -------------------------------------------------------------------------
alter table public.projects
  add column if not exists programme_settings jsonb not null default '{}'::jsonb;

-- 2. -------------------------------------------------------------------------
create table if not exists public.programme_imports (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references public.organisations(id) on delete cascade,
  project_id        uuid not null references public.projects(id) on delete cascade,
  source            text not null check (source in ('xer', 'excel', 'pdf')),
  file_name         text,
  data_date         date,
  imported_by       uuid,
  imported_by_name  text,
  task_count        int not null default 0,
  new_count         int not null default 0,
  updated_count     int not null default 0,
  removed_count     int not null default 0,
  link_count        int not null default 0,
  baseline_reset    boolean not null default false,
  created_at        timestamptz not null default now()
);
create index if not exists programme_imports_project_idx
  on public.programme_imports(project_id, created_at desc);

-- 3. -------------------------------------------------------------------------
create table if not exists public.programme_calendars (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references public.organisations(id) on delete cascade,
  project_id     uuid not null references public.projects(id) on delete cascade,
  ext_id         text not null,
  name           text,
  work_days      int[] not null default '{1,2,3,4,5}',   -- 0 = Sunday … 6 = Saturday
  hours_per_day  numeric not null default 8 check (hours_per_day > 0 and hours_per_day <= 24),
  holidays       date[] not null default '{}',
  updated_at     timestamptz not null default now(),
  unique (project_id, ext_id)
);

-- 4. -------------------------------------------------------------------------
create table if not exists public.programme_tasks (
  id                       uuid primary key default gen_random_uuid(),
  org_id                   uuid not null references public.organisations(id) on delete cascade,
  project_id               uuid not null references public.projects(id) on delete cascade,
  code                     text not null,
  name                     text,
  wbs_path                 text,
  sub_company              text,
  calendar_id              uuid references public.programme_calendars(id) on delete set null,
  baseline_start           date,
  baseline_finish          date,
  planned_start            date,
  planned_finish           date,
  actual_start             date,
  actual_finish            date,
  original_duration_days   numeric,
  remaining_duration_days  numeric,
  programme_pct            numeric check (programme_pct is null or (programme_pct >= 0 and programme_pct <= 100)),
  total_float_days         numeric,
  is_critical              boolean not null default false,
  is_milestone             boolean not null default false,
  planned_people           numeric,
  planned_hours            numeric,
  quantity                 numeric,
  unit                     text,
  activity_codes           jsonb not null default '{}'::jsonb,
  first_import_id          uuid references public.programme_imports(id) on delete set null,
  last_import_id           uuid references public.programme_imports(id) on delete set null,
  removed_at               timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  unique (project_id, code)
);
create index if not exists programme_tasks_org_idx on public.programme_tasks(org_id);
create index if not exists programme_tasks_sub_idx on public.programme_tasks(project_id, sub_company);

-- 5. -------------------------------------------------------------------------
create table if not exists public.programme_links (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organisations(id) on delete cascade,
  project_id    uuid not null references public.projects(id) on delete cascade,
  pred_task_id  uuid not null references public.programme_tasks(id) on delete cascade,
  succ_task_id  uuid not null references public.programme_tasks(id) on delete cascade,
  link_type     text not null default 'FS' check (link_type in ('FS', 'SS', 'FF', 'SF')),
  lag_days      numeric not null default 0,
  unique (pred_task_id, succ_task_id)
);
create index if not exists programme_links_project_idx on public.programme_links(project_id);

-- 6. -------------------------------------------------------------------------
create table if not exists public.task_progress (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.organisations(id) on delete cascade,
  project_id       uuid not null references public.projects(id) on delete cascade,
  task_id          uuid not null references public.programme_tasks(id) on delete cascade,
  entry_date       date not null,
  pct_complete     numeric not null check (pct_complete >= 0 and pct_complete <= 100),
  people           numeric not null check (people >= 0 and people <= 1000),
  hours_each       numeric not null check (hours_each >= 0 and hours_each <= 24),
  entered_by       uuid,
  entered_by_name  text,
  created_at       timestamptz not null default now()
);
create index if not exists task_progress_task_idx on public.task_progress(task_id, entry_date desc, created_at desc);
create index if not exists task_progress_project_idx on public.task_progress(project_id, entry_date desc);

-- Progress entries are a record: never edited, never deleted by a user.
create or replace function public.task_progress_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'task_progress is append-only — entries cannot be edited';
  end if;
  if tg_op = 'DELETE' and current_user in ('authenticated', 'anon') then
    raise exception 'task_progress is append-only — entries cannot be deleted';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists task_progress_guard_trg on public.task_progress;
create trigger task_progress_guard_trg
  before update or delete on public.task_progress
  for each row execute function public.task_progress_guard();

-- Same for the import record.
create or replace function public.programme_imports_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and current_user in ('authenticated', 'anon') then
    raise exception 'programme_imports cannot be edited';
  end if;
  if tg_op = 'DELETE' and current_user in ('authenticated', 'anon') then
    raise exception 'programme_imports cannot be deleted';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists programme_imports_guard_trg on public.programme_imports;
create trigger programme_imports_guard_trg
  before update or delete on public.programme_imports
  for each row execute function public.programme_imports_guard();

-- RLS: read own org, write via service role only. ------------------------------
do $$
declare t text;
begin
  foreach t in array array['programme_imports', 'programme_calendars', 'programme_tasks', 'programme_links', 'task_progress'] loop
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (public.is_superadmin() or org_id = public.auth_org_id())',
      t || '_select', t);
  end loop;
end $$;

-- 7. -------------------------------------------------------------------------
-- p_payload: { source, fileName, dataDate, resetBaseline,
--   calendars: [{ extId, name, workDays: int[], hoursPerDay, holidays: date[] }],
--   tasks: [{ code, name, wbsPath, subCompany, calendarExt, plannedStart,
--             plannedFinish, actualStart, actualFinish, originalDurationDays,
--             remainingDurationDays, programmePct, totalFloatDays, isCritical,
--             isMilestone, plannedPeople, plannedHours, quantity, unit,
--             activityCodes }],
--   links: [{ pred, succ, type, lagDays }] }   -- pred/succ are task codes
create or replace function public.import_programme(
  p_org uuid, p_project uuid, p_payload jsonb, p_user uuid, p_user_name text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_import   uuid;
  v_reset    boolean := coalesce((p_payload->>'resetBaseline')::boolean, false);
  v_new      int := 0;
  v_upd      int := 0;
  v_removed  int := 0;
  v_links    int := 0;
  v_total    int := 0;
begin
  if not exists (select 1 from projects where id = p_project and org_id = p_org) then
    raise exception 'That project is not in this workspace';
  end if;
  if jsonb_typeof(p_payload->'tasks') is distinct from 'array'
     or jsonb_array_length(p_payload->'tasks') = 0 then
    raise exception 'The programme has no activities';
  end if;

  insert into programme_imports (org_id, project_id, source, file_name, data_date,
                                 imported_by, imported_by_name, baseline_reset)
  values (p_org, p_project, p_payload->>'source', left(p_payload->>'fileName', 200),
          nullif(p_payload->>'dataDate', '')::date, p_user, left(p_user_name, 120), v_reset)
  returning id into v_import;

  insert into programme_calendars (org_id, project_id, ext_id, name, work_days, hours_per_day, holidays)
  select p_org, p_project, c->>'extId', left(c->>'name', 120),
         coalesce(array(select jsonb_array_elements_text(c->'workDays')::int), '{1,2,3,4,5}'),
         coalesce(nullif(c->>'hoursPerDay', '')::numeric, 8),
         coalesce(array(select jsonb_array_elements_text(c->'holidays')::date), '{}')
  from jsonb_array_elements(coalesce(p_payload->'calendars', '[]'::jsonb)) c
  where coalesce(c->>'extId', '') <> ''
  on conflict (project_id, ext_id) do update
    set name = excluded.name, work_days = excluded.work_days,
        hours_per_day = excluded.hours_per_day, holidays = excluded.holidays,
        updated_at = now();

  with src as (
    select * from jsonb_to_recordset(p_payload->'tasks') as t(
      code text, name text, "wbsPath" text, "subCompany" text, "calendarExt" text,
      "plannedStart" date, "plannedFinish" date, "actualStart" date, "actualFinish" date,
      "originalDurationDays" numeric, "remainingDurationDays" numeric, "programmePct" numeric,
      "totalFloatDays" numeric, "isCritical" boolean, "isMilestone" boolean,
      "plannedPeople" numeric, "plannedHours" numeric, quantity numeric, unit text,
      "activityCodes" jsonb)
    where coalesce(trim(code), '') <> ''
  ), up as (
    insert into programme_tasks as pt (
      org_id, project_id, code, name, wbs_path, sub_company, calendar_id,
      baseline_start, baseline_finish, planned_start, planned_finish, actual_start, actual_finish,
      original_duration_days, remaining_duration_days, programme_pct, total_float_days,
      is_critical, is_milestone, planned_people, planned_hours, quantity, unit, activity_codes,
      first_import_id, last_import_id, removed_at, updated_at)
    select distinct on (trim(s.code))
      p_org, p_project, left(trim(s.code), 80), left(s.name, 300), left(s."wbsPath", 300),
      nullif(left(trim(s."subCompany"), 120), ''),
      (select id from programme_calendars pc where pc.project_id = p_project and pc.ext_id = s."calendarExt"),
      s."plannedStart", s."plannedFinish", s."plannedStart", s."plannedFinish", s."actualStart", s."actualFinish",
      s."originalDurationDays", s."remainingDurationDays",
      least(greatest(s."programmePct", 0), 100), s."totalFloatDays",
      coalesce(s."isCritical", false), coalesce(s."isMilestone", false),
      s."plannedPeople", s."plannedHours", s.quantity, left(s.unit, 20),
      coalesce(s."activityCodes", '{}'::jsonb),
      v_import, v_import, null, now()
    from src s
    on conflict (project_id, code) do update set
      name = excluded.name,
      wbs_path = excluded.wbs_path,
      sub_company = excluded.sub_company,
      calendar_id = excluded.calendar_id,
      baseline_start  = case when v_reset or pt.baseline_start  is null then excluded.planned_start  else pt.baseline_start  end,
      baseline_finish = case when v_reset or pt.baseline_finish is null then excluded.planned_finish else pt.baseline_finish end,
      planned_start = excluded.planned_start,
      planned_finish = excluded.planned_finish,
      actual_start = coalesce(excluded.actual_start, pt.actual_start),
      actual_finish = coalesce(excluded.actual_finish, pt.actual_finish),
      original_duration_days = excluded.original_duration_days,
      remaining_duration_days = excluded.remaining_duration_days,
      programme_pct = excluded.programme_pct,
      total_float_days = excluded.total_float_days,
      is_critical = excluded.is_critical,
      is_milestone = excluded.is_milestone,
      planned_people = coalesce(excluded.planned_people, pt.planned_people),
      planned_hours = coalesce(excluded.planned_hours, pt.planned_hours),
      quantity = coalesce(excluded.quantity, pt.quantity),
      unit = coalesce(excluded.unit, pt.unit),
      activity_codes = excluded.activity_codes,
      last_import_id = v_import,
      removed_at = null,
      updated_at = now()
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted), count(*) filter (where not inserted), count(*)
    into v_new, v_upd, v_total
  from up;

  -- Activities no longer in the programme are hidden, not deleted, so their
  -- progress history stays.
  update programme_tasks set removed_at = now(), updated_at = now()
   where project_id = p_project and removed_at is null and last_import_id is distinct from v_import;
  get diagnostics v_removed = row_count;

  delete from programme_links where project_id = p_project;
  insert into programme_links (org_id, project_id, pred_task_id, succ_task_id, link_type, lag_days)
  select distinct on (a.id, b.id) p_org, p_project, a.id, b.id,
         case when upper(l->>'type') in ('FS', 'SS', 'FF', 'SF') then upper(l->>'type') else 'FS' end,
         coalesce(nullif(l->>'lagDays', '')::numeric, 0)
  from jsonb_array_elements(coalesce(p_payload->'links', '[]'::jsonb)) l
  join programme_tasks a on a.project_id = p_project and a.code = trim(l->>'pred') and a.removed_at is null
  join programme_tasks b on b.project_id = p_project and b.code = trim(l->>'succ') and b.removed_at is null
  where a.id <> b.id;
  get diagnostics v_links = row_count;

  update programme_imports
     set task_count = v_total, new_count = v_new, updated_count = v_upd,
         removed_count = v_removed, link_count = v_links
   where id = v_import;

  return jsonb_build_object('importId', v_import, 'tasks', v_total, 'new', v_new,
                            'updated', v_upd, 'removed', v_removed, 'links', v_links);
end $$;

revoke all on function public.import_programme(uuid, uuid, jsonb, uuid, text) from public, anon, authenticated;
grant execute on function public.import_programme(uuid, uuid, jsonb, uuid, text) to service_role;

commit;

-- Check row: expect 5, 1, 1, 0 and 0.
select
  (select count(*) from information_schema.tables where table_schema = 'public'
     and table_name in ('programme_imports', 'programme_calendars', 'programme_tasks', 'programme_links', 'task_progress')) as new_tables,
  (select count(*) from information_schema.columns where table_schema = 'public'
     and table_name = 'projects' and column_name = 'programme_settings') as settings_column,
  (select count(*) from pg_proc where proname = 'import_programme') as import_function,
  (select count(*) from public.programme_tasks) as tasks_rows,
  (select count(*) from public.task_progress) as progress_rows;

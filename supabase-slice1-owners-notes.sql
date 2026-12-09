-- Slice 1 (stage 2 phase A): an accountable person and company per programme
-- activity, and notes attached to an activity.
--
-- Adds one table and one column. Changes no existing rows.
--
--   1. programme_task_owners — append-only. Every time Johnny sets or changes
--      who is accountable for an activity, a new row: name, company, email
--      (optional, no account needed), who set it and when. The current owner
--      is the newest row. Nothing is ever edited or deleted from the app.
--   2. site_notes.task_id — which activity a note is about (empty = the whole
--      day). Notes stay append-only; the link is set when the note is saved.

-- 1. Owner history per activity
create table if not exists public.programme_task_owners (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references public.organisations(id) on delete cascade,
  project_id         uuid not null references public.projects(id) on delete cascade,
  task_id            uuid not null references public.programme_tasks(id) on delete cascade,
  accountable_name   text not null check (length(trim(accountable_name)) > 0),
  accountable_email  text,
  company            text not null check (length(trim(company)) > 0),
  set_by_user        uuid references auth.users(id),
  set_by_name        text not null,
  created_at         timestamptz not null default now()
);
create index if not exists programme_task_owners_task_idx on public.programme_task_owners(task_id, created_at desc);
create index if not exists programme_task_owners_project_idx on public.programme_task_owners(project_id, created_at desc);

create or replace function public.programme_task_owners_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'programme_task_owners is append-only — owner changes are new rows';
  end if;
  if tg_op = 'DELETE' and current_user in ('authenticated', 'anon') then
    raise exception 'programme_task_owners is append-only — owner history cannot be deleted';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists programme_task_owners_guard_trg on public.programme_task_owners;
create trigger programme_task_owners_guard_trg
  before update or delete on public.programme_task_owners
  for each row execute function public.programme_task_owners_guard();

revoke all on public.programme_task_owners from anon, authenticated;
grant select on public.programme_task_owners to authenticated;
grant all on public.programme_task_owners to service_role;
alter table public.programme_task_owners enable row level security;
drop policy if exists programme_task_owners_select on public.programme_task_owners;
create policy programme_task_owners_select on public.programme_task_owners for select to authenticated
  using (public.is_superadmin() or org_id = public.auth_org_id());

-- 2. Notes on an activity. No "on delete" action: notes are append-only, so an
--    activity that has notes can't be hard-deleted (re-imports only mark
--    activities removed, which keeps the link).
alter table public.site_notes
  add column if not exists task_id uuid references public.programme_tasks(id);
create index if not exists site_notes_task_idx on public.site_notes(task_id, created_at desc) where task_id is not null;

notify pgrst, 'reload schema';

-- Check row. Expect: owners_table 1, owners_guard 1, notes_task_column 1, owner_rows 0, notes_on_activities 0
select
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'programme_task_owners') as owners_table,
  (select count(*) from pg_trigger where tgname = 'programme_task_owners_guard_trg' and tgenabled = 'O') as owners_guard,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'site_notes' and column_name = 'task_id') as notes_task_column,
  (select count(*) from public.programme_task_owners) as owner_rows,
  (select count(*) from public.site_notes where task_id is not null) as notes_on_activities;

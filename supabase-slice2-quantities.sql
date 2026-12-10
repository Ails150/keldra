-- Slice 2 (stage 2 phase A): planned quantity per activity, and quantity done
-- in the daily entry.
--
-- Adds one table and one column, and lets % complete be left empty on an
-- entry that records a quantity instead. Changes no existing rows.
--
--   1. programme_task_plans — append-only. Johnny sets the planned quantity and
--      unit for an activity on his phone; each change is a new row with who
--      and when, the newest counts. It lives apart from programme_tasks, so a
--      programme re-import can never overwrite it.
--   2. task_progress.qty_done — the quantity done that day (in the activity's
--      planned unit). An entry carries a quantity (when the activity has a
--      planned quantity) or a % complete (when it hasn't) — at least one.

-- 1. Planned quantity history per activity
create table if not exists public.programme_task_plans (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organisations(id) on delete cascade,
  project_id    uuid not null references public.projects(id) on delete cascade,
  task_id       uuid not null references public.programme_tasks(id) on delete cascade,
  planned_qty   numeric not null check (planned_qty > 0 and planned_qty <= 1000000000),
  unit          text not null check (length(trim(unit)) between 1 and 20),
  set_by_user   uuid references auth.users(id),
  set_by_name   text not null,
  created_at    timestamptz not null default now()
);
create index if not exists programme_task_plans_task_idx on public.programme_task_plans(task_id, created_at desc);
create index if not exists programme_task_plans_project_idx on public.programme_task_plans(project_id, created_at desc);

create or replace function public.programme_task_plans_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'programme_task_plans is append-only — a changed plan is a new row';
  end if;
  if tg_op = 'DELETE' and current_user in ('authenticated', 'anon') then
    raise exception 'programme_task_plans is append-only — plan history cannot be deleted';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists programme_task_plans_guard_trg on public.programme_task_plans;
create trigger programme_task_plans_guard_trg
  before update or delete on public.programme_task_plans
  for each row execute function public.programme_task_plans_guard();

revoke all on public.programme_task_plans from anon, authenticated;
grant select on public.programme_task_plans to authenticated;
grant all on public.programme_task_plans to service_role;
alter table public.programme_task_plans enable row level security;
drop policy if exists programme_task_plans_select on public.programme_task_plans;
create policy programme_task_plans_select on public.programme_task_plans for select to authenticated
  using (public.is_superadmin() or org_id = public.auth_org_id());

-- 2. Quantity done in the daily entry
alter table public.task_progress
  add column if not exists qty_done numeric check (qty_done >= 0 and qty_done <= 1000000000);
alter table public.task_progress alter column pct_complete drop not null;
alter table public.task_progress drop constraint if exists task_progress_qty_or_pct;
alter table public.task_progress
  add constraint task_progress_qty_or_pct check (qty_done is not null or pct_complete is not null);

notify pgrst, 'reload schema';

-- Check row. Expect: plans_table 1, plans_guard 1, qty_column 1, pct_optional YES, qty_or_pct_rule 1, plan_rows 0, qty_entries 0
select
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'programme_task_plans') as plans_table,
  (select count(*) from pg_trigger where tgname = 'programme_task_plans_guard_trg' and tgenabled = 'O') as plans_guard,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'task_progress' and column_name = 'qty_done') as qty_column,
  (select is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'task_progress' and column_name = 'pct_complete') as pct_optional,
  (select count(*) from pg_constraint where conname = 'task_progress_qty_or_pct') as qty_or_pct_rule,
  (select count(*) from public.programme_task_plans) as plan_rows,
  (select count(*) from public.task_progress where qty_done is not null) as qty_entries;

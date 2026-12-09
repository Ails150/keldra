-- Membership history: an append-only record of who was added to which
-- workspace, with what role, by whom and when. Nothing edits or deletes a row
-- (except the service role, for a GDPR erasure). Clients can read their own
-- org's rows; writes go through the service role only.
--
-- Adds one new table and one function. No existing rows are changed.

begin;

create table if not exists public.membership_events (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid references public.organisations(id) on delete set null,
  user_id        uuid,
  email          text,
  event          text not null check (event in ('added', 'role_changed', 'removed', 'name_changed')),
  from_role      text,
  to_role        text,
  from_org_id    uuid,
  done_by_user   uuid,
  done_by_name   text not null,
  method         text,
  note           text,
  created_at     timestamptz not null default now()
);
create index if not exists membership_events_org_idx on public.membership_events(org_id, created_at desc);
create index if not exists membership_events_user_idx on public.membership_events(user_id, created_at desc);

create or replace function public.membership_events_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'membership_events is append-only — history cannot be edited';
  end if;
  if tg_op = 'DELETE' and current_user in ('authenticated', 'anon') then
    raise exception 'membership_events is append-only — history cannot be deleted';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists membership_events_guard_trg on public.membership_events;
create trigger membership_events_guard_trg
  before update or delete on public.membership_events
  for each row execute function public.membership_events_guard();

revoke all on public.membership_events from anon, authenticated;
grant select on public.membership_events to authenticated;
alter table public.membership_events enable row level security;
drop policy if exists membership_events_select on public.membership_events;
create policy membership_events_select on public.membership_events for select to authenticated
  using (public.is_superadmin() or org_id = public.auth_org_id());

commit;

notify pgrst, 'reload schema';

-- Check row: expect 1, 1 and 0.
select
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'membership_events') as new_table,
  (select count(*) from pg_trigger where tgname = 'membership_events_guard_trg') as guard_trigger,
  (select count(*) from public.membership_events) as rows_now;

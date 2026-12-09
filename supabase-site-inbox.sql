-- =============================================================================
-- Keldra: site inbox — an org forwarding address, forwarded site summaries split
-- into events, phone "I'm blocked" fields, owner emails and the 7am summary.
--
-- Run AFTER supabase-data-protection.sql. Idempotent + safe to re-run.
--
-- What it adds:
--   1. organisations.inbound_alias  — <alias>@reply.keldra.io routes to the org.
--   2. blockers: ref_code (the blocker's own email thread key), blocker_type,
--      holds_up, needed_by, owner_email, photo_path, source.
--   3. site_summaries + site_events — one forwarded summary, split into events.
--   4. inbound_unfiled — org mail that couldn't be matched, waiting to be filed.
--   5. daily_summary_runs — one row per org per local day (send-once guard).
--   6. MKE Energy: alias "mke"; owner emails OFF; daily summary OFF.
--   7. site_notes — append-only phone notes; blockers.source_note_id.
--
-- Writes all go through service-role routes. Clients get SELECT only, scoped
-- to their org by RLS (superadmin sees all), same as blockers/blocker_events.
-- =============================================================================

-- 1. ORG FORWARDING ADDRESS ----------------------------------------------------
alter table public.organisations
  add column if not exists inbound_alias text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'organisations_inbound_alias_format') then
    alter table public.organisations
      add constraint organisations_inbound_alias_format
      check (inbound_alias is null or inbound_alias ~ '^[a-z0-9][a-z0-9-]{1,30}$' and inbound_alias !~ '^task-');
  end if;
end $$;
create unique index if not exists organisations_inbound_alias_key
  on public.organisations(inbound_alias) where inbound_alias is not null;

-- 2. BLOCKER FIELDS ------------------------------------------------------------
alter table public.blockers
  add column if not exists ref_code     text,
  add column if not exists blocker_type text,
  add column if not exists holds_up     text,
  add column if not exists needed_by    date,
  add column if not exists owner_email  text,
  add column if not exists photo_path   text,
  add column if not exists source       text;
create unique index if not exists blockers_org_ref_code_key
  on public.blockers(org_id, ref_code) where ref_code is not null;

-- 3. SITE SUMMARIES + EVENTS ---------------------------------------------------
create table if not exists public.site_summaries (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organisations(id) on delete cascade,
  resend_email_id text,
  from_email      text,
  subject         text,
  body_text       text,
  blocker_count   int not null default 0,
  progress_count  int not null default 0,
  received_at     timestamptz not null default now()
);
create unique index if not exists site_summaries_resend_key
  on public.site_summaries(resend_email_id) where resend_email_id is not null;
create index if not exists site_summaries_org_idx on public.site_summaries(org_id, received_at desc);

create table if not exists public.site_events (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organisations(id) on delete cascade,
  summary_id  uuid not null references public.site_summaries(id) on delete cascade,
  seq         int  not null default 0,
  kind        text not null check (kind in ('blocker', 'progress')),
  body        text not null,
  location    text,
  section     text,
  reason      text,
  blocker_id  uuid references public.blockers(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists site_events_org_idx on public.site_events(org_id, created_at desc);
create index if not exists site_events_summary_idx on public.site_events(summary_id, seq);

-- 4. UNFILED QUEUE -------------------------------------------------------------
create table if not exists public.inbound_unfiled (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references public.organisations(id) on delete cascade,
  resend_email_id   text,
  from_email        text,
  to_email          text,
  subject           text,
  body_text         text,
  reason            text,
  received_at       timestamptz not null default now(),
  filed_blocker_id  uuid references public.blockers(id) on delete set null,
  filed_summary_id  uuid references public.site_summaries(id) on delete set null,
  filed_by          uuid references auth.users(id),
  filed_at          timestamptz
);
create unique index if not exists inbound_unfiled_resend_key
  on public.inbound_unfiled(resend_email_id) where resend_email_id is not null;
create index if not exists inbound_unfiled_org_idx on public.inbound_unfiled(org_id, received_at desc);

-- 5. DAILY SUMMARY SEND-ONCE GUARD ----------------------------------------------
create table if not exists public.daily_summary_runs (
  org_id      uuid not null references public.organisations(id) on delete cascade,
  local_date  date not null,
  status      text not null default 'started',
  recipients  int  not null default 0,
  detail      text,
  created_at  timestamptz not null default now(),
  primary key (org_id, local_date)
);

-- 6. GRANTS + RLS (select only for clients; writes via service role) -----------
revoke all on public.site_summaries     from anon, authenticated;
revoke all on public.site_events        from anon, authenticated;
revoke all on public.inbound_unfiled    from anon, authenticated;
revoke all on public.daily_summary_runs from anon, authenticated;
grant select on public.site_summaries  to authenticated;
grant select on public.site_events     to authenticated;
grant select on public.inbound_unfiled to authenticated;

alter table public.site_summaries     enable row level security;
alter table public.site_events        enable row level security;
alter table public.inbound_unfiled    enable row level security;
alter table public.daily_summary_runs enable row level security;

drop policy if exists site_summaries_select on public.site_summaries;
create policy site_summaries_select on public.site_summaries for select to authenticated
  using (public.is_superadmin() or org_id = public.auth_org_id());
drop policy if exists site_events_select on public.site_events;
create policy site_events_select on public.site_events for select to authenticated
  using (public.is_superadmin() or org_id = public.auth_org_id());
drop policy if exists inbound_unfiled_select on public.inbound_unfiled;
create policy inbound_unfiled_select on public.inbound_unfiled for select to authenticated
  using (public.is_superadmin() or org_id = public.auth_org_id());
-- daily_summary_runs: no policy → service role only.

-- 7. MKE ENERGY — its address, and both outbound switches OFF. ------------------
--    Targets MKE by id AND name, so it can never land on another org.
update public.organisations
   set inbound_alias = 'mke'
 where id = '13c6609b-393b-4f73-a34d-3df81e769c84'
   and name = 'MKE Energy'
   and inbound_alias is distinct from 'mke';

insert into public.org_config (org_id, config)
select '13c6609b-393b-4f73-a34d-3df81e769c84', '{}'::jsonb
 where exists (select 1 from public.organisations
                where id = '13c6609b-393b-4f73-a34d-3df81e769c84' and name = 'MKE Energy')
on conflict (org_id) do nothing;

update public.org_config
   set config = coalesce(config, '{}'::jsonb)
                || jsonb_build_object(
                     'owner_emails',  jsonb_build_object('enabled', false),
                     'daily_summary', jsonb_build_object('enabled', false, 'hour', 7,
                                                         'timezone', 'Europe/Dublin',
                                                         'recipients', '[]'::jsonb),
                     'site_inbox',    jsonb_build_object('allowed_senders',
                                                         jsonb_build_array('@mkeenergy.co.uk',
                                                                           'jonathan.mckenna@ardmac.com',
                                                                           'aileen@applyscale8.com'))),
       updated_at = now()
 where org_id = '13c6609b-393b-4f73-a34d-3df81e769c84';

-- 8. SITE NOTES — daily notes from the phone (text, voice-to-text or photo),
--    with the area/asset picked from a list. Append-only, like blocker_events:
--    UPDATE is refused for everyone, DELETE for client roles.
create table if not exists public.site_notes (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organisations(id) on delete cascade,
  project_id      uuid references public.projects(id) on delete set null,
  author_user_id  uuid references auth.users(id),
  author_name     text not null,
  body            text not null default '',
  input           text not null default 'text' check (input in ('text', 'voice', 'photo')),
  area            text,
  photo_path      text,
  flagged_reason  text check (flagged_reason is null or flagged_reason in ('delay', 'issue', 'missing', 'reopened')),
  created_at      timestamptz not null default now(),
  check (length(body) > 0 or photo_path is not null)
);
create index if not exists site_notes_org_idx on public.site_notes(org_id, created_at desc);

create or replace function public.site_notes_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'site_notes is append-only — notes cannot be edited';
  end if;
  if tg_op = 'DELETE' and current_user in ('authenticated', 'anon') then
    raise exception 'site_notes is append-only — notes cannot be deleted';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists site_notes_guard_trg on public.site_notes;
create trigger site_notes_guard_trg
  before update or delete on public.site_notes
  for each row execute function public.site_notes_guard();

revoke all on public.site_notes from anon, authenticated;
grant select on public.site_notes to authenticated;
alter table public.site_notes enable row level security;
drop policy if exists site_notes_select on public.site_notes;
create policy site_notes_select on public.site_notes for select to authenticated
  using (public.is_superadmin() or org_id = public.auth_org_id());

-- A blocker made from a note points back at it (the note itself never changes).
alter table public.blockers
  add column if not exists source_note_id uuid references public.site_notes(id) on delete set null;
create unique index if not exists blockers_source_note_key
  on public.blockers(source_note_id) where source_note_id is not null;

notify pgrst, 'reload schema';

-- 9. SANITY --------------------------------------------------------------------
select o.name, o.inbound_alias,
       c.config -> 'owner_emails'  ->> 'enabled' as owner_emails_enabled,
       c.config -> 'daily_summary' ->> 'enabled' as daily_summary_enabled
  from public.organisations o
  left join public.org_config c on c.org_id = o.id
 where o.inbound_alias is not null;

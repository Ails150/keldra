-- ===== KELDRA-PROD GUARD: keep this as the first statement of every Keldra SQL file =====
-- Stops the whole script with "WRONG PROJECT: this is not keldra-prod" unless it is
-- running in keldra-prod (fmeixgnxkcapxyhrjhvm). Nothing after it runs anywhere else.
-- The first time it runs in keldra-prod it leaves a marker (public.keldra_environment)
-- that later runs check directly; until then it recognises keldra-prod by data only
-- keldra-prod holds (MKE Energy's forwarding address and its loaded programme).
do $guard$
declare
  is_prod boolean := false;
begin
  if to_regclass('public.keldra_environment') is not null then
    if not exists (select 1 from public.keldra_environment where ref = 'fmeixgnxkcapxyhrjhvm') then
      raise exception 'WRONG PROJECT: this is not keldra-prod';
    end if;
    return;
  end if;
  if to_regclass('public.organisations') is null or to_regclass('public.programme_tasks') is null
     or not exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'organisations' and column_name = 'inbound_alias') then
    raise exception 'WRONG PROJECT: this is not keldra-prod';
  end if;
  execute $q$
    select exists (select 1 from public.organisations
                    where id = '13c6609b-393b-4f73-a34d-3df81e769c84' and inbound_alias = 'mke')
       and exists (select 1 from public.programme_tasks
                    where project_id = 'ef9083e4-db10-423b-908a-078ee96e5b63')
  $q$ into is_prod;
  if not is_prod then
    raise exception 'WRONG PROJECT: this is not keldra-prod';
  end if;
  execute $q$
    create table public.keldra_environment (
      ref        text primary key check (ref = 'fmeixgnxkcapxyhrjhvm'),
      name       text not null,
      created_at timestamptz not null default now()
    )
  $q$;
  execute $q$ insert into public.keldra_environment (ref, name) values ('fmeixgnxkcapxyhrjhvm', 'keldra-prod') $q$;
  execute $q$ revoke all on public.keldra_environment from anon, authenticated $q$;
  execute $q$ alter table public.keldra_environment enable row level security $q$;
end
$guard$;
-- ===== end of guard =====

-- Slice 3. Section 1 of the slice's one SQL file: the workspace company list
-- becomes an append-only table, protected like the other records.
-- (Further slice 3 sections are added below before release.)
--
--   workspace_companies — one row per company per workspace, with who added
--   it and when. Never edited; the app can't delete rows. Spellings that
--   differ only in capitals, spaces, punctuation, "&"/"and" or a Ltd /
--   Limited / plc / LLC / UC / DAC / Co ending are the same company
--   (name_key, unique per workspace), matching lib/org/company-key.ts.
--
-- Changes no existing rows. Copies any companies already added through the
-- app (org_config.config.companies — none on 10 Dec) into the table, keeping
-- who added them and when; org_config itself is left as it is. Safe to run
-- again: a second run only copies companies added in the old settings since.

create or replace function public.company_key(n text)
returns text language sql immutable as $$
  select btrim(regexp_replace(
           regexp_replace(
             btrim(regexp_replace(replace(lower(coalesce(n, '')), '&', ' and '), '[^a-z0-9]+', ' ', 'g')),
             '\s+(ltd|limited|plc|llc|uc|dac|co)$', ''),
           '\s+', ' ', 'g'))
$$;

create table if not exists public.workspace_companies (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references public.organisations(id) on delete cascade,
  name           text not null check (length(btrim(name)) between 1 and 120),
  name_key       text generated always as (public.company_key(name)) stored,
  source         text not null default 'added' check (source in ('added', 'first_use', 'copied', 'correction')),
  added_by_user  uuid references auth.users(id),
  added_by_name  text not null,
  created_at     timestamptz not null default now(),
  constraint workspace_companies_key_not_blank check (length(public.company_key(name)) > 0)
);
create unique index if not exists workspace_companies_org_key on public.workspace_companies(org_id, name_key);

create or replace function public.workspace_companies_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'workspace_companies is append-only';
  end if;
  if tg_op = 'DELETE' and current_user in ('authenticated', 'anon', 'service_role') then
    raise exception 'workspace_companies is append-only — companies cannot be deleted';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists workspace_companies_guard_trg on public.workspace_companies;
create trigger workspace_companies_guard_trg
  before update or delete on public.workspace_companies
  for each row execute function public.workspace_companies_guard();

revoke all on public.workspace_companies from anon, authenticated;
grant select on public.workspace_companies to authenticated;
grant all on public.workspace_companies to service_role;
alter table public.workspace_companies enable row level security;
drop policy if exists workspace_companies_select on public.workspace_companies;
create policy workspace_companies_select on public.workspace_companies for select to authenticated
  using (public.is_superadmin() or org_id = public.auth_org_id());

-- Section 2: company name corrections. Append-only rows linking an old name
-- to the new one, with who and when. Totals and duplicate checks treat both as
-- one company; nothing is edited or deleted. A later correction of the same old
-- name replaces the earlier one going forward (both are kept). A correction
-- can't loop back on itself.

create table if not exists public.workspace_company_corrections (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references public.organisations(id) on delete cascade,
  from_name          text not null check (length(btrim(from_name)) between 1 and 120),
  from_key           text generated always as (public.company_key(from_name)) stored,
  to_name            text not null check (length(btrim(to_name)) between 1 and 120),
  to_key             text generated always as (public.company_key(to_name)) stored,
  reason             text check (reason is null or length(reason) <= 300),
  corrected_by_user  uuid references auth.users(id),
  corrected_by_name  text not null,
  created_at         timestamptz not null default now(),
  constraint workspace_company_corrections_keys check (
    length(public.company_key(from_name)) > 0 and length(public.company_key(to_name)) > 0
    and public.company_key(from_name) <> public.company_key(to_name))
);
create index if not exists workspace_company_corrections_from_idx
  on public.workspace_company_corrections(org_id, from_key, created_at desc);

create or replace function public.workspace_company_corrections_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'workspace_company_corrections is append-only';
  end if;
  if tg_op = 'DELETE' and current_user in ('authenticated', 'anon', 'service_role') then
    raise exception 'workspace_company_corrections is append-only — corrections cannot be deleted';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists workspace_company_corrections_guard_trg on public.workspace_company_corrections;
create trigger workspace_company_corrections_guard_trg
  before update or delete on public.workspace_company_corrections
  for each row execute function public.workspace_company_corrections_guard();

revoke all on public.workspace_company_corrections from anon, authenticated;
grant select on public.workspace_company_corrections to authenticated;
grant all on public.workspace_company_corrections to service_role;
alter table public.workspace_company_corrections enable row level security;
drop policy if exists workspace_company_corrections_select on public.workspace_company_corrections;
create policy workspace_company_corrections_select on public.workspace_company_corrections for select to authenticated
  using (public.is_superadmin() or org_id = public.auth_org_id());

-- Record a correction: one at a time per workspace, refused if the new name
-- leads back to the old one, and the new name is put on the company list.
create or replace function public.record_company_correction(
  p_org uuid, p_from text, p_to text, p_reason text, p_user uuid, p_user_name text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_from text := public.company_key(p_from);
  v_key  text := public.company_key(p_to);
  v_next text;
  v_id   uuid;
  i      int := 0;
begin
  if length(v_from) = 0 or length(v_key) = 0 then raise exception 'Give both names'; end if;
  if v_from = v_key then raise exception 'Those are already the same company'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text, 3));
  loop
    select c.to_key into v_next
      from public.workspace_company_corrections c
     where c.org_id = p_org and c.from_key = v_key
       and not exists (select 1 from public.workspace_company_correction_reversals r where r.correction_id = c.id)
     order by c.created_at desc limit 1;
    exit when not found;
    if v_next = v_from then raise exception 'That correction would loop back to "%"', btrim(p_from); end if;
    v_key := v_next;
    i := i + 1;
    if i > 100 then raise exception 'Correction chain too long'; end if;
  end loop;
  insert into public.workspace_company_corrections (org_id, from_name, to_name, reason, corrected_by_user, corrected_by_name)
  values (p_org, btrim(p_from), btrim(p_to), nullif(btrim(coalesce(p_reason, '')), ''), p_user, p_user_name)
  returning id into v_id;
  -- Both names stay on the protected list (the old one may be used again if the correction is reversed).
  insert into public.workspace_companies (org_id, name, source, added_by_user, added_by_name)
  values (p_org, btrim(p_to), 'correction', p_user, p_user_name), (p_org, btrim(p_from), 'correction', p_user, p_user_name)
  on conflict (org_id, name_key) do nothing;
  return v_id;
end $$;
revoke all on function public.record_company_correction(uuid, text, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.record_company_correction(uuid, text, text, text, uuid, text) to service_role;

-- Section 3: reversing a correction made by mistake. An append-only row with
-- who, when and a required reason. From then on the correction no longer
-- counts (if the same old name had an earlier correction, that one counts
-- again). The correction and its reversal both stay in the history. A
-- correction can be reversed once; to change it again, make a new correction.
-- Admins only (checked in the app).

create table if not exists public.workspace_company_correction_reversals (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references public.organisations(id) on delete cascade,
  correction_id     uuid not null references public.workspace_company_corrections(id),
  reason            text not null check (length(btrim(reason)) between 3 and 300),
  reversed_by_user  uuid references auth.users(id),
  reversed_by_name  text not null,
  created_at        timestamptz not null default now()
);
create unique index if not exists workspace_company_correction_reversals_once
  on public.workspace_company_correction_reversals(correction_id);

create or replace function public.workspace_company_correction_reversals_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'workspace_company_correction_reversals is append-only';
  end if;
  if tg_op = 'DELETE' and current_user in ('authenticated', 'anon', 'service_role') then
    raise exception 'workspace_company_correction_reversals is append-only — reversals cannot be deleted';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists workspace_company_correction_reversals_guard_trg on public.workspace_company_correction_reversals;
create trigger workspace_company_correction_reversals_guard_trg
  before update or delete on public.workspace_company_correction_reversals
  for each row execute function public.workspace_company_correction_reversals_guard();

revoke all on public.workspace_company_correction_reversals from anon, authenticated;
grant select on public.workspace_company_correction_reversals to authenticated;
grant all on public.workspace_company_correction_reversals to service_role;
alter table public.workspace_company_correction_reversals enable row level security;
drop policy if exists workspace_company_correction_reversals_select on public.workspace_company_correction_reversals;
create policy workspace_company_correction_reversals_select on public.workspace_company_correction_reversals for select to authenticated
  using (public.is_superadmin() or org_id = public.auth_org_id());

-- Reverse a correction: one at a time per workspace; refused if already
-- reversed, or if reversing it would leave the remaining corrections in a loop.
create or replace function public.reverse_company_correction(
  p_org uuid, p_correction uuid, p_reason text, p_user uuid, p_user_name text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id    uuid;
  v_start text;
  v_key   text;
  v_next  text;
  i       int;
begin
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason for reversing it'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text, 3));
  if not exists (select 1 from public.workspace_company_corrections where id = p_correction and org_id = p_org) then
    raise exception 'Correction not found in this workspace';
  end if;
  if exists (select 1 from public.workspace_company_correction_reversals where correction_id = p_correction) then
    raise exception 'That correction has already been reversed';
  end if;
  insert into public.workspace_company_correction_reversals (org_id, correction_id, reason, reversed_by_user, reversed_by_name)
  values (p_org, p_correction, btrim(p_reason), p_user, p_user_name)
  returning id into v_id;
  -- With this one reversed, an earlier correction may count again: make sure no loop results.
  for v_start in
    select distinct c.from_key from public.workspace_company_corrections c
     where c.org_id = p_org
       and not exists (select 1 from public.workspace_company_correction_reversals r where r.correction_id = c.id)
  loop
    v_key := v_start;
    i := 0;
    loop
      select c.to_key into v_next
        from public.workspace_company_corrections c
       where c.org_id = p_org and c.from_key = v_key
         and not exists (select 1 from public.workspace_company_correction_reversals r where r.correction_id = c.id)
       order by c.created_at desc limit 1;
      exit when not found;
      if v_next = v_start then
        raise exception 'Reversing this would make two names point at each other. Make a new correction instead';
      end if;
      v_key := v_next;
      i := i + 1;
      exit when i > 100;
    end loop;
  end loop;
  return v_id;
end $$;
revoke all on function public.reverse_company_correction(uuid, uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.reverse_company_correction(uuid, uuid, text, uuid, text) to service_role;

-- Section 4: blockers and Red/Yellow/Green tags on programme activities.
-- A blocker or tag points at the activity it holds up. Linking and unlinking
-- are recorded in the existing hash-chained histories (blocker_events,
-- asset_tag_events); these columns only hold the current link. One tag per
-- activity.
alter table public.blockers
  add column if not exists programme_task_id uuid references public.programme_tasks(id) on delete set null;
create index if not exists blockers_programme_task_idx on public.blockers(programme_task_id) where programme_task_id is not null;

alter table public.asset_tags
  add column if not exists programme_task_id uuid references public.programme_tasks(id) on delete set null;
create unique index if not exists asset_tags_programme_task_key on public.asset_tags(programme_task_id) where programme_task_id is not null;

-- Copy companies already added through the app (none on 10 Dec).
insert into public.workspace_companies (org_id, name, source, added_by_name, created_at)
select c.org_id, btrim(e->>'name'), 'copied', coalesce(nullif(e->>'addedBy', ''), 'Unknown'),
       coalesce((e->>'addedAt')::timestamptz, now())
  from public.org_config c
  cross join lateral jsonb_array_elements(case when jsonb_typeof(c.config->'companies') = 'array' then c.config->'companies' else '[]'::jsonb end) e
 where length(public.company_key(e->>'name')) > 0
on conflict (org_id, name_key) do nothing;

notify pgrst, 'reload schema';

-- Check row. Expect: companies_table 1, companies_guard 1, key_function 1, unique_key 1,
--   key_test true, corrections_table 1, corrections_guard 1, correction_function 1,
--   reversals_table 1, reversals_guard 1, reversal_function 1,
--   blocker_activity_column 1, tag_activity_column 1, one_tag_per_activity 1,
--   copied_rows 0, correction_rows 0, reversal_rows 0, ardmac_rows 0, keldra_prod_marker 1
select
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'workspace_companies') as companies_table,
  (select count(*) from pg_trigger where tgname = 'workspace_companies_guard_trg' and tgenabled = 'O') as companies_guard,
  (select count(*) from pg_proc where proname = 'company_key') as key_function,
  (select count(*) from pg_indexes where indexname = 'workspace_companies_org_key') as unique_key,
  (public.company_key('ACME Ducting Ltd.') = 'acme ducting' and public.company_key('Hart & Sons') = 'hart and sons'
     and public.company_key(' O''Neill  Fit-Out Limited ') = 'o neill fit out'
     and public.company_key('Acme Duct') <> public.company_key('Acme Ducting')) as key_test,
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'workspace_company_corrections') as corrections_table,
  (select count(*) from pg_trigger where tgname = 'workspace_company_corrections_guard_trg' and tgenabled = 'O') as corrections_guard,
  (select count(*) from pg_proc where proname = 'record_company_correction') as correction_function,
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'workspace_company_correction_reversals') as reversals_table,
  (select count(*) from pg_trigger where tgname = 'workspace_company_correction_reversals_guard_trg' and tgenabled = 'O') as reversals_guard,
  (select count(*) from pg_proc where proname = 'reverse_company_correction') as reversal_function,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'blockers' and column_name = 'programme_task_id') as blocker_activity_column,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'asset_tags' and column_name = 'programme_task_id') as tag_activity_column,
  (select count(*) from pg_indexes where indexname = 'asset_tags_programme_task_key') as one_tag_per_activity,
  (select count(*) from public.workspace_companies where source = 'copied') as copied_rows,
  (select count(*) from public.workspace_company_corrections) as correction_rows,
  (select count(*) from public.workspace_company_correction_reversals) as reversal_rows,
  (select count(*) from public.workspace_companies w join public.organisations o on o.id = w.org_id
     where o.name ilike '%ardmac%') as ardmac_rows,
  (select count(*) from public.keldra_environment where ref = 'fmeixgnxkcapxyhrjhvm') as keldra_prod_marker;

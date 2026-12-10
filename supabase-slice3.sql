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
-- who added them and when; org_config itself is left as it is.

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
  source         text not null default 'added' check (source in ('added', 'first_use', 'copied')),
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

-- Copy companies already added through the app (none on 10 Dec).
insert into public.workspace_companies (org_id, name, source, added_by_name, created_at)
select c.org_id, btrim(e->>'name'), 'copied', coalesce(nullif(e->>'addedBy', ''), 'Unknown'),
       coalesce((e->>'addedAt')::timestamptz, now())
  from public.org_config c
  cross join lateral jsonb_array_elements(case when jsonb_typeof(c.config->'companies') = 'array' then c.config->'companies' else '[]'::jsonb end) e
 where length(public.company_key(e->>'name')) > 0
on conflict (org_id, name_key) do nothing;

notify pgrst, 'reload schema';

-- Check row (section 1). Expect: companies_table 1, companies_guard 1, key_function 1, unique_key 1,
--   key_test true, copied_rows 0, ardmac_rows 0
select
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'workspace_companies') as companies_table,
  (select count(*) from pg_trigger where tgname = 'workspace_companies_guard_trg' and tgenabled = 'O') as companies_guard,
  (select count(*) from pg_proc where proname = 'company_key') as key_function,
  (select count(*) from pg_indexes where indexname = 'workspace_companies_org_key') as unique_key,
  (public.company_key('ACME Ducting Ltd.') = 'acme ducting' and public.company_key('Hart & Sons') = 'hart and sons'
     and public.company_key('Acme Duct') <> public.company_key('Acme Ducting')) as key_test,
  (select count(*) from public.workspace_companies where source = 'copied') as copied_rows,
  (select count(*) from public.workspace_companies w join public.organisations o on o.id = w.org_id
     where o.name ilike '%ardmac%') as ardmac_rows;

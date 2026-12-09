-- =============================================================================
-- Keldra — self-serve workspaces (2026-12-09)
-- Migration #26. Run once in the keldra-prod SQL editor. Safe to re-run.
--
--   1. projects.areas — the areas / assets a project's people pick from on the
--      phone (added in first-run setup or later).
--   2. make_inbound_alias(org, name) — gives a NEW workspace its own forwarding
--      address <alias>@reply.keldra.io from its company name, made unique.
--      Only sets an alias when the org has none; never changes an existing one.
--      Service role only.
--
-- Changes no existing rows: no alias is backfilled, Ardmac and MKE Energy are
-- untouched.
-- =============================================================================

begin;

-- 1. Areas / assets per project.
alter table public.projects
  add column if not exists areas text[] not null default '{}';

-- 2. Unique forwarding alias from a company name.
create or replace function public.make_inbound_alias(p_org_id uuid, p_name text)
returns text
language plpgsql security definer set search_path = public as $$
declare
  existing text;
  base     text;
  candidate text;
  n        int := 1;
  reserved text[] := array[
    'summary','invites','invite','noreply','no-reply','reply','postmaster','abuse',
    'admin','administrator','support','help','info','hello','security','bounce',
    'bounces','mailer-daemon','keldra','team','sales','billing','root','www','mail',
    'test','demo','unfiled','inbox'];
begin
  select inbound_alias into existing from public.organisations where id = p_org_id;
  if not found then
    raise exception 'No such organisation';
  end if;
  if existing is not null then
    return existing; -- never change an alias that's already in use
  end if;

  -- company name → lower-case letters, digits and single hyphens, max 24 chars
  base := lower(coalesce(p_name, ''));
  base := regexp_replace(base, '&', ' and ', 'g');
  base := regexp_replace(base, '\m(ltd|limited|plc|llp|llc|inc|uc|dac|clg|co)\M\.?', ' ', 'g');
  base := regexp_replace(base, '[^a-z0-9]+', '-', 'g');
  base := regexp_replace(base, '(^-+|-+$)', '', 'g');
  base := left(base, 24);
  base := regexp_replace(base, '-+$', '', 'g');
  if base is null or length(base) < 2 or base ~ '^task-' or base = 'task' then
    base := 'site';
  end if;

  loop
    candidate := case when n = 1 then base else base || '-' || n end;
    if not (candidate = any (reserved))
       and not exists (select 1 from public.organisations where inbound_alias = candidate) then
      begin
        update public.organisations
           set inbound_alias = candidate
         where id = p_org_id and inbound_alias is null;
        return candidate;
      exception when unique_violation then
        -- someone took it between the check and the update; try the next one
        null;
      end;
    end if;
    n := n + 1;
    if n > 500 then
      raise exception 'Could not find a free forwarding address';
    end if;
  end loop;
end $$;

revoke all on function public.make_inbound_alias(uuid, text) from public, anon, authenticated;

commit;

-- 3. SANITY — expect: areas column present, function present, and the
--    existing aliases unchanged (only MKE Energy -> mke).
select
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'projects' and column_name = 'areas') as areas_column,
  (select count(*) from pg_proc where proname = 'make_inbound_alias')                   as alias_function,
  (select string_agg(name || ' -> ' || inbound_alias, ', ')
     from public.organisations where inbound_alias is not null)                         as aliases;

-- =============================================================================
-- Keldra — close the invite-link superadmin hole (security fix, 2026-12-09)
-- Migration #25. Run once in the keldra-prod SQL editor. Safe to re-run.
--
-- Before: any signed-in org_admin could INSERT/UPDATE org_invite_links straight
-- through the Data API with role = 'superadmin' (the role column was free text
-- and the policies never checked it). Joining with that link granted it.
--
-- After:
--   1. role may only be field, viewer, manager or org_admin (CHECK constraint).
--   2. Clients (anon/authenticated) can no longer write invite links at all;
--      only the server (service role) creates and revokes them. Admins can
--      still LIST their own org's links (select policy unchanged).
--   3. claim_org_invite refuses any link whose role is outside that list.
-- Touches no rows except to stop if an existing link carries another role.
-- =============================================================================

begin;

-- 0. Stop if any existing link already holds a role outside the list, so
--    nothing is silently rewritten. (At time of writing: one Ardmac 'field' link.)
do $$
declare bad int;
begin
  select count(*) into bad from public.org_invite_links
   where role not in ('field','viewer','manager','org_admin');
  if bad > 0 then
    raise exception 'Stopped: % invite link(s) have a role outside field/viewer/manager/org_admin. Review them first.', bad;
  end if;
end $$;

-- 1. Only the four expected roles; no default (every insert names its role).
alter table public.org_invite_links alter column role drop default;
alter table public.org_invite_links drop constraint if exists org_invite_links_role_check;
alter table public.org_invite_links
  add constraint org_invite_links_role_check
  check (role in ('field','viewer','manager','org_admin'));

-- 2. Clients can read (RLS-scoped) but never write invite links.
revoke insert, update, delete, truncate on public.org_invite_links from anon, authenticated;
revoke all on public.org_invite_links from anon;
drop policy if exists invite_links_insert on public.org_invite_links;
drop policy if exists invite_links_update on public.org_invite_links;

-- 3. The claim refuses any unexpected role (belt and braces with the CHECK).
create or replace function public.claim_org_invite(p_token text)
returns table (org_id uuid, role text)
language plpgsql security definer set search_path = public as $$
declare claimed public.org_invite_links;
begin
  update public.org_invite_links l
     set use_count = l.use_count + 1
   where l.token = p_token
     and l.role in ('field','viewer','manager','org_admin')
     and (l.expires_at is null or l.expires_at > now())
     and (l.max_uses is null or l.use_count < l.max_uses)
  returning * into claimed;

  if claimed.id is null then
    return; -- invalid, expired, exhausted, or an unexpected role
  end if;

  org_id := claimed.org_id;
  role   := claimed.role;
  return next;
end $$;

commit;

-- 4. SANITY — expect: constraint present, client write grants 0, write
--    policies 0, and the existing links listed with their roles.
select
  (select count(*) from pg_constraint
    where conname = 'org_invite_links_role_check')                         as role_check,
  (select count(*) from information_schema.role_table_grants
    where table_schema = 'public' and table_name = 'org_invite_links'
      and grantee in ('anon','authenticated')
      and privilege_type in ('INSERT','UPDATE','DELETE'))                   as client_write_grants,
  (select count(*) from pg_policies
    where tablename = 'org_invite_links'
      and cmd in ('INSERT','UPDATE','DELETE','ALL'))                        as write_policies,
  (select string_agg(role || ' x' || n, ', ') from
     (select role, count(*) n from public.org_invite_links group by role) r) as links_by_role;

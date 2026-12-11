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

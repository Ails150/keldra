-- Programme import: use the programme's own baseline dates when the file has
-- them (e.g. "BL Project Start" / "BL Project Finish" in a P6 layout exported to
-- Excel). Replaces import_programme() from supabase-programme.sql; nothing else
-- changes and no rows are touched. Tasks still match by activity ID, so daily
-- progress is kept on re-import.
--
-- Without baseline columns (XER, PDF, simple Excel) the rule is unchanged: the
-- first import's dates are the baseline until a re-import is marked as the new
-- baseline.

begin;

create or replace function public.import_programme(
  p_org uuid, p_project uuid, p_payload jsonb, p_user uuid, p_user_name text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_import   uuid;
  v_reset    boolean := coalesce((p_payload->>'resetBaseline')::boolean, false);
  v_has_bl   boolean := coalesce((p_payload->>'hasBaseline')::boolean, false);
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
      "plannedStart" date, "plannedFinish" date, "baselineStart" date, "baselineFinish" date, "actualStart" date, "actualFinish" date,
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
      coalesce(s."baselineStart", s."plannedStart"), coalesce(s."baselineFinish", s."plannedFinish"),
      s."plannedStart", s."plannedFinish", s."actualStart", s."actualFinish",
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
      -- The file's own baseline columns win; otherwise the first import's dates
      -- stay the baseline until a re-import is marked as the new baseline.
      baseline_start  = case when v_has_bl or v_reset or pt.baseline_start  is null then excluded.baseline_start  else pt.baseline_start  end,
      baseline_finish = case when v_has_bl or v_reset or pt.baseline_finish is null then excluded.baseline_finish else pt.baseline_finish end,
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

revoke all on function public.import_programme(uuid, uuid, jsonb, uuid, text) from public, anon, authenticated;
grant execute on function public.import_programme(uuid, uuid, jsonb, uuid, text) to service_role;

commit;

notify pgrst, 'reload schema';

-- Check row: expect 1 and true.
select
  (select count(*) from pg_proc where proname = 'import_programme') as import_function,
  (select position('hasBaseline' in prosrc) > 0 from pg_proc where proname = 'import_programme') as reads_baseline;

-- =============================================================================
-- Keldra — match site summary events across summaries (2026-12-09)
-- Migration #27. Run once in the keldra-prod SQL editor. Safe to re-run.
--
--   1. site_events.source_ref — the source system's own reference for an event
--      (e.g. Scopey "D1B-E008"). A later summary that lists the same reference
--      is matched to the first one instead of creating a duplicate.
--   2. site_summaries.matched_count — how many events in a summary were
--      already known.
-- Adds two columns and an index. Changes no existing rows.
-- =============================================================================

begin;

alter table public.site_events    add column if not exists source_ref text;
alter table public.site_summaries add column if not exists matched_count int not null default 0;

create index if not exists site_events_org_ref_idx
  on public.site_events(org_id, source_ref) where source_ref is not null;

commit;

-- SANITY — expect 1, 1, 1.
select
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'site_events' and column_name = 'source_ref')        as source_ref_column,
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'site_summaries' and column_name = 'matched_count')  as matched_count_column,
  (select count(*) from pg_indexes where indexname = 'site_events_org_ref_idx')                          as ref_index;

-- Slice 1b (stage 2 phase A): set the accountable person and company on many
-- programme activities at once.
--
-- Adds two nullable columns to programme_task_owners. Changes no existing rows.
-- Bulk setting still writes ONE append-only row per activity (name, company,
-- who set it, when); these columns only tie the rows of one bulk action
-- together and say what was picked ("WBS group: Construction / COLO L2", or
-- "Filtered list: …"). A single-activity change leaves them empty.

alter table public.programme_task_owners
  add column if not exists batch_id    uuid,
  add column if not exists batch_label text;

create index if not exists programme_task_owners_batch_idx
  on public.programme_task_owners(batch_id) where batch_id is not null;

notify pgrst, 'reload schema';

-- Check row. Expect: batch_columns 2, guard_on 1, batched_rows 0
select
  (select count(*) from information_schema.columns
     where table_schema = 'public' and table_name = 'programme_task_owners'
       and column_name in ('batch_id', 'batch_label')) as batch_columns,
  (select count(*) from pg_trigger
     where tgname = 'programme_task_owners_guard_trg' and tgenabled = 'O') as guard_on,
  (select count(*) from public.programme_task_owners where batch_id is not null) as batched_rows;

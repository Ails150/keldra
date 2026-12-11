# Keldra migrations — canonical order

Keldra has no `supabase/migrations` directory: migrations are `supabase-*.sql`
files applied by hand in the Supabase SQL editor. This file is the ordered list,
because "run them in order" is otherwise unanswerable once there are two dozen.

**There is no `keldra-dev`** (never created; see docs/audit/REPORT.md), so
migrations run straight in `keldra-prod` (`fmeixgnxkcapxyhrjhvm`). All files are
idempotent and safe to re-run.

**Every SQL file starts with the keldra-prod guard** (`docs/sql-guard.sql`,
copied verbatim as the first statement). Run anywhere else, the whole script
stops with "WRONG PROJECT: this is not keldra-prod" before anything changes.
The release gate refuses a branch whose new or changed SQL files lack it. (Added
11 Dec 2026 after three migrations ran in the wrong project.)

Order below is the order the files were added to git, which matches their
dependency order. Where two files share a date, the dependency is noted.

| # | File | Creates / changes | Applied to prod? |
|---|------|-------------------|------------------|
| 1 | `supabase-org-model.sql` | `organisations`, `users`, org columns on `mer_field_events`, `auth_org_id()`, `is_superadmin()` | yes |
| 2 | `supabase-signup.sql` | `org_invite_links`, `auth_role()`, `claim_org_invite()` | yes |
| 3 | `supabase-email.sql` | `task_threads`, `task_emails`, `task_email_attachments`, `inbound_unmatched`, private bucket, `user_id_by_email()` | yes |
| 4 | `supabase-instances.sql` | `projects`, `tasks`, `gates`, `blockers`, `org_config`, `init_org_from_template()` | yes |
| 5 | `supabase-sequences.sql` | `task_sequences`, `sequence_audit`, `sequence` block on org_config | yes |
| 6 | `supabase-orgdata.sql` | `roster`, `blocker_events`, `task_assignments`, blocker state columns | yes |
| 7 | `supabase-health.sql` | `setup_health()` | yes |
| 8 | `supabase-field-rls.sql` | RLS + grants on `blockers` / `blocker_events` | yes |
| 9 | `supabase-notes.sql` | `task_notes` | yes |
| 10 | `supabase-summaries.sql` | `task_summaries` | yes |
| 11 | `supabase-contacts.sql` | `task_contacts` | **NO — see below** |
| 12 | `supabase-gate-signoffs.sql` | `gate_signoffs` + immutability trigger | yes |
| 13 | `supabase-milestones.sql` | `milestones` | yes |
| 14 | `supabase-sequences-cron.sql` | pg_cron tick, secrets held in **Vault** | needs verification |
| 15 | `supabase-blocker-visibility.sql` | per-blocker `visibility` + policy | yes |
| 16 | `supabase-signoff-trail.sql` | sign-off trail additions | yes |
| 17 | `supabase-asset-tags.sql` | `asset_tags` | yes |
| 18 | `supabase-asset-tag-foundation.sql` | `asset_tag_events` + append-only guard | yes |
| 19 | `supabase-harden-identity.sql` | **security C1 + M3** — revoke client writes on identity tables | yes |
| 20 | `supabase-blocker-events-guard.sql` | **security H2** — `blocker_events` append-only trigger | yes |
| 21 | `supabase-retire-anon-field.sql` | **security C2** — scope anon policies to org-less demo rows | yes |
| 22 | `supabase-harden-blocker-writes.sql` | **security M1** — revoke client INSERT on blockers/notes | yes |
| 23 | `supabase-data-protection.sql` | `consent_records`, `erasure_log`, 12-month email retention + cron | **not yet** |
| 24 | `supabase-site-inbox.sql` | `organisations.inbound_alias`, blocker owner/needed-by/type/photo fields, `site_summaries`, `site_events`, `inbound_unfiled`, `daily_summary_runs`, append-only `site_notes` + `blockers.source_note_id`; MKE Energy alias `mke`, owner emails + 7am summary OFF | see commit |
| 25 | `supabase-invite-hardening.sql` | **security** — invite links only field/viewer/manager/org_admin (CHECK), client write grants + insert/update policies removed, `claim_org_invite` refuses other roles | yes |
| 26 | `supabase-self-serve.sql` | `projects.areas`; `make_inbound_alias(org, name)` (service role only) gives each NEW self-serve workspace a unique forwarding address; no existing rows changed | yes |
| 27 | `supabase-scopey-refs.sql` | `site_events.source_ref` + index, `site_summaries.matched_count`: an event seen in an earlier summary (same Scopey reference) is matched, not duplicated | yes |
| 28 | `supabase-programme.sql` | programme import + daily progress: `projects.programme_settings`; `programme_imports`, `programme_calendars`, `programme_tasks`, `programme_links`, `task_progress` (append-only); `import_programme()` (service role only); no existing rows changed | yes |
| 29 | `supabase-programme-baseline.sql` | `import_programme()` uses the file's own baseline columns (e.g. P6 "BL Project Start/Finish") when present; replaces the function only, no rows changed | yes |
| 30 | `supabase-membership-history.sql` | `membership_events`: append-only history of who was added to which workspace, role, by whom, when; no existing rows changed | yes |
| 31 | `supabase-membership-events-v2.sql` | widens `membership_events.event` to: invited, accepted, added, role_changed, removed, suspended, reactivated, invite_cancelled, invite_link_created, invite_link_revoked, name_changed; no rows changed | yes |
| 32 | `supabase-slice1-owners-notes.sql` | `programme_task_owners` (append-only owner history per activity: name, company, optional email, set by, when) and `site_notes.task_id` (note on an activity); no rows changed | yes |
| 33 | `supabase-slice1b-bulk-owners.sql` | `programme_task_owners.batch_id` and `batch_label` (ties together the per-activity rows of one bulk owner change and says what was picked); no rows changed | yes |
| 34 | `supabase-slice2-quantities.sql` | `programme_task_plans` (append-only planned quantity and unit per activity, set on the phone, never touched by a re-import) and `task_progress.qty_done` (quantity done in the daily entry; `pct_complete` becomes optional, one of the two required); no rows changed | yes |
| 35 | `supabase-held-up.sql` | `held_up_records` (append-only "held us up" records: day, hours held up, men, activity, owner and company, who saved it), `blockers.kind` / `held_up_id` / `continues_held_up_id` with a lock on held-up blockers, `record_held_up()`, and `site_calendar_changes` (append-only site calendar history) with `set_site_calendar()`; no rows changed | yes |
| 36 | `supabase-slice3.sql` | Slice 3 (more sections added before release): `workspace_companies` (append-only company list, `company_key()` unique per workspace) `workspace_company_corrections` (append-only name corrections, `record_company_correction()`) and `workspace_company_correction_reversals` (append-only reversals with a required reason, `reverse_company_correction()`); copies companies from `org_config.config.companies`; safe to re-run | **not yet** |

Read-only checks, not migrations — run any time:

| File | What it reports |
|------|-----------------|
| `supabase-verify-cron-secret.sql` | whether the pg_cron tick holds its secret in Vault or in clear text |

## Known drift (7 September 2026)

**`supabase-contacts.sql` (#11) was never applied to keldra-prod.** `task_contacts`
returns PostgREST `PGRST205` — the table does not exist. Consequences:

- `GET /api/tasks/contacts` cannot work in production.
- `app/api/tasks/email/route.ts:115` upserts into `task_contacts`; that write fails.

This is what the absence of a dev project costs: a migration sat in the repo for
nearly three months looking applied. Apply it to dev, confirm the two call sites
work, then apply to prod.

## Verifying what is actually applied

`setup_health()` covers 15 tables and is exposed at `GET /api/health/setup`
(superadmin only). It does **not** cover every table — `task_contacts`,
`asset_tags`, `asset_tag_events`, `gate_signoffs`, `milestones`,
`consent_records` and `erasure_log` are outside it, which is why the drift above
went unnoticed. `node scripts/audit/inventory.mjs` counts every table and is the
faster check: a table that errors there is a table that does not exist.

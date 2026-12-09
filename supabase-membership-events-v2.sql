-- Membership history, part 2: the app records every invite, join, role change,
-- removal, suspension and name change in membership_events. This widens the
-- list of event types to match. No rows are changed; the existing rows keep
-- their events ('added', 'name_changed').

begin;

alter table public.membership_events drop constraint if exists membership_events_event_check;
alter table public.membership_events add constraint membership_events_event_check check (event in (
  'invited',              -- an invite email was sent (direct invite or invite link)
  'accepted',             -- an invited person set their password / signed in for the first time
  'added',                -- became a member (joined via link, signed up, or added by an admin)
  'role_changed',
  'removed',
  'suspended',
  'reactivated',
  'invite_cancelled',
  'invite_link_created',
  'invite_link_revoked',
  'name_changed'
));

commit;

notify pgrst, 'reload schema';

-- Check row: expect 11 and 2.
select
  (select array_length(regexp_split_to_array(
     (select pg_get_constraintdef(oid) from pg_constraint where conname = 'membership_events_event_check'),
     ''''), 1) / 2) as allowed_events,
  (select count(*) from public.membership_events) as rows_now;

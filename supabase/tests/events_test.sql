-- Phase 13: the events table (AI-ready foundations). What is logged, that it holds no names, who reads it,
-- retention, and the anonymised export. Run with: npx supabase test db
begin;
-- Step 12: the larger test data (tests/fixtures/test-data.ts), for this transaction only.
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(26);

create function pg_temp.act_as(person text) returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('sub', (select id from auth.users where email = person || '@flyt.test'), 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.as_runner() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

-- ── What is logged ──
select is((select count(distinct trip_id)::int from events where kind = 'trip_status'), (select count(*)::int from trips), 'every trip has its booking logged');

select pg_temp.act_as('rider-1');
select lives_ok($$select report_incident('other', 'Aline Mukamana left her phone, call +250 788 410 301', 'FLT-2401')$$, 'a rider reports an incident with names in the text');
select pg_temp.as_runner();
select is((select data from events where kind = 'incident_reported' order by id desc limit 1), '{"type": "other"}'::jsonb, '... the event keeps only the incident type');
select is((select count(*)::int from events where data::text ~* 'mukamana|\+250|@'), 0, 'no event holds a name, phone number or email');

select pg_temp.act_as('admin-1');
select lives_ok($$select review_document('driver', 'driver-11', 'criminal_record', 'approve')$$, 'a platform admin approves a document');
select pg_temp.as_runner();
select is((select data ->> 'review' from events where kind = 'document_reviewed' order by id desc limit 1), 'approved', '... and the review is logged');
select is((select firm_id from events where kind = 'document_reviewed' order by id desc limit 1), 'firm-2', '... under the driver''s firm');

select pg_temp.act_as('admin-1');
select lives_ok($$select set_driver_approval('driver-4', 'suspended')$$, 'a platform admin suspends a driver');
select pg_temp.as_runner();
select is((select data ->> 'approval' from events where kind = 'driver_approval' and driver_id = 'driver-4' order by id desc limit 1), 'suspended', '... and the approval change is logged');

update job_offers set expires_at = now() - interval '1 second' where id = 'offer-seed-FLT-2435';
select public.expire_offers();
select is((select count(*)::int from events where kind = 'offer_expired' and trip_id = 'FLT-2435'), 1, 'an expired offer is logged');
select is((select data ->> 'from' || '>' || (data ->> 'status') from events where kind = 'trip_status' and trip_id = 'FLT-2435' order by id desc limit 1), 'assigned>requested', '... and so is its trip going back to the queue');

-- ── Who reads events ──
select pg_temp.act_as('admin-1');
select is((select count(*)::int from events), (select count(*)::int from public.events_export('2000-01-01', '2100-01-01')), 'platform admins see every event');
select pg_temp.act_as('admin-2');
select ok((select count(*) from events) > 0 and not exists (select 1 from events where firm_id is distinct from 'firm-1'), 'a firm admin sees only their own firm''s events');
select pg_temp.act_as('rider-1');
select is((select count(*)::int from events), 0, 'riders see no events');
select pg_temp.act_as('driver-3');
select is((select count(*)::int from events), 0, 'drivers see no events');
select pg_temp.act_as('admin-1');
select throws_ok($$insert into events (kind) values ('trip_status')$$, '42501', null, 'nobody writes events directly');

-- ── Anonymised export ──
select pg_temp.act_as('admin-2');
select throws_ok($$select * from public.events_export('2000-01-01', '2100-01-01')$$, '42501', null, 'firm admins cannot export');
select pg_temp.act_as('admin-1');
select ok((select count(*) from public.events_export('2000-01-01', '2100-01-01')) > 40, 'a platform admin exports events');
select is((select count(*)::int from public.events_export('2000-01-01', '2100-01-01') x where x.rider in (select id from riders) or x.driver in (select id from drivers) or x.trip in (select id from trips)), 0, 'the export has codes, not rider, driver or trip ids');
select is((select count(distinct x.rider)::int from public.events_export('2000-01-01', '2100-01-01') x), (select count(distinct rider_id)::int from events), 'each rider gets one code, so patterns survive');
select throws_ok($$select * from public.events_export('2026-12-31', '2026-01-01')$$, 'P0001', 'Pick a start and an end day', 'an export needs a start before its end');
select throws_ok($$select key from app.export_key$$, '42501', null, 'nobody in the app can read the export key');

-- ── Retention: an Ops setting ──
select throws_ok($$select set_setting('events_keep_days', '20')$$, 'P0001', 'Keep events between 30 and 730 days', 'fewer than 30 days is refused');
select lives_ok($$select set_setting('events_keep_days', '30')$$, 'a platform admin keeps events 30 days');
select pg_temp.as_runner();
update events set at = now() - interval '31 days' where trip_id = 'FLT-2401';
select app.delete_old_events();
select is((select count(*)::int from events where trip_id = 'FLT-2401'), 0, 'events older than the setting are deleted');
select ok((select count(*) from events) > 0, '... newer ones stay');

select * from finish();
rollback;

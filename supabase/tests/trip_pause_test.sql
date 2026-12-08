-- Step 7 (approved 2026-12-07): the driver pauses and resumes a trip in progress. Run with: npx supabase test db
-- Same rules as tests/live-trip.test.ts. Seeded online drivers, by road km to Remera: driver-2 (firm-1, 0), driver-4 (firm-1, 5).
begin;
-- Step 12: the larger test data (tests/fixtures/test-data.ts), for this transaction only.
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(31);
update drivers set status = 'online' where id in ('driver-2', 'driver-4');
delete from driver_positions;
update job_offers set expires_at = now() - interval '1 second' where status = 'pending';
select public.expire_offers();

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
create function pg_temp.as_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('role', 'anon', true);
end $$;
create temp table t (name text primary key, id text, fare integer, token text, km numeric);
grant all on t to authenticated, anon;
create function pg_temp.trip(name text) returns text language sql as $$ select id from pg_temp.t where t.name = trip.name $$;

-- A trip with driver-2, started with its PIN.
create function pg_temp.started(name text) returns void language plpgsql as $$
declare
  tid text;
  o text;
  code text;
begin
  perform pg_temp.act_as('rider-20');
  select b.id into tid from create_booking('remera', 'kcc', 'private', 'momo', null, null) b;
  perform pg_temp.as_runner();
  select jo.id into o from job_offers jo where jo.trip_id = tid and jo.status = 'pending';
  perform pg_temp.act_as('driver-2');
  perform respond_offer(o, true);
  perform driver_arrived(tid);
  perform pg_temp.as_runner();
  select tp.pin into code from trip_pins tp where tp.trip_id = tid;
  perform pg_temp.act_as('driver-2');
  perform start_trip(tid, code);
  perform pg_temp.as_runner();
  insert into pg_temp.t (name, id, fare) values (started.name, tid, (select tr.fare from trips tr where tr.id = tid));
end $$;

select pg_temp.started('a');
select is((select status::text from trips where id = pg_temp.trip('a')), 'in_progress', 'the trip is in progress with driver-2');

-- ── Who can pause ──
select pg_temp.act_as('rider-20');
select throws_ok(format('select pause_trip(%L)', pg_temp.trip('a')), null, null, 'the customer cannot pause');
select pg_temp.act_as('driver-4');
select throws_ok(format('select pause_trip(%L)', pg_temp.trip('a')), null, null, 'another driver cannot pause');
select pg_temp.act_as('admin-1');
select throws_ok(format('select pause_trip(%L)', pg_temp.trip('a')), null, null, 'a platform admin cannot pause (only the trip''s driver)');
select pg_temp.as_anon();
select throws_ok(format('select pause_trip(%L)', pg_temp.trip('a')), '42501', null, 'signed out: refused');
select throws_ok(format('select resume_trip(%L)', pg_temp.trip('a')), '42501', null, 'signed out: resume refused');
select pg_temp.as_runner();

-- ── Pause and resume ──
select pg_temp.act_as('driver-2');
select lives_ok(format('select pause_trip(%L)', pg_temp.trip('a')), 'the trip''s driver pauses');
select pg_temp.as_runner();
select isnt((select paused_at from trips where id = pg_temp.trip('a')), null, '... paused_at is set');
select is((select count(*)::int from events where trip_id = pg_temp.trip('a') and kind = 'trip_paused'), 1, '... a trip_paused event is logged');
select pg_temp.act_as('driver-2');
select throws_ok(format('select pause_trip(%L)', pg_temp.trip('a')), 'P0001', 'This trip is already paused', 'cannot pause twice');
select pg_temp.as_runner();
-- The test runs in one transaction (now() does not move), so the pause is moved back 4 min 12 s.
update trips set paused_at = now() - interval '252 seconds' where id = pg_temp.trip('a');
select pg_temp.act_as('rider-20');
select is((select paused_at is not null from trips where id = pg_temp.trip('a')), true, 'the customer sees the trip paused');
select pg_temp.act_as('driver-2');
select lives_ok(format('select resume_trip(%L)', pg_temp.trip('a')), 'the driver resumes');
select pg_temp.as_runner();
select is((select paused_seconds from trips where id = pg_temp.trip('a')), 252, '... the 252 paused seconds are added');
select is((select paused_at from trips where id = pg_temp.trip('a')), null, '... and the pause ends');
select is((select (data->>'seconds')::int from events where trip_id = pg_temp.trip('a') and kind = 'trip_resumed'), 252, '... a trip_resumed event with the seconds');
select pg_temp.act_as('driver-2');
select throws_ok(format('select resume_trip(%L)', pg_temp.trip('a')), 'P0001', 'This trip is not paused', 'cannot resume a trip that is not paused');
select pg_temp.as_runner();
select is((select fare from trips where id = pg_temp.trip('a')), (select fare from t where name = 'a'), 'the fare does not change');

-- ── Only in progress ──
select throws_ok($$ update trips set paused_at = now() where id = (select id from trips where status = 'completed' limit 1) $$,
  '23514', null, 'the database refuses a paused trip that is not in progress');

-- ── Ending a paused trip folds the pause in ──
select pg_temp.act_as('driver-2');
select pause_trip(pg_temp.trip('a'));
select pg_temp.as_runner();
update trips set paused_at = now() - interval '120 seconds' where id = pg_temp.trip('a');

-- ── Long pause alert (15 minutes, once) ──
update trips set paused_at = now() - interval '14 minutes' where id = pg_temp.trip('a');
select app.alert_long_pauses();
select is((select count(*)::int from notifications where trip_id = pg_temp.trip('a') and type = 'trip_paused_long'), 0, 'no alert under 15 minutes');
update trips set paused_at = now() - interval '16 minutes' where id = pg_temp.trip('a');
select app.alert_long_pauses();
select app.alert_long_pauses();
select ok((select count(*)::int from notifications n join admins a on a.auth_user_id = n.auth_user_id
  where n.trip_id = pg_temp.trip('a') and n.type = 'trip_paused_long' and a.id = 'admin-1') = 1, 'over 15 minutes: platform admin alerted once');
select ok((select count(*)::int from notifications n join admins a on a.auth_user_id = n.auth_user_id
  where n.trip_id = pg_temp.trip('a') and n.type = 'trip_paused_long' and a.id = 'admin-2') = 1, '... and the trip''s firm admin');
select ok((select count(*)::int from notifications n join admins a on a.auth_user_id = n.auth_user_id
  where n.trip_id = pg_temp.trip('a') and n.type = 'trip_paused_long' and a.id in ('admin-3', 'admin-4')) = 0, '... not another firm''s admin or a company admin');
select ok((select count(*)::int from notifications n join riders r on r.auth_user_id = n.auth_user_id
  where n.trip_id = pg_temp.trip('a') and n.type = 'trip_paused_long') = 0, '... not the customer');

-- ── The share link: paused state and live position ──
select pg_temp.act_as('rider-20');
update t set token = create_trip_share(pg_temp.trip('a')) where name = 'a';
select pg_temp.as_runner();
insert into driver_positions (driver_id, lat, lng, speed_mps, at) values ('driver-2', -1.955, 30.10, 8.5, now());
update t set km = (select distance_km from trips where id = pg_temp.trip('a')) where name = 'a';
select pg_temp.as_anon();
select isnt((shared_trip((select token from t where name = 'a'))->>'pausedAt'), null, 'signed out, the share link shows the pause');
select is((shared_trip((select token from t where name = 'a'))->'position'->>'speedMps')::real, 8.5::real, '... and the car''s live position and speed');
select is((shared_trip((select token from t where name = 'a'))->>'distanceKm')::numeric, (select km from t where name = 'a'), '... and the trip''s km (Step 19)');
select pg_temp.as_runner();
update driver_positions set at = now() - interval '3 minutes' where driver_id = 'driver-2';
select pg_temp.as_anon();
select isnt(shared_trip((select token from t where name = 'a'))->'position', 'null'::jsonb, '... a 3-minute-old position is still shown (as an estimate, Step 19)');
select pg_temp.as_runner();
update driver_positions set at = now() - interval '11 minutes' where driver_id = 'driver-2';
select pg_temp.as_anon();
select is(shared_trip((select token from t where name = 'a'))->'position', 'null'::jsonb, '... but not a position older than 10 minutes');
select pg_temp.as_runner();

-- End while paused (the last pause was moved back 16 minutes).
select pg_temp.act_as('driver-2');
select lives_ok(format('select end_trip(%L)', pg_temp.trip('a')), 'the driver can end a paused trip');
select pg_temp.as_runner();
select is((select paused_seconds from trips where id = pg_temp.trip('a')), 252 + 960, '... the last pause is added to the total');
select is((select (data->>'endedWith') from events where trip_id = pg_temp.trip('a') and kind = 'trip_resumed' order by at desc, id desc limit 1), 'completed', '... with a trip_resumed event that says how it ended');

select * from finish();
rollback;

-- Step 6 (approved 2026-12-07): offer time and tries as Ops settings, offers end on the server, drivers not seen for
-- 2 minutes get no automatic offers, the Ops switch to set them offline, Ops cancels tell the customer, busy areas.
-- Seeded drivers start offline; driver-2 (remera), driver-4 (kacyiru), driver-8, driver-10 go online here.
begin;
-- Step 12: the larger test data (tests/fixtures/test-data.ts), for this transaction only.
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(33);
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
create function pg_temp.book(rider text) returns text language plpgsql as $$
declare id text;
begin
  perform pg_temp.act_as(rider);
  select b.id into id from create_booking('remera', 'kcc', 'private', 'momo', null, null) b;
  perform pg_temp.as_runner();
  return id;
end $$;
create function pg_temp.offer(trip text) returns job_offers language sql as $$ select * from job_offers where trip_id = trip and status = 'pending' $$;
create temp table t (name text primary key, id text);
grant all on t to authenticated;

-- ── Settings ──
select is((select value::text from app_settings where key = 'offer_seconds'), '160', 'offer time is 160 seconds by default');
select is((select value::text from app_settings where key = 'auto_offer_max_tries'), '5', 'most tries is 5 by default');
select is((select value::text from app_settings where key = 'offline_when_unseen'), 'false', 'the "set offline when not seen" switch is off by default');
select is((select status::text from drivers where id = 'driver-2'), 'offline', 'seeded drivers who are not on a trip start offline');

-- ── Seen: going online, GPS and the heartbeat ──
update drivers set status = 'online' where id in ('driver-2', 'driver-4', 'driver-8', 'driver-10');
select ok(app.seen_recently('driver-2'), 'going online counts as seen');
update driver_seen set at = now() - interval '3 minutes' where driver_id = 'driver-2';
select ok(not app.seen_recently('driver-2'), 'not seen for 3 minutes');
select pg_temp.act_as('driver-2');
select lives_ok($$ select driver_heartbeat() $$, 'the driver app says it is open');
select pg_temp.as_runner();
select ok(app.seen_recently('driver-2'), '... and counts as seen again');
select pg_temp.act_as('rider-20');
select throws_ok($$ select driver_heartbeat() $$, 'P0001', 'Sign in first', 'only a driver can send the heartbeat');
select is((select count(*)::int from driver_seen), 0, 'customers cannot read when drivers were seen');
select pg_temp.as_runner();

-- ── The offer lasts the offer time; the driver's notice says how long ──
insert into t select 'a', pg_temp.book('rider-20');
select is((pg_temp.offer((select id from t where name = 'a'))).driver_id, 'driver-2', 'the nearest seen driver gets the offer');
select is((pg_temp.offer((select id from t where name = 'a'))).expires_at, now() + interval '160 seconds', '... for 2:40');
select is((select body from notifications where type = 'offer_new' and trip_id = (select id from t where name = 'a')), 'You have 2:40 to accept.', '... and is told how long');
select pg_temp.act_as('rider-20');
select is(offer_ends_at((select id from t where name = 'a')), now() + interval '160 seconds', 'the customer''s countdown reads the server''s end time');
select pg_temp.as_runner();
select pg_temp.act_as('rider-19');
select is(offer_ends_at((select id from t where name = 'a')), null, '... nobody else''s');
select pg_temp.as_runner();

-- ── The offer ends on the server with no page open; the next driver gets it ──
update job_offers set expires_at = now() - interval '1 second' where trip_id = (select id from t where name = 'a') and status = 'pending';
select app.run_auto_offers();
select is((select driver_id from trips where id = (select id from t where name = 'a')), 'driver-4', 'the 5-second job ends the offer and asks the next driver');

-- ── Not seen for 2 minutes: no automatic offer ──
update driver_seen set at = now() - interval '3 minutes' where driver_id = 'driver-2';
insert into t select 'b', pg_temp.book('rider-19');
select isnt((select driver_id from trips where id = (select id from t where name = 'b')), 'driver-2', 'a driver not seen for 2 minutes is skipped (the offer reaches someone who is there)');
select is((select status::text from drivers where id = 'driver-2'), 'online', '... and stays online while the switch is off');

-- ── Ops settings: platform admins only, checked, audited ──
select pg_temp.act_as('admin-2');
select throws_ok($$ select set_setting('offer_seconds', '60') $$, '42501', null, 'a firm admin cannot change the offer time');
select throws_ok($$ select set_setting('offline_when_unseen', 'true') $$, '42501', null, '... nor the offline switch');
select pg_temp.as_runner();
select pg_temp.act_as('admin-1');
select throws_ok($$ select set_setting('offer_seconds', '10') $$, 'P0001', 'Offer time is 20 to 600 seconds', 'offer time is checked');
select throws_ok($$ select set_setting('auto_offer_max_tries', '0') $$, 'P0001', 'Tries are 1 to 20', 'most tries is checked');
select lives_ok($$ select set_setting('offer_seconds', '60') $$, 'a platform admin sets the offer time');
select lives_ok($$ select set_setting('offline_when_unseen', 'true') $$, '... and turns the offline switch on');
select pg_temp.as_runner();
select ok(exists (select 1 from audit_log where entity = 'app_settings' and entity_id = 'offline_when_unseen' and actor_name = 'Ange Uwimana'), 'the switch change is in the audit log, with who');

-- ── Switch on: unseen drivers go offline, audited; drivers on a trip stay ──
select app.run_auto_offers();
select is((select status::text from drivers where id = 'driver-2'), 'offline', 'switch on: the unseen driver goes offline');
select ok(exists (select 1 from audit_log where entity = 'drivers' and entity_id = 'driver-2' and changes->>'reason' = 'Not seen for 2 minutes'), '... written to the audit log');
select is((select status::text from drivers where id = 'driver-1'), 'on_trip', 'a driver on a trip is never set offline');
insert into t select 'c', pg_temp.book('rider-18');
select is((pg_temp.offer((select id from t where name = 'c'))).expires_at, now() + interval '60 seconds', 'a new offer lasts the new offer time');

-- ── Ops cancels a searching trip: the customer is told why ──
select pg_temp.act_as('admin-1');
select lives_ok($$ select cancel_trip((select id from t where name = 'c'), 'Customer called to cancel') $$, 'a platform admin cancels a searching trip');
select pg_temp.as_runner();
select is((select body from notifications where type = 'trip_cancelled_by_ops' and trip_id = (select id from t where name = 'c') and auth_user_id = (select auth_user_id from riders where id = 'rider-18')),
  'Flyt Operations cancelled trip ' || (select id from t where name = 'c') || ': Customer called to cancel', '... and the customer is told why');
select ok(exists (select 1 from events where trip_id = (select id from t where name = 'c') and kind = 'trip_status' and data->>'status' = 'cancelled_by_rider'), '... with an event');

-- ── Busy areas: what this driver could be offered now; the rest say why ──
select pg_temp.act_as('admin-1');
select stop_auto_offer((select id from t where name = 'b'));
select pg_temp.as_runner();
update trips set status = 'requested', driver_id = null, car_id = null where id = (select id from t where name = 'b');
select pg_temp.act_as('driver-8');
select is((select reason from busy_areas() where zone = 'remera'), 'dispatch_only', 'busy areas: a trip Ops took over is "Dispatch only" for drivers');
select pg_temp.as_runner();

select * from finish();
rollback;

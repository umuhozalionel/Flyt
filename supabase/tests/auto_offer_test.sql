-- Automatic offers and driver tips (approved 2026-11-20). Run with: npx supabase test db
-- Seeded online drivers, by road km to Remera: driver-2 (firm-1, 0), driver-4 (firm-1, 5), driver-1 (firm-1, 7, 4.9 stars),
-- driver-10 (firm-2, 7, 4.8 stars), driver-8 (firm-2, 8.5).
begin;
-- Step 12: the larger test data (tests/fixtures/test-data.ts), for this transaction only.
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(43);
-- Step 6: seeded drivers start offline; these four go online (which also marks their app as seen).
update drivers set status = 'online' where id in ('driver-2', 'driver-4', 'driver-8', 'driver-10');
-- These checks were written for 3 tries; Step 6 makes it an Ops setting (default 5, tested in offer_timing_test.sql).
update app_settings set value = '3' where key = 'auto_offer_max_tries';
-- Zone km only (seeded GPS positions are fresh for 2 minutes after a reset), so the order below is fixed.
delete from driver_positions;
-- The seeded offer (FLT-2435) runs out, as it does 2:40 after a reset, so its driver is free.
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
create function pg_temp.book(rider text, pickup text default 'remera', dropoff text default 'kcc', at timestamptz default null) returns text language plpgsql as $$
declare id text;
begin
  perform pg_temp.act_as(rider);
  select b.id into id from create_booking(pickup, dropoff, 'private', 'momo', null, at) b;
  perform pg_temp.as_runner();
  return id;
end $$;
create function pg_temp.offer(trip text) returns text language sql as $$ select id from job_offers where trip_id = trip and status = 'pending' $$;
create function pg_temp.respond(driver text, trip text, accept boolean) returns void language plpgsql as $$
declare o text := pg_temp.offer(trip);
begin
  perform pg_temp.act_as(driver);
  perform respond_offer(o, accept);
  perform pg_temp.as_runner();
end $$;
create temp table t (name text primary key, id text);
grant all on t to authenticated;

-- ── The first offer goes to the nearest driver, straight away ──
insert into t select 'a', pg_temp.book('rider-20');
select is((select status::text from trips where id = (select id from t where name = 'a')), 'assigned', 'a "now" booking is offered straight away');
select is((select driver_id from trips where id = (select id from t where name = 'a')), 'driver-2', '... to the nearest driver (0 km)');
select is((select auto_offer_tries from trips where id = (select id from t where name = 'a')), 1, '... as try 1');
select ok((select auto and expires_at = now() + interval '160 seconds' from job_offers where id = pg_temp.offer((select id from t where name = 'a'))), '... a 160-second automatic offer (Step 6 default)');
select ok(exists (select 1 from notifications where type = 'offer_new' and trip_id = (select id from t where name = 'a') and auth_user_id = (select auth_user_id from drivers where id = 'driver-2')), '... and the driver is notified');

-- ── Declined: the next driver ──
select pg_temp.respond('driver-2', (select id from t where name = 'a'), false);
select is((select driver_id from trips where id = (select id from t where name = 'a')), 'driver-4', 'declined: the next nearest driver gets it');
select is((select status::text from drivers where id = 'driver-2'), 'online', '... the driver who declined is free again');

-- ── Expired: the next driver ──
update job_offers set expires_at = now() - interval '1 second' where id = pg_temp.offer((select id from t where name = 'a'));
select public.expire_offers();
select is((select driver_id from trips where id = (select id from t where name = 'a')), 'driver-1', 'expired: the next driver (7 km, 4.9 stars before 4.8)');
select is((select auto_offer_tries from trips where id = (select id from t where name = 'a')), 3, '... try 3');

-- ── After 3 tries: the Ops queue ──
select pg_temp.respond('driver-1', (select id from t where name = 'a'), false);
select is((select status::text from trips where id = (select id from t where name = 'a')), 'requested', 'after 3 tries the trip waits in the queue');
select is((select driver_id from trips where id = (select id from t where name = 'a')), null, '... with no driver');
select is((select auto_offer_ended from trips where id = (select id from t where name = 'a')), 'tries', '... marked: no driver took it');
select ok(exists (select 1 from notifications where trip_id = (select id from t where name = 'a') and title = 'Needs a driver' and auth_user_id = (select auth_user_id from admins where id = 'admin-1')), '... and platform admins are told');
select app.run_auto_offers();
select is((select count(*)::int from job_offers where trip_id = (select id from t where name = 'a')), 3, '... no fourth automatic offer');
select is((select count(distinct driver_id)::int from job_offers where trip_id = (select id from t where name = 'a')), 3, 'nobody got the same trip twice');

-- ── Accepting ──
insert into t select 'b', pg_temp.book('rider-19');
select pg_temp.respond('driver-2', (select id from t where name = 'b'), true);
select is((select status::text from trips where id = (select id from t where name = 'b')), 'driver_arriving', 'the driver accepts an automatic offer');
select pg_temp.as_runner();
update trips set status = 'cancelled_by_rider', cancelled_at = now() where id = (select id from t where name = 'b');
update drivers set status = 'online' where id = 'driver-2';
update cars set availability = 'available' where id = (select car_id from drivers where id = 'driver-2');

-- ── Preferences, heading home, favourites ──
insert into driver_preferences (driver_id, ride_types) values ('driver-2', '{airport}') on conflict (driver_id) do update set ride_types = excluded.ride_types;
insert into t select 'c', pg_temp.book('rider-18');
select is((select driver_id from trips where id = (select id from t where name = 'c')), 'driver-4', 'a driver who does not take this ride type is skipped');
update driver_preferences set ride_types = '{private,airport}', heading_home_zone = 'airport', heading_home_until = now() + interval '2 hours' where driver_id = 'driver-2';
select pg_temp.respond('driver-4', (select id from t where name = 'c'), false);
select isnt((select driver_id from trips where id = (select id from t where name = 'c')), 'driver-2', 'a driver heading home elsewhere is skipped');
delete from driver_preferences where driver_id = 'driver-2';
update trips set status = 'cancelled_by_rider', cancelled_at = now(), driver_id = null where id = (select id from t where name = 'c');
update drivers set status = 'online' where status = 'on_trip' and id in ('driver-1', 'driver-4', 'driver-10');
update cars set availability = 'available' where id in (select car_id from drivers where id in ('driver-1', 'driver-4', 'driver-10'));
update job_offers set status = 'expired' where status = 'pending';

-- driver-4's GPS puts them about 1 km from Remera: within 2 km of the nearest, so the rider's favourite goes first.
insert into favourite_drivers (rider_id, driver_id) values ('rider-17', 'driver-4');
insert into driver_positions (driver_id, lat, lng) values ('driver-4', -1.9620, 30.1080) on conflict (driver_id) do update set lat = excluded.lat, lng = excluded.lng, at = now();
insert into t select 'd', pg_temp.book('rider-17');
select is((select driver_id from trips where id = (select id from t where name = 'd')), 'driver-4', 'a favourite within 2 km of the nearest goes first');
select pg_temp.respond('driver-4', (select id from t where name = 'd'), false);
delete from driver_positions where driver_id = 'driver-4';
insert into t select 'e', pg_temp.book('rider-17', 'kacyiru', 'kcc');
select is((select driver_id from trips where id = (select id from t where name = 'e')), 'driver-4', 'same zone: 0 km');
select pg_temp.respond('driver-4', (select id from t where name = 'e'), false);
select isnt((select driver_id from trips where id = (select id from t where name = 'd')), null, 'the trip the favourite declined went to someone else');
update trips set status = 'cancelled_by_rider', cancelled_at = now(), driver_id = null where id in (select id from t where name in ('d', 'e'));
update drivers set status = 'online' where status = 'on_trip';
update cars set availability = 'available' where availability = 'in_use';
update job_offers set status = 'expired' where status = 'pending';

-- ── Scheduled rides go through Dispatch ──
insert into t select 'f', pg_temp.book('rider-16', 'remera', 'kcc', now() + interval '1 day');
select is((select status::text from trips where id = (select id from t where name = 'f')), 'scheduled', 'a scheduled ride waits for Dispatch');
select is((select count(*)::int from job_offers where trip_id = (select id from t where name = 'f')), 0, '... with no automatic offer');

-- ── Switches ──
update firms set auto_offer = false where id = 'firm-1';
insert into t select 'g', pg_temp.book('rider-15');
select is((select d.firm_id from trips x join drivers d on d.id = x.driver_id where x.id = (select id from t where name = 'g')), 'firm-2', 'a firm switched off gets no automatic offers');
update firms set auto_offer = true where id = 'firm-1';
update app_settings set value = 'false' where key = 'auto_offer_enabled';
insert into t select 'h', pg_temp.book('rider-14');
select is((select status::text from trips where id = (select id from t where name = 'h')), 'requested', 'switched off globally: bookings wait in the queue');
select app.run_auto_offers();
select is((select count(*)::int from job_offers where trip_id = (select id from t where name = 'h')), 0, '... and the 5-second job leaves them');
update app_settings set value = 'true' where key = 'auto_offer_enabled';
select app.run_auto_offers();
select is((select status::text from trips where id = (select id from t where name = 'h')), 'assigned', 'switched back on: the 5-second job offers the waiting trip');

select pg_temp.act_as('admin-2');
select throws_ok($$select set_firm_auto_offer('firm-1', false)$$, '42501', null, 'firm admins cannot switch a firm off');
select throws_ok($$select stop_auto_offer('FLT-2436')$$, '42501', null, 'firm admins cannot take a trip over');
select throws_ok($$select set_setting('auto_offer_enabled', 'false')$$, '42501', null, 'firm admins cannot switch it off globally');
select pg_temp.act_as('admin-1');
select throws_ok($$select set_setting('auto_offer_enabled', '"yes"')$$, 'P0001', 'Automatic offers are on or off', 'the global switch is on or off');
select is((select auto_offer from set_firm_auto_offer('firm-2', false)), false, 'a platform admin switches a firm off');
select set_firm_auto_offer('firm-2', true);

-- ── Ops takes over ──
select is((select auto_offer_ended from stop_auto_offer((select id from t where name = 'h'))), 'ops', 'a platform admin takes a trip over');
select pg_temp.as_runner();
select pg_temp.respond((select driver_id from trips where id = (select id from t where name = 'h')), (select id from t where name = 'h'), false);
select is((select status::text from trips where id = (select id from t where name = 'h')), 'requested', '... a decline then leaves it in the queue');
insert into t select 'i', pg_temp.book('rider-13');
select pg_temp.respond((select driver_id from trips where id = (select id from t where name = 'i')), (select id from t where name = 'i'), false);
update job_offers set status = 'expired' where trip_id = (select id from t where name = 'i') and status = 'pending';
update drivers set status = 'online' where status = 'on_trip';
update cars set availability = 'available' where availability = 'in_use';
update trips set status = 'requested', driver_id = null, car_id = null where id = (select id from t where name = 'i');
select pg_temp.act_as('admin-1');
select lives_ok($$select assign_driver((select id from t where name = 'i'), 'driver-8')$$, 'Ops assigns by hand');
select is((select auto_offer_ended from trips where id = (select id from t where name = 'i')), 'ops', '... which stops automatic offers for that trip');

select pg_temp.as_runner();
select is((select schedule from cron.job where jobname = 'flyt-auto-offers'), '5 seconds', 'offers are checked every 5 seconds');

-- ── Tips: received, and who reads them ──
insert into tips (trip_id, rider_id, driver_id, amount) values ('FLT-2400', 'rider-2', 'driver-2', 1500);
select pg_temp.act_as('driver-1');
select is((select count(*)::int from tips), 0, 'a driver sees only their own tips');
select throws_ok($$select mark_tip_received((select id from tips limit 1))$$, 'P0001', 'Tip not found', '... and cannot mark another driver''s');
select pg_temp.act_as('driver-2');
select ok((select driver_received_at is not null from mark_tip_received((select id from tips where trip_id = 'FLT-2400'))), 'the driver marks a tip received');
select pg_temp.act_as('admin-2');
select is((select amount from tips where trip_id = 'FLT-2400'), 1500, 'the firm admin sees their driver''s tip');
select pg_temp.act_as('admin-3');
select is((select count(*)::int from tips where trip_id = 'FLT-2400'), 0, 'another firm''s admin does not');
select throws_ok($$update tips set amount = 1 where trip_id = 'FLT-2400'$$, '42501', null, 'admins only read tips');

select * from finish();
rollback;

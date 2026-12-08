-- Phase 10: live driver GPS. Who sees a position, offline drivers hidden, route points, 30-day delete, road factor.
-- Run with: npx supabase test db
begin;
-- Step 12: the larger test data (tests/fixtures/test-data.ts), for this transaction only.
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(28);
-- Step 6: seeded drivers start offline; these four go online (which also marks their app as seen).
update drivers set status = 'online' where id in ('driver-2', 'driver-4', 'driver-8', 'driver-10');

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

-- Seed: driver-4 (firm-1) online at kacyiru, driver-11 (firm-2) offline, driver-5 (firm-1) on trip FLT-2431
-- for rider-14 (in progress), driver-7 (firm-2) on trip FLT-2434 for rider-17. admin-2 is firm-1's admin.

-- ── Sending a position ──
select pg_temp.act_as('driver-11');
select throws_ok($$select report_position(-1.95, 30.06)$$, 'P0001', 'Go online to share your location', 'an offline driver cannot share a position');
select pg_temp.act_as('driver-4');
select throws_ok($$select report_position(48.85, 2.35)$$, 'P0001', 'This location is outside Rwanda', 'a position outside Rwanda is refused');
-- City centre's map position.
select lives_ok($$select report_position(-1.9441, 30.0619, 12, 90, 8)$$, 'an online driver shares their position');
select is((select lat || ',' || lng from driver_positions where driver_id = 'driver-4'), '-1.9441,30.0619', 'the driver sees their own last position');
select lives_ok($$select report_position(-1.95, 30.07)$$, 'a second reading within 5 seconds is accepted');
select is((select lat from driver_positions where driver_id = 'driver-4'), -1.9441::double precision, '... but ignored, so the phone cannot flood the database');
select is((select count(*)::int from trip_route_points), 0, 'no route points while not on a trip');
select throws_ok($$insert into driver_positions (driver_id, lat, lng) values ('driver-2', -1.95, 30.06)$$, '42501', null, 'nobody writes positions directly');

select pg_temp.act_as('driver-5');
select lives_ok($$select report_position(-1.96, 30.10)$$, 'a driver on a trip shares their position');
select pg_temp.act_as('driver-7');
select lives_ok($$select report_position(-1.95, 30.09)$$, 'a driver of another firm on a trip shares theirs');
select pg_temp.as_runner();
select is((select count(*)::int from trip_route_points where trip_id = 'FLT-2431'), 1, 'a position on a trip also becomes a route point of that trip');

-- ── Who sees what ──
select pg_temp.act_as('admin-1');
select is((select count(*)::int from driver_positions), 3, 'platform admins see every online driver');
select is((select count(*)::int from trip_route_points), 2, 'platform admins see route points');
select pg_temp.act_as('admin-2');
select is((select array_agg(driver_id order by driver_id) from driver_positions), array['driver-4', 'driver-5'], 'a firm admin sees only their own drivers');
select is((select count(*)::int from trip_route_points), 1, 'a firm admin sees route points of their firm''s trips only');
select pg_temp.act_as('rider-14');
select is((select array_agg(driver_id) from driver_positions), array['driver-5'], 'a rider sees only the driver of their own active trip');
select is((select count(*)::int from trip_route_points), 0, 'riders never read route points');
select pg_temp.act_as('rider-1');
select is((select count(*)::int from driver_positions), 0, 'a rider with no active trip sees no driver');
select pg_temp.act_as('driver-2');
select is((select count(*)::int from driver_positions), 0, 'a driver does not see other drivers');

-- ── Going offline ──
select pg_temp.act_as('driver-4');
select lives_ok($$select set_driver_presence('offline')$$, 'the driver goes offline');
select pg_temp.act_as('admin-1');
select ok(not exists (select 1 from driver_positions where driver_id = 'driver-4'), 'going offline deletes the last position, so nobody sees an offline driver');

-- ── Road factor: an Ops setting ──
select throws_ok($$select set_setting('gps_road_factor', '2.5')$$, 'P0001', 'The road factor must be between 1.0 and 2.0', 'a road factor above 2.0 is refused');
select pg_temp.act_as('admin-2');
select throws_ok($$select set_setting('gps_road_factor', '1.5')$$, '42501', null, 'firm admins cannot change the road factor');

-- City centre to Remera: straight 5.85 km. x 1.3 = 7.6 km; x 1.5 = 8.8 km (worked out by hand).
select pg_temp.as_runner();
update drivers set status = 'online' where id = 'driver-4';
insert into driver_positions (driver_id, lat, lng) values ('driver-4', -1.9441, 30.0619);
select is(app.driver_km_to('driver-4', 'remera'), 7.6, 'with fresh GPS: straight km x 1.3');
select pg_temp.act_as('admin-1');
select lives_ok($$select set_setting('gps_road_factor', '1.5')$$, 'a platform admin changes the road factor');
select pg_temp.as_runner();
select is(app.driver_km_to('driver-4', 'remera'), 8.8, 'the new factor is used at once');
update driver_positions set at = now() - interval '3 minutes' where driver_id = 'driver-4';
select is(app.driver_km_to('driver-4', 'remera'), (select km from place_distances where (from_place, to_place) in (('kacyiru', 'remera'), ('remera', 'kacyiru'))), 'a position older than 2 minutes falls back to the zone table');

-- ── 30-day delete ──
update trip_route_points set at = now() - interval '31 days' where trip_id = 'FLT-2431';
select app.delete_old_gps();
select is((select count(*)::int from trip_route_points where trip_id = 'FLT-2431'), 0, 'route points older than 30 days are deleted');

select * from finish();
rollback;

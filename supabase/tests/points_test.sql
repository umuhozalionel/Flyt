-- Step 4: pickup and drop-off anywhere in Rwanda. The border, booking a picked point, the fare fixed at booking,
-- the database refusing points outside Rwanda, distances to the real pickup, GPS on the border.
-- Run with: npx supabase test db
begin;
-- Step 12: the larger test data (tests/fixtures/test-data.ts), for this transaction only.
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(25);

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

-- ── The border ──
select ok(app.in_rwanda(-1.9441, 30.0619), 'Kigali is inside Rwanda');
select ok(app.in_rwanda(-1.702, 29.2564), 'Rubavu (Gisenyi) is inside');
select ok(app.in_rwanda(-2.4846, 28.9075), 'Rusizi (Kamembe) is inside');
select ok(not app.in_rwanda(-1.6792, 29.2228), 'Goma (DRC), next to Rubavu, is outside');
select ok(not app.in_rwanda(-1.2856, 29.685), 'Kisoro (Uganda) is outside');
select ok(not app.in_rwanda(-2.5847, 30.0959), 'Kirundo (Burundi) is outside');
select ok(not app.in_rwanda(-2.47, 30.65), 'Ngara (Tanzania) is outside');
select ok(not app.in_rwanda(null, 30.06), 'no point is not inside');

-- ── Booking a picked point ──
select pg_temp.act_as('rider-20');
select lives_ok($$select create_booking_at(-1.953, 30.092, '  KG 7 Ave, Kimihurura ', -1.92, 30.07, 'Near Gisozi', 'private', 'momo')$$, 'a customer books between two picked points');
select pg_temp.as_runner();
select set_config('test.trip', (select id from trips where rider_id = 'rider-20' and pickup_lat is not null order by created_at desc limit 1), true);
select is((select pickup || '>' || dropoff from trips where id = current_setting('test.trip')), 'kimihurura>gisozi', 'the trip keeps the nearest places too');
select is((select pickup_address from trips where id = current_setting('test.trip')), 'KG 7 Ave, Kimihurura', 'the address is kept, trimmed');
select is((select distance_km from trips where id = current_setting('test.trip')), 5.7::numeric, 'distance = straight km x 1.3, to one decimal');
select is((select fare from trips where id = current_setting('test.trip')),
  (select distance_fare(5.7, first_km, per_km) from pricing_plans where is_active), 'the fare comes from the plan and the point distance');
update app_settings set value = '1.5' where key = 'gps_road_factor';
select is((select fare from trips where id = current_setting('test.trip')),
  (select distance_fare(5.7, first_km, per_km) from pricing_plans where is_active), 'changing the road factor later does not change a booked fare');
select is((public.fare_quote_at('private', -1.953, 30.092, -1.92, 30.07)->>'distanceKm')::numeric, round(app.straight_km(-1.953, 30.092, -1.92, 30.07) * 1.5, 1), 'new quotes use the new road factor');
update app_settings set value = '1.3' where key = 'gps_road_factor';

select pg_temp.act_as('rider-20');
select throws_ok($$select create_booking_at(-1.6792, 29.2228, 'Goma', -1.9441, 30.0619, null, 'private', 'momo')$$, 'P0001', 'Flyt works only inside Rwanda', 'a pickup outside Rwanda is refused');
select throws_ok($$select create_booking_at(-1.9441, 30.0619, null, -1.2856, 29.685, null, 'private', 'momo')$$, 'P0001', 'Flyt works only inside Rwanda', 'a drop-off outside Rwanda is refused');
select throws_ok($$select create_booking_at(-1.9441, 30.0619, null, -1.9442, 30.0619, null, 'private', 'momo')$$, 'P0001', 'Choose different pickup and drop-off places', 'two points a few metres apart are not a ride');
select pg_temp.as_runner();
select throws_ok($$update trips set pickup_lat = -1.6792, pickup_lng = 29.2228 where id = current_setting('test.trip')$$, '23514', null, 'the table itself refuses a point outside Rwanda');
select throws_ok($$update trips set pickup_lng = null where id = current_setting('test.trip')$$, '23514', null, 'a point needs both lat and lng');

-- ── Step 6b: road factor, quotes and pickup times need a signed-in person ──
set local role anon;
select throws_ok($$select public.road_factor()$$, '42501', null, 'signed out: the road factor is refused');
reset role;
select pg_temp.act_as('rider-20');
select is(public.road_factor(), 1.3::numeric, 'a signed-in customer reads the road factor, for price previews');
select is((public.quote_trip_at('private', -1.953, 30.092, -1.92, 30.07)->>'pickupPlace'), 'kimihurura', 'a quote between points works for a signed-in customer');
select is(public.pickup_etas_at(-1.6792, 29.2228, array['private']::trip_type[]), '{}'::jsonb, 'no pickup times outside Rwanda');

-- ── Drivers measure from the real pickup ──
select pg_temp.as_runner();
select is(app.driver_km_to_point('driver-4', -1.92, 30.07),
  (select round(app.straight_km(p.lat, p.lng, -1.92, 30.07) * 1.3, 1) from drivers d join places p on p.id = d.zone where d.id = 'driver-4'),
  'without GPS, a driver is measured from their zone''s place to the point');

select * from finish();
rollback;

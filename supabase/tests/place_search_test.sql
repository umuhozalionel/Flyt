-- Step 13 (2026-12-08): road km, place names on trips, the RURA tariff. Run with: npx supabase test db
-- Same rules as tests/place-search.test.ts. admin-1 = platform admin, admin-2 = firm admin, rider-20 = a customer.
begin;
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(34);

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
create temp table t (name text primary key, value jsonb);
grant all on t to public;

-- Kimihurura to Gisozi: straight km x 1.3 is the estimate.
select is((fare_quote_at('private', -1.953, 30.092, -1.9213, 30.0585)->>'distanceSource'), 'estimated', 'no road route: estimated');
select is((fare_quote_at('private', -1.953, 30.092, -1.9213, 30.0585)->>'distanceKm')::numeric, app.point_km(-1.953, 30.092, -1.9213, 30.0585), '... straight km x the road factor');

-- ── Only the geo function (service role) writes route quotes and search results ──
select pg_temp.as_anon();
select throws_ok($$ insert into route_quotes (from_lat, from_lng, to_lat, to_lng, km, minutes) values (-1.953, 30.092, -1.9213, 30.0585, 1, 1) $$, '42501', null, 'signed out: cannot write a route');
select throws_ok($$ select * from geo_search_cache $$, '42501', null, 'signed out: cannot read the search cache');
select pg_temp.act_as('rider-20');
select throws_ok($$ insert into route_quotes (from_lat, from_lng, to_lat, to_lng, km, minutes) values (-1.953, 30.092, -1.9213, 30.0585, 1, 1) $$, '42501', null, 'a customer cannot send their own km');
select throws_ok($$ select * from route_quotes $$, '42501', null, 'a customer cannot read routes');
select throws_ok($$ insert into geo_search_cache (query, results) values ('kigali', '[]') $$, '42501', null, 'a customer cannot write the search cache');
select pg_temp.as_runner();
set local role service_role;
select lives_ok($$ insert into route_quotes (from_lat, from_lng, to_lat, to_lng, km, minutes) values (-1.95301, 30.09201, -1.92131, 30.05851, 7.4, 16) $$, 'the geo function (service role) stores a road route');
select lives_ok($$ insert into geo_search_cache (query, results) values ('kigali heights', '[{"name":"Kigali Heights"}]') $$, '... and search results');
reset role;

-- ── Road km is used when the route fits the points (50 m) and is fresh (30 minutes) ──
select is((fare_quote_at('private', -1.953, 30.092, -1.9213, 30.0585)->>'distanceSource'), 'road', 'a fresh route within 50 m: road km');
select is((fare_quote_at('private', -1.953, 30.092, -1.9213, 30.0585)->>'distanceKm')::numeric, 7.4, '... its km');
select is((fare_quote_at('private', -1.953, 30.092, -1.9213, 30.0585)->>'fare')::int,
  (select public.distance_fare(7.4, first_km, per_km) from pricing_plans where is_active), '... and the fare from it');
select is((fare_quote_at('private', -1.953, 30.092, -1.9213, 30.0585)->>'routeMinutes')::int, 16, '... with its minutes');
select is((fare_quote_at('private', -1.951, 30.092, -1.9213, 30.0585)->>'distanceSource'), 'estimated', 'pickup 220 m away: estimated');
select is((fare_quote_at('private', -1.9213, 30.0585, -1.953, 30.092)->>'distanceSource'), 'estimated', 'the other direction is another route');
update route_quotes set created_at = now() - interval '31 minutes';
select is((fare_quote_at('private', -1.953, 30.092, -1.9213, 30.0585)->>'distanceSource'), 'estimated', 'a route older than 30 minutes: estimated');
update route_quotes set created_at = now();

-- ── The booking keeps where the km came from, the minutes and the picked place names ──
select pg_temp.act_as('rider-20');
insert into t select 'road', to_jsonb(b) from create_booking_at(-1.953, 30.092, 'Kigali Heights, Kimihurura, Gasabo', -1.9213, 30.0585, 'Gisozi, Gasabo', 'private', 'momo', null, null, '  Kigali Heights ', null) b;
select is((select value->>'distance_source' from t where name = 'road'), 'road', 'booked with road km');
select is((select (value->>'distance_km')::numeric from t where name = 'road'), 7.4, '... 7.4 km');
select is((select (value->>'route_minutes')::int from t where name = 'road'), 16, '... 16 minutes');
select is((select value->>'pickup_name' from t where name = 'road'), 'Kigali Heights', '... the picked place name, trimmed');
select is((select value->>'dropoff_name' from t where name = 'road'), null, '... no name for a point set on the map');
insert into t select 'estimated', to_jsonb(b) from create_booking_at(-1.9441, 30.0619, null, -1.9213, 30.0585, null, 'private', 'momo') b;
select is((select value->>'distance_source' from t where name = 'estimated'), 'estimated', 'no route: booked as estimated');
select throws_ok($$ select create_booking_at(-1.6792, 29.2228, 'Goma', -1.9441, 30.0619, null, 'private', 'momo', null, null, 'Goma', null) $$, 'P0001', 'Flyt works only inside Rwanda', 'a place outside Rwanda is refused');

-- ── The RURA tariff ──
select pg_temp.as_anon();
select is((select waiting_free_minutes from pricing_tariff), 15, 'anyone can read the tariff');
select pg_temp.act_as('rider-20');
select throws_ok($$ select set_tariff('RURA tariff', date '2015-10-26', 2500, 600, 15, 15, 1000) $$, null, null, 'a customer cannot change the tariff');
select pg_temp.act_as('admin-2');
select throws_ok($$ select set_tariff('RURA tariff', date '2015-10-26', 2500, 600, 15, 15, 1000) $$, null, null, 'a firm admin cannot change the tariff');
select pg_temp.act_as('admin-1');
select throws_ok($$ select set_tariff('RURA tariff', date '2015-10-26', 2500, null, 15, 15, 1000) $$, 'P0001', 'Set both airport prices, or neither', 'both airport prices or neither');
select throws_ok($$ select set_tariff('RURA tariff', current_date + 2, null, null, 15, 15, 1000) $$, 'P0001', 'The tariff date can''t be in the future', 'no future date');
select lives_ok($$ select set_tariff(' RURA taxi cab tariff ', date '2015-10-26', 2500, 600, 15, 15, 1000) $$, 'a platform admin sets the tariff');
select is((select row(name, airport_first_km, airport_per_km, waiting_block_rwf)::text from pricing_tariff), '("RURA taxi cab tariff",2500,600,1000)', '... saved');
select ok(exists (select 1 from audit_log where entity = 'pricing_tariff' and changes ? 'airport_first_km'), '... and audited');

-- Airport ride with no zone price: the tariff's airport prices (2,500 + 600 a km).
select pg_temp.as_runner();
delete from airport_zones;
select is((fare_quote_at('airport', -1.9686, 30.1395, -1.953, 30.092)->>'fare')::int,
  public.distance_fare(app.point_km(-1.9686, 30.1395, -1.953, 30.092), 2500, 600), 'airport without a zone price: the tariff''s airport prices');
update pricing_tariff set airport_first_km = null, airport_per_km = null;
select is((fare_quote_at('airport', -1.9686, 30.1395, -1.953, 30.092)->>'fare')::int,
  (select public.distance_fare(app.point_km(-1.9686, 30.1395, -1.953, 30.092), first_km, per_km) from pricing_plans where is_active), 'no tariff airport prices: the plan''s');

-- ── Old routes and search results are cleaned ──
update route_quotes set created_at = now() - interval '3 days';
update geo_search_cache set created_at = now() - interval '31 days';
select app.clean_geo();
select is((select count(*)::int from route_quotes) + (select count(*)::int from geo_search_cache), 0, 'old routes and searches are removed');

select * from finish();
rollback;

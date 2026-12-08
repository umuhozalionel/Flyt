-- Search fix (2026-12-08): Rwanda's named places from OpenStreetMap in our own database, searched by name (as people
-- type, with typos and accents), and picked results kept. Same rules as tests/osm-places.test.ts.
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

create function pg_temp.as_role(r text) returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('role', r)::text, true);
  perform set_config('role', r, true);
end $$;
create function pg_temp.as_runner() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
create function pg_temp.names(q text) returns text language sql as $$
  select string_agg(e ->> 'name', ' | ' order by ord) from jsonb_array_elements(public.search_osm_places(q)) with ordinality as x(e, ord)
$$;

delete from public.osm_places;
insert into public.osm_places (id, name, kind, area, district, lat, lng, rank) values
  ('n1', 'Kanombe Military Hospital', 'hospital', 'Kanombe', 'Kicukiro', -1.9636, 30.1309, 7),
  ('r5', 'Kanombe', 'sector', null, 'Kicukiro', -1.968, 30.126, 9),
  ('w2', 'Nyabugogo Bus Park', 'bus_park', 'Kimisagara', 'Nyarugenge', -1.9393, 30.0446, 8),
  ('n3', 'Nyabugogo', 'area', 'Kimisagara', 'Nyarugenge', -1.938, 30.047, 7),
  ('w4', 'Kigali Heights', 'building', 'Kimihurura', 'Gasabo', -1.953, 30.093, 4),
  ('n5', 'Kigali Heights', 'bus_stop', 'Kimihurura', 'Gasabo', -1.9523, 30.0925, 3),
  ('n6', 'Kigali', 'city', null, 'Nyarugenge', -1.95, 30.06, 12),
  ('n7', 'Église Sainte Famille', 'church', 'Nyarugenge', 'Nyarugenge', -1.948, 30.061, 4);
-- 30,000 other places, so the speed check below is on a full-size table.
insert into public.osm_places (id, name, kind, district, lat, lng, rank)
select 'x' || g, 'Place ' || md5(g::text), 'building', 'Gasabo', -1.9 - (g % 1000) / 10000.0, 30.05 + (g % 997) / 10000.0, 1
from generate_series(1, 30000) g;
analyze public.osm_places;

select is((select name_key from public.osm_places where id = 'n7'), 'eglise sainte famille', 'names are compared without accents or case');
select is(split_part(pg_temp.names('Kanombe Military Hospital'), ' | ', 1), 'Kanombe Military Hospital', 'full name');
select is(split_part(pg_temp.names('kanombe mil'), ' | ', 1), 'Kanombe Military Hospital', 'as people type');
select is(split_part(pg_temp.names('kanombe militery hospitl'), ' | ', 1), 'Kanombe Military Hospital', 'with typos');
select is(split_part(pg_temp.names('Nyabugogo'), ' | ', 1), 'Nyabugogo', 'the exact name first');
select ok(pg_temp.names('Nyabugogo') like '%Nyabugogo Bus Park%', 'and names that start with it');
select is(pg_temp.names('nyabugog'), 'Nyabugogo | Nyabugogo Bus Park', 'part of a word');
select is(split_part(pg_temp.names('Kigali Heights'), ' | ', 1), 'Kigali Heights', 'Kigali Heights');
select is((select count(*)::int from jsonb_array_elements(public.search_osm_places('Kigali Heights')) e where e ->> 'name' = 'Kigali Heights'), 1, 'one row per name and district (the building and the bus stop)');
select is(pg_temp.names('eglise'), 'Église Sainte Famille', 'accents not needed');
select is((public.search_osm_places('Kanombe Military Hospital') -> 0) - 'id', '{"name":"Kanombe Military Hospital","kind":"hospital","area":"Kanombe","district":"Kicukiro","lat":-1.9636,"lng":30.1309}'::jsonb, 'a result has name, kind, area, district and point');
select is(public.search_osm_places('k'), '[]'::jsonb, 'one letter searches nothing');
select is(jsonb_array_length(public.search_osm_places('place', 50)), 20, 'at most 20 results');

-- Speed: the three names from Lionel's test, on 30,000 places.
create temp table timing as select clock_timestamp() as started;
select public.search_osm_places('Kanombe Military Hospital'), public.search_osm_places('Nyabugogo'), public.search_osm_places('Kigali Heights');
select ok((select clock_timestamp() - started from timing) < interval '1 second', 'the three searches answer in under 1 s together');

-- Picks: our place counts the pick; a Photon result is kept as our place and found next time.
select public.note_place_pick('{"id":"n1"}');
select is((select picks from public.osm_places where id = 'n1'), 1, 'a picked place is counted');
select public.note_place_pick('{"name":"Kimironko Market","area":"Kimironko","district":"Gasabo","lat":-1.9493,"lng":30.1265,"source":"photon"}');
select public.note_place_pick('{"name":"Kimironko Market","area":"Kimironko","district":"Gasabo","lat":-1.9493,"lng":30.1265,"source":"photon"}');
select is((select picks || ' ' || source || ' ' || kind from public.osm_places where name = 'Kimironko Market'), '2 photon picked', 'a picked Photon result is kept once and counted');
select is(split_part(pg_temp.names('kimironko'), ' | ', 1), 'Kimironko Market', 'and found by the next search');
select public.note_place_pick('{"name":"Goma","lat":-1.67,"lng":29.24,"source":"photon"}');
select is((select count(*)::int from public.osm_places where name = 'Goma'), 0, 'outside Rwanda is refused');

-- Only the geo function (service role) reads and writes these places.
select pg_temp.as_role('anon');
select throws_ok($$ select public.search_osm_places('kigali') $$, '42501', null, 'customers'' browsers can''t call the search directly');
select pg_temp.as_role('authenticated');
select throws_ok($$ select count(*) from public.osm_places $$, '42501', null, 'or read the table');
select pg_temp.as_runner();

select * from finish();
rollback;

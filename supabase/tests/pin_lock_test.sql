-- Part 1 (approved 2026-11-21): one trip PIN that never changes, and the accept lock. Run with: npx supabase test db
-- Seeded online drivers, by road km to Remera: driver-2 (firm-1, 0), driver-4 (firm-1, 5), driver-1 (firm-1, 7), driver-10 (firm-2, 7).
begin;
-- Step 12: the larger test data (tests/fixtures/test-data.ts), for this transaction only.
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(35);
-- Step 6: seeded drivers start offline; these four go online (which also marks their app as seen).
update drivers set status = 'online' where id in ('driver-2', 'driver-4', 'driver-8', 'driver-10');
-- These checks were written for 3 tries; Step 6 makes it an Ops setting (default 5, tested in offer_timing_test.sql).
update app_settings set value = '3' where key = 'auto_offer_max_tries';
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
create function pg_temp.offer(trip text) returns text language sql as $$ select id from job_offers where trip_id = trip and status = 'pending' $$;
create function pg_temp.respond(driver text, trip text, accept boolean) returns void language plpgsql as $$
declare o text := pg_temp.offer(trip);
begin
  perform pg_temp.act_as(driver);
  perform respond_offer(o, accept);
  perform pg_temp.as_runner();
end $$;
create function pg_temp.pin(trip text) returns text language sql as $$ select pin from trip_pins where trip_id = trip $$;
create temp table t (name text primary key, id text, pin text);
grant all on t to authenticated;
create function pg_temp.trip(name text) returns text language sql as $$ select id from pg_temp.t where t.name = trip.name $$;

-- ── One PIN, made at booking ──
insert into t (name, id) select 'a', pg_temp.book('rider-20');
update t set pin = pg_temp.pin(id) where name = 'a';
select ok((select pin ~ '^\d{4}$' from t where name = 'a'), 'a booking gets a 4-digit PIN straight away');
select is((select count(*)::int from trip_pins where trip_id = pg_temp.trip('a')), 1, '... exactly one');

-- Step 5: the customer cannot read it while the offer is still open (finding / offer moving).
select pg_temp.act_as('rider-20');
select is((select count(*)::int from trip_pins where trip_id = pg_temp.trip('a')), 0, 'the customer cannot read the PIN before a driver accepts');
select pg_temp.as_runner();
select pg_temp.act_as('driver-2');
select is((select count(*)::int from trip_pins where trip_id = pg_temp.trip('a')), 0, 'the offered driver can never read it');
select pg_temp.as_runner();

-- ── The database blocks any change ──
select throws_ok($$ update trip_pins set pin = '0000' where trip_id = (select id from t where name = 'a') $$, 'P0001', 'A trip PIN never changes', 'the PIN cannot be changed, even by the database owner');
select throws_ok($$ delete from trip_pins where trip_id = (select id from t where name = 'a') $$, 'P0001', 'A trip PIN cannot be removed', 'the PIN cannot be removed while the trip exists');
select throws_ok($$ insert into trip_pins (trip_id, pin) values ((select id from t where name = 'a'), '1111') $$, '23505', null, 'a second PIN cannot be added');
select lives_ok($$ update trip_pins set wrong_tries = wrong_tries where trip_id = (select id from t where name = 'a') $$, 'the wrong-try count can still change');
select pg_temp.act_as('rider-20');
select throws_ok($$ update trip_pins set pin = '0000' $$, '42501', null, 'a rider cannot write a PIN');
select pg_temp.as_runner();

-- ── Decline, expiry and 3 tries leave it unchanged ──
select is((select driver_id from trips where id = pg_temp.trip('a')), 'driver-2', 'try 1 goes to driver-2');
select pg_temp.respond('driver-2', pg_temp.trip('a'), false);
select is(pg_temp.pin(pg_temp.trip('a')), (select pin from t where name = 'a'), 'declined: same PIN');
select is((select auto_offer_tries from trips where id = pg_temp.trip('a')), 2, '... the next driver is asked (try 2)');
update job_offers set expires_at = now() - interval '1 second' where id = pg_temp.offer(pg_temp.trip('a'));
select public.expire_offers();
select is(pg_temp.pin(pg_temp.trip('a')), (select pin from t where name = 'a'), 'expired: same PIN');
select pg_temp.respond('driver-1', pg_temp.trip('a'), false);
select is((select auto_offer_ended from trips where id = pg_temp.trip('a')), 'tries', 'after 3 tries the trip waits in the Ops queue');
select is(pg_temp.pin(pg_temp.trip('a')), (select pin from t where name = 'a'), '... with the same PIN');

-- ── Take-over and Ops assign leave it unchanged ──
select pg_temp.act_as('admin-1');
select assign_driver(pg_temp.trip('a'), 'driver-2');
select pg_temp.as_runner();
select is(pg_temp.pin(pg_temp.trip('a')), (select pin from t where name = 'a'), 'Ops assigns from the queue: same PIN');

-- ── Accepting locks the trip to that driver ──
select pg_temp.respond('driver-2', pg_temp.trip('a'), true);
select is((select status::text from trips where id = pg_temp.trip('a')), 'driver_arriving', 'the driver accepts');
select ok((select body like '% accepted your ride. Your trip PIN is ' || (select pin from t where name = 'a') || '.' from notifications where trip_id = pg_temp.trip('a') and type = 'driver_assigned'), 'the "driver on the way" notice shows the PIN');
select pg_temp.act_as('rider-20');
select is((select pin from trip_pins where trip_id = pg_temp.trip('a')), (select pin from t where name = 'a'), 'Step 5: the customer reads the PIN once the driver accepts');
select pg_temp.as_runner();
select throws_ok($$ update trips set driver_id = 'driver-4' where id = (select id from t where name = 'a') $$, 'P0001', 'This trip is locked to the driver who accepted it. Only Ops can reassign it', 'after accept, the driver cannot be swapped directly');
select throws_ok($$ update trips set status = 'requested', driver_id = null where id = (select id from t where name = 'a') $$, 'P0001', null, '... nor sent back to the queue');
select is((select count(*)::int from job_offers where trip_id = pg_temp.trip('a') and status = 'pending'), 0, '... no offer is open for anyone else');
select app.run_auto_offers();
select is((select driver_id from trips where id = pg_temp.trip('a')), 'driver-2', 'automatic offers never move an accepted trip');

-- ── Ops reassign is the one way ──
select pg_temp.act_as('admin-1');
select reassign_driver(pg_temp.trip('a'), 'driver-4');
select pg_temp.as_runner();
select is((select driver_id from trips where id = pg_temp.trip('a')), 'driver-4', 'Ops reassign moves an accepted trip');
select is(pg_temp.pin(pg_temp.trip('a')), (select pin from t where name = 'a'), '... with the same PIN');
select is(current_setting('app.ops_reassign', true), '', '... and the reassign mark is cleared afterwards');
select pg_temp.act_as('rider-20');
select is((select count(*)::int from trip_pins where trip_id = pg_temp.trip('a')), 0, 'Step 5: hidden after a reassign until the new driver accepts');
select pg_temp.as_runner();
select pg_temp.respond('driver-4', pg_temp.trip('a'), true);
select is((select status::text from trips where id = pg_temp.trip('a')), 'driver_arriving', 'the new driver accepts');
select pg_temp.act_as('rider-20');
select is((select pin from trip_pins where trip_id = pg_temp.trip('a')), (select pin from t where name = 'a'), '... and the customer sees the same PIN again');
select pg_temp.as_runner();
update trips set status = 'driver_arrived' where id = pg_temp.trip('a');
select pg_temp.act_as('rider-20');
select is((select pin from trip_pins where trip_id = pg_temp.trip('a')), (select pin from t where name = 'a'), 'Step 5: still shown when the driver has arrived');
select pg_temp.as_runner();
update trips set status = 'in_progress', started_at = now() where id = pg_temp.trip('a');
select pg_temp.act_as('rider-20');
select is((select count(*)::int from trip_pins where trip_id = pg_temp.trip('a')), 0, 'Step 5: hidden again once the trip has started');
select pg_temp.as_runner();

-- ── An old offer cannot grab the trip back ──
insert into t (name, id) select 'b', pg_temp.book('rider-19');
select is((select driver_id from trips where id = pg_temp.trip('b')), 'driver-2', 'a second booking goes to driver-2');
insert into t (name, id) select 'b-offer', pg_temp.offer(pg_temp.trip('b'));
update t set pin = pg_temp.pin(id) where name = 'b';
select pg_temp.act_as('admin-1');
select stop_auto_offer(pg_temp.trip('b'));
select pg_temp.as_runner();
select is(pg_temp.pin(pg_temp.trip('b')), (select pin from t where name = 'b'), 'Ops takes over (Take over): same PIN');
select pg_temp.act_as('admin-1');
select reassign_driver(pg_temp.trip('b'), 'driver-1');
select pg_temp.as_runner();
select pg_temp.act_as('driver-2');
select throws_ok($$ select respond_offer((select id from t where name = 'b-offer'), true) $$, 'P0001', 'This offer has expired', 'the first driver cannot accept after Ops reassigned');
select pg_temp.as_runner();
select is((select driver_id from trips where id = pg_temp.trip('b')), 'driver-1', '... the trip stays with the new driver');

select * from finish();
rollback;

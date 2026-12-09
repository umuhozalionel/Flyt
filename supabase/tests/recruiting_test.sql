-- Step 21 (approved 2026-12-08): drivers' record, "Open to offers", the Recruit list, offers and moves.
-- Same rules as tests/recruiting.test.ts. admin-1 = platform admin, admin-2 = firm admin of firm-1 (taxi),
-- admin-3 = firm admin of firm-2 (rental), driver-7 = a firm-2 driver, rider-20 = a customer.
begin;
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(45);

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

-- 90 completed, rated trips for driver-7 (one a day, different customers).
insert into public.trips
select (jsonb_populate_record(null::public.trips, to_jsonb(t) || jsonb_build_object(
  'id', 'REC-' || g, 'driver_id', 'driver-7', 'firm_id', 'firm-2', 'car_id', 'car-7', 'rider_id', 'rider-' || (g % 15 + 1),
  'company_id', null, 'payment_method', 'momo', 'payment_status', 'paid', 'status', 'completed', 'distance_km', 4, 'voided_at', null,
  'receipt_no', 'EBM-REC-' || g, 'rider_rating', 5,
  'created_at', now() - make_interval(days => g) - interval '40 minutes', 'accepted_at', now() - make_interval(days => g) - interval '30 minutes',
  'started_at', now() - make_interval(days => g) - interval '15 minutes', 'completed_at', now() - make_interval(days => g)))).*
from (select * from public.trips where status = 'completed' and company_id is null limit 1) t, generate_series(1, 90) g;

-- ── The score (same numbers as lib/recruiting.ts) ──
select is(app.driver_score('{"trips":120,"months":4,"offersReceived":200,"offersAccepted":170,"acceptedTrips":125,"completedTrips":120,"driverCancels":5,"ratingSum":480,"ratedTrips":100,"incidents":0,"docsOk":true}'::jsonb) ->> 'score', '69.6', 'worked example: 69.6');
select is(app.driver_score('{"trips":120,"months":4,"offersReceived":200,"offersAccepted":170,"acceptedTrips":125,"completedTrips":120,"driverCancels":5,"ratingSum":480,"ratedTrips":100,"incidents":0,"docsOk":true}'::jsonb) ->> 'band', 'good', '... band Good');
select is(app.driver_score('{"trips":49,"months":4,"offersReceived":0,"offersAccepted":0,"acceptedTrips":0,"completedTrips":0,"driverCancels":0,"ratingSum":0,"ratedTrips":0,"incidents":0,"docsOk":true}'::jsonb) ->> 'band', 'new', 'under 50 trips: New');
select ok((app.driver_stats('driver-7') ->> 'trips')::int >= 90, 'counted trips');
select is((app.driver_stats('driver-7') ->> 'months')::int >= 2, true, '... months on Flyt');

-- Counting rules.
create temp table before_stats as select (app.driver_stats('driver-7') ->> 'trips')::int as trips;
update public.trips set distance_km = 0.4 where id = 'REC-1';
update public.trips set voided_at = now(), void_reason = 'test' where id = 'REC-2';
select is((app.driver_stats('driver-7') ->> 'trips')::int, (select trips - 2 from before_stats), 'short and voided trips never count');
insert into public.incidents (id, trip_id, type, description, status, notes, reported_by) values ('INC-REC', 'REC-3', 'safety', 'Phone while driving', 'open', '{}', 'rider');
select is((app.driver_stats('driver-7') ->> 'incidents')::int, 0, 'an incident counts only once confirmed');

-- ── Locked until RURA answers ──
select pg_temp.act_as('driver-7');
select is((my_record() ->> 'recruitingOn')::boolean, false, 'driver sees the record; recruiting is off');
select throws_ok($$ select set_open_to_offers(true, array['join'], '{}') $$, null, null, 'cannot be open to offers while locked');
select pg_temp.act_as('admin-2');
select throws_ok($$ select recruit_list() $$, null, null, 'no Recruit list while locked');
select pg_temp.as_runner();
update public.compliance_items set status = 'approved', asked_on = current_date where id = 'rura-driver-moves';
update public.feature_switches set enabled = true where feature = 'driverRecruiting';
select is((feature_switches() ->> 'driverRecruiting')::boolean, true, 'switched on once Approved');

-- ── Who can do what ──
select pg_temp.act_as('rider-20');
select throws_ok($$ select my_record() $$, '42501', null, 'a customer has no record');
select throws_ok($$ select recruit_list() $$, '42501', null, 'a customer gets no Recruit list');
select is((select count(*)::int from public.recruit_offers), 0, 'a customer sees no offers');
select is((select count(*)::int from public.companies), 0, 'a plain customer sees no company');
select pg_temp.act_as('admin-2');
select throws_ok($$ select driver_record('driver-7') $$, '42501', null, 'a firm admin cannot read another firm''s driver record');
select throws_ok($$ select confirm_incident('INC-REC', 'x') $$, null, null, 'only platform admins confirm incidents');

-- ── Open to offers ──
select pg_temp.act_as('driver-7');
select throws_ok($$ select set_open_to_offers(true, '{}', '{}') $$, 'P0001', 'Choose what you are open to: join a firm, rent a car, or both', 'must choose join or rent');
select lives_ok($$ select set_open_to_offers(true, array['join'], array['kacyiru']) $$, 'driver switches Open to offers on');
select is((select open_to_offers from public.drivers where id = 'driver-7'), true, '... saved');

select pg_temp.act_as('admin-3');
select is(jsonb_array_length(recruit_list()), 0, 'the driver''s own firm never sees them');
select pg_temp.act_as('admin-2');
select is(recruit_list() -> 0 ->> 'driverId', 'driver-7', 'another firm sees the open driver');
select ok((recruit_list() -> 0 ->> 'name') ~ '^\S+ \S\.$', '... first name and initial only');
select ok(recruit_list() -> 0 -> 'score' is null and recruit_list() -> 0 -> 'firmName' is null, '... no exact score or current firm');
select ok((recruit_list() -> 0)::text !~ '\+2507|@flyt\.test', '... no phone or email');
select pg_temp.act_as('admin-1');
select is(recruit_list() -> 0 ->> 'firmName', (select name from public.firms where id = 'firm-2'), 'platform admins see name, firm and score');

-- ── Offers ──
select pg_temp.act_as('admin-2');
select throws_ok($$ select make_recruit_offer('driver-7', 'rent', 'car-1', 50000, 0, current_date, null) $$, 'P0001', 'This driver is not looking to rent a car', 'only what the driver wants');
select lives_ok($$ select make_recruit_offer('driver-7', 'join', null, null, null, null, 'Day shifts') $$, 'a join offer');
select throws_ok($$ select make_recruit_offer('driver-7', 'join', null, null, null, null, null) $$, 'P0001', 'Your firm already has an open offer for this driver', 'one open offer per driver');
select is((recruit_activity() -> 'offers' -> 0 ->> 'driverPhone'), null, 'no phone before the driver accepts');

select pg_temp.act_as('driver-7');
select is(my_record() -> 'offers' -> 0 ->> 'firmName', (select name from public.firms where id = 'firm-1'), 'the driver sees the offer');
select lives_ok($$ select answer_recruit_offer((select id from public.recruit_offers limit 1), true) $$, 'the driver accepts');
select is((select open_to_offers from public.drivers where id = 'driver-7'), false, '... Open to offers closes');
select is(my_record() -> 'move' ->> 'status', 'pending', '... a move waits for approval');

select pg_temp.act_as('admin-2');
select ok((recruit_activity() -> 'offers' -> 0 ->> 'driverPhone') like '+2507%', 'phone shown once accepted');
select pg_temp.act_as('admin-3');
select throws_ok($$ select decide_driver_move((select id from public.driver_moves limit 1), true) $$, '42501', null, 'the old firm cannot approve');
select pg_temp.act_as('admin-2');
select lives_ok($$ select decide_driver_move((select id from public.driver_moves limit 1), true) $$, 'the new firm approves');
select pg_temp.as_runner();
select is((select firm_id from public.drivers where id = 'driver-7'), 'firm-2', '... the driver stays until the notice ends');
select ok((select notice_until from public.driver_moves limit 1) > now() + interval '6 days 23 hours', '... 7 days notice');

-- The notice ends: the move happens on the next tick.
update public.driver_moves set notice_until = now() - interval '1 minute';
select app.recruit_tick();
select is((select firm_id from public.drivers where id = 'driver-7'), 'firm-1', 'after the notice the driver moves');
select is((select car_id from public.drivers where id = 'driver-7'), null, '... without the old firm''s car');
select ok((select open_blocked_until from public.drivers where id = 'driver-7') > now() + interval '89 days', '... and cannot reopen for 90 days');

-- ── Settings and incidents ──
create temp table conf as select jsonb_set(app.recruit_conf(), '{weights,rating}', '31') as bad;
grant select on conf to authenticated;
select pg_temp.act_as('admin-1');
select throws_ok($$ select set_recruit_settings((select bad from conf), 'test') $$, 'P0001', 'The weights must add up to 100', 'weights add up to 100');
select lives_ok($$ select confirm_incident('INC-REC', 'Customer video checked') $$, 'a platform admin confirms an incident');
select pg_temp.as_runner();
select is((app.driver_stats('driver-7') ->> 'incidents')::int, 1, '... it counts in the record');

select * from finish();
rollback;

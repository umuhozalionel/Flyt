-- Step 6b: the database refuses customer, driver and staff functions without a signed-in person.
-- Run with: npx supabase test db
begin;
-- Step 12: the larger test data (tests/fixtures/test-data.ts), for this transaction only.
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(18);

create function pg_temp.act_as(person text) returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('sub', (select id from auth.users where email = person || '@flyt.test'), 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ── Only three functions answer a signed-out caller ──
select set_eq(
  $$select p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'EXECUTE')$$,
  array['shared_trip', 'signup_firms', 'log_auth_event', 'apply_company', 'sign_in_check', 'feature_switches'],
  'signed out: only the share link, the driver sign-up firm list, the sign-in log, the company application, the sign-in check and which features are on (Step 20) are open');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and has_function_privilege('anon', p.oid, 'EXECUTE')), 0, 'signed out: no helper function at all');

-- ── Signed out: customer, driver and staff functions are refused before they run ──
select set_config('request.jwt.claims', '', true);
set local role anon;
select throws_ok($$select create_booking_at(-1.95, 30.09, null, -1.92, 30.07, null, 'private', 'momo')$$, '42501', null, 'signed out: booking is refused');
select throws_ok($$select * from quote_firms()$$, '42501', null, 'signed out: firms and prices are refused');
select throws_ok($$select * from free_cars()$$, '42501', null, 'signed out: free cars are refused');
select throws_ok($$select pickup_etas_at(-1.95, 30.09, array['private']::trip_type[])$$, '42501', null, 'signed out: pickup times are refused');
select throws_ok($$select respond_offer('x', true)$$, '42501', null, 'signed out: answering an offer is refused');
select throws_ok($$select set_driver_presence('online')$$, '42501', null, 'signed out: going online is refused');
select throws_ok($$select * from busy_areas()$$, '42501', null, 'signed out: busy areas are refused');
select throws_ok($$select expire_offers()$$, '42501', null, 'signed out: the offer timer job is refused');
select throws_ok($$select set_setting('offer_seconds', '60')$$, '42501', null, 'signed out: Ops settings are refused');
select throws_ok($$select cancel_trip('FLT-2436', 'x')$$, '42501', null, 'signed out: cancelling a trip is refused');
select throws_ok($$select count(*) from pricing_plans$$, '42501', null, 'signed out: price plans are refused');
select throws_ok($$select count(*) from places$$, '42501', null, 'signed out: places are refused');
-- Still open: the live trip-share page and the driver sign-up page.
select is(shared_trip('no-such-token'), null, 'signed out: a share link with a wrong token shows nothing');
select ok((select count(*) from signup_firms()) > 0, 'signed out: the driver sign-up page lists firms');

-- ── Signed in: the same people keep what they had ──
select pg_temp.act_as('rider-1');
select ok((select count(*) from pricing_plans) > 0 and (select count(*) from free_cars()) >= 0, 'a signed-in customer reads prices and free cars');
select pg_temp.act_as('driver-4');
select lives_ok($$select driver_heartbeat()$$, 'a signed-in driver sends the heartbeat');

select * from finish();
rollback;

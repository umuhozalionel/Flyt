-- Step 9 (approved 2026-12-07): platform-admin controls, enforced here. Run with: npx supabase test db
-- Same rules as tests/admin-controls.test.ts. admin-1 = platform admin, admin-2 = firm admin (firm-1), rider-20 = a customer.
begin;
-- Step 12: the larger test data (tests/fixtures/test-data.ts), for this transaction only.
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(53);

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

-- ── Firm admins and customers are refused every new action ──
select pg_temp.act_as('admin-2');
select throws_ok($$ select archive_record('trip', 'FLT-2404', 'x') $$, null, null, 'a firm admin cannot archive');
select throws_ok($$ select restore_record('trip', 'FLT-2404', 'x') $$, null, null, 'a firm admin cannot restore');
select throws_ok($$ select void_trip('FLT-2401', 'x') $$, null, null, 'a firm admin cannot void a trip');
select throws_ok($$ select ops_edit_trip('FLT-2434', '{"opsNote":"x"}', 'x') $$, null, null, 'a firm admin cannot edit a trip');
select throws_ok($$ select ops_end_trip('FLT-2431', 'x') $$, null, null, 'a firm admin cannot end a trip');
select throws_ok($$ select ops_set_payment('FLT-2401', 'failed', 'x') $$, null, null, 'a firm admin cannot set a payment');
select throws_ok($$ select ops_book_again('FLT-2404', 'x') $$, null, null, 'a firm admin cannot book again');
select throws_ok($$ select set_customer_suspended('rider-20', true, 'x') $$, null, null, 'a firm admin cannot suspend a customer');
select throws_ok($$ select add_invoice_credit('fee', 'firm-1', -100, -10, 'x') $$, null, null, 'a firm admin cannot add a credit line');
select throws_ok($$ select schedule_plan_change('Test', 1, 1, 50, now(), 'x') $$, null, null, 'a firm admin cannot change prices');
select throws_ok($$ select move_to_firm('driver', 'driver-2', 'firm-2', 'x') $$, null, null, 'a firm admin cannot move a driver');
select throws_ok($$ select set_route_paused('route-1', true, 'x') $$, null, null, 'a firm admin cannot pause a route');
select pg_temp.act_as('rider-20');
select throws_ok($$ select archive_record('customer', 'rider-20', 'x') $$, null, null, 'a customer cannot archive');
select throws_ok($$ select void_trip('FLT-2401', 'x') $$, null, null, 'a customer cannot void');
select throws_ok($$ select ops_update_customer('rider-20', 'Me', null, 'en', null) $$, null, null, 'a customer cannot use the Ops customer edit');
select throws_ok($$ select mark_credit_note_issued('FLT-2401', null) $$, null, null, 'a customer cannot mark a credit note');

-- ── Archive and restore ──
select pg_temp.act_as('admin-1');
select throws_ok($$ select archive_record('trip', 'FLT-2404', ' ') $$, 'P0001', 'Give a reason', 'a reason is required');
select throws_ok($$ select archive_record('trip', 'FLT-2401', 'tidy') $$, 'P0001', 'A completed trip, or a trip on a receipt or invoice, is never archived', 'a money trip is never archived');
select throws_ok($$ select archive_record('trip', 'FLT-2436', 'tidy') $$, 'P0001', 'Only a cancelled trip can be archived', 'a waiting trip is not archived');
select throws_ok($$ select archive_record('driver', 'driver-5', 'left') $$, 'P0001', 'This driver has a trip going on. Archive them after it ends', 'a driver on a trip is not archived');
select throws_ok($$ select archive_record('firm', 'firm-1', 'closed') $$, 'P0001', 'Archive or move this firm''s drivers and cars first', 'a firm with drivers is not archived');
select throws_ok($$ select archive_record('incident', 'INC-302', 'old') $$, 'P0001', 'Close the incident first', 'an open incident is not archived');
select lives_ok($$ select archive_record('trip', 'FLT-2404', 'Test booking') $$, 'a cancelled trip is archived');
select lives_ok($$ select archive_record('trip', 'FLT-2410', 'Test booking') $$, 'a second one in the same bulk action');
select pg_temp.as_runner();
select is((select archive_reason from trips where id = 'FLT-2404'), 'Test booking', 'the record is kept with its reason');
select is((select count(*)::integer from audit_log where entity = 'trips' and entity_id in ('FLT-2404', 'FLT-2410') and changes ? 'archived_at'), 2, 'a bulk action writes one audit row per record');
select is((select changes->>'_reason' from audit_log where entity = 'trips' and entity_id = 'FLT-2404' and changes ? 'archived_at' order by id desc limit 1), 'Test booking', 'the audit row carries the reason');
select ok((select changes->'archived_at' ? 'from' and changes->'archived_at' ? 'to' from audit_log where entity = 'trips' and entity_id = 'FLT-2404' and changes ? 'archived_at' order by id desc limit 1), 'the audit row carries the old and new values');
select pg_temp.act_as('admin-1');
select lives_ok($$ select restore_record('trip', 'FLT-2404', 'Not a test') $$, 'restore');
select pg_temp.as_runner();
select is((select archived_at from trips where id = 'FLT-2404'), null, 'archive and restore round trip');

-- An archived driver cannot go online.
select pg_temp.act_as('admin-1');
select lives_ok($$ select archive_record('driver', 'driver-2', 'Left the firm') $$, 'an offline driver is archived');
select pg_temp.act_as('driver-2');
select throws_ok($$ select set_driver_presence('online') $$, null, null, 'an archived driver cannot go online');

-- ── Customers ──
select pg_temp.act_as('admin-1');
select lives_ok($$ select set_customer_suspended('rider-20', true, 'Unpaid trips') $$, 'suspend a customer');
select pg_temp.act_as('rider-20');
select throws_ok($$ select create_booking('remera', 'kcc', 'private', 'momo', null, null) $$, null, null, 'a suspended customer cannot book');
select pg_temp.act_as('admin-1');
select lives_ok($$ select set_customer_suspended('rider-20', false, 'Paid') $$, 'activate them again');

-- ── Live trip edit: both are told; the fare stays ──
select pg_temp.as_runner();
create temp table before as select fare from trips where id = 'FLT-2434';
select pg_temp.act_as('admin-1');
select lives_ok($$ select ops_edit_trip('FLT-2434', '{"dropoff":"nyamirambo","opsNote":"Customer called"}', 'Customer asked') $$, 'edit a live trip');
select pg_temp.as_runner();
select is((select fare from trips where id = 'FLT-2434'), (select fare from before), 'the fare stays as booked');
select is((select count(*)::integer from notifications where trip_id = 'FLT-2434' and type = 'trip_changed'), 2, 'a live-trip edit sends both notices (customer and driver)');
select pg_temp.act_as('admin-1');
select throws_ok($$ select ops_edit_trip('FLT-2433', '{"pickup":"remera"}', 'x') $$, 'P0001', 'The pickup can change only until the driver arrives', 'no pickup change after the driver arrived');
select pg_temp.as_runner();
update drivers set status = 'online' where id = 'driver-4';
select pg_temp.act_as('admin-1');
select lives_ok($$ select reassign_driver('FLT-2433', 'driver-4') $$, 'a platform admin reassigns after the driver arrived');

-- ── Void ──
select lives_ok($$ select void_trip('FLT-2401', 'Driver never came') $$, 'void a completed trip with a receipt');
select pg_temp.as_runner();
select is((select row(fare, platform_fee, ebm_credit_note_needed)::text from trips where id = 'FLT-2401'), '(0,0,t)', 'void: off totals and EBM credit note needed');
select pg_temp.act_as('admin-1');
select throws_ok($$ select archive_record('trip', 'FLT-2401', 'x') $$, null, null, 'a void trip is never archived');
select throws_ok($$ select correct_trip_fare('FLT-2401', 100, 'x') $$, null, null, 'a void trip''s fare cannot change');
select lives_ok($$ select generate_invoices(to_char(now() at time zone 'Africa/Kigali', 'YYYY-MM')) $$, 'make this month''s invoices');
select pg_temp.as_runner();
select ok(exists (select 1 from fee_invoices i, jsonb_array_elements(i.adjustments) a
  where i.firm_id = 'firm-1' and i.period = to_char(now() at time zone 'Africa/Kigali', 'YYYY-MM') and a->>'tripId' = 'FLT-2401' and (a->>'fare')::integer < 0), 'the void trip has a credit line on the next invoice');

-- ── Credit lines and dated prices ──
select pg_temp.act_as('admin-1');
select lives_ok($$ select add_invoice_credit('fee', 'firm-2', -5000, -600, 'Wrong airport price') $$, 'add a credit line');
select lives_ok($$ select schedule_plan_change('Test', 2000, 900, 40, now() + interval '1 day', 'New year prices') $$, 'schedule a price change');
select pg_temp.as_runner();
select isnt((select first_km from pricing_plans where name = 'Test'), 2000, 'a later change waits');
select pg_temp.act_as('admin-1');
select lives_ok($$ select schedule_plan_change('Test', 2000, 900, 40, now(), 'Fuel price') $$, 'a change due now');
select pg_temp.as_runner();
select is((select first_km from pricing_plans where name = 'Test'), 2000, 'a change due now applies at once');

-- ── Move a car ──
select pg_temp.act_as('admin-1');
select lives_ok($$ select move_to_firm('car', 'car-6', 'firm-2', 'Sold to firm 2') $$, 'move a car to another firm');
select pg_temp.as_runner();
select is((select car_id from drivers where id = 'driver-6'), null, 'the old firm''s driver leaves the moved car');

select * from finish();
rollback;

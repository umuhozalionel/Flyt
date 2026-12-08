-- Row level security: each role sees only its own rows. Run with: npx supabase test db
begin;
-- Step 12: the larger test data (tests/fixtures/test-data.ts), for this transaction only.
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(66);
-- Step 6: seeded drivers start offline; these four go online (which also marks their app as seen).
update drivers set status = 'online' where id in ('driver-2', 'driver-4', 'driver-8', 'driver-10');

-- Act as a seeded person (rider-1, driver-3, admin-2...): their auth user from seed.sql.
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

-- The seed's job offer for FLT-2435 lasts 20 seconds, and the scheduled job then sends the trip back to the queue.
-- Put it back as seeded, so these tests pass however long after `db reset` they run.
update public.job_offers set status = 'pending', expires_at = now() + interval '1 hour' where id = 'offer-seed-FLT-2435';
update public.trips set status = 'assigned', driver_id = 'driver-1', car_id = 'car-1', assigned_at = coalesce(assigned_at, now()) where id = 'FLT-2435';
update public.drivers set status = 'on_trip' where id = 'driver-1';
update public.cars set availability = 'in_use' where id = 'car-1';

-- ── Riders ──
select pg_temp.act_as('rider-1');
select is((select count(*)::int from trips), (select count(*)::int from trips where rider_id = 'rider-1'), 'rider sees only their own trips');
select ok((select count(*) from trips) > 0, 'rider sees some trips');
select is((select array_agg(id) from riders), array['rider-1'], 'rider sees only their own profile');
select is((select count(*)::int from documents), 0, 'rider sees no compliance documents');
select is((select count(*)::int from fee_invoices) + (select count(*)::int from company_invoices), 0, 'rider sees no invoices');
select is((select count(*)::int from admins), 0, 'rider sees no team members');
select is((select count(*)::int from job_offers), 0, 'rider sees no job offers');
select is((select array_agg(id order by id) from drivers), (select array_agg(distinct driver_id order by driver_id) from trips where rider_id = 'rider-1' and driver_id is not null), 'rider sees only drivers of their own trips');
select throws_ok($$update trips set fare = 1 where rider_id = 'rider-1'$$, '42501', null, 'rider cannot write trips directly');
select throws_ok($$insert into riders (id, name, phone) values ('x', 'x', '+250 788 999 999')$$, '42501', null, 'rider cannot insert rows directly');
select is((select count(*)::int from trip_pins), (select count(*)::int from trips where rider_id = 'rider-1' and status in ('driver_arriving', 'driver_arrived')), 'rider sees the PIN of their own trips only, and only while a driver who accepted is coming');

-- ── Drivers (rule c) ──
select pg_temp.act_as('driver-3');
select is((select count(*)::int from riders), 0, 'rule c: a driver never reads the riders table');
select is((select count(*)::int from trips), (select count(*)::int from trips where driver_id = 'driver-3'), 'driver sees only their own trips');
select is((select count(*)::int from trip_pins), 0, 'driver cannot read trip PINs');
select is((driver_job('FLT-2433') ->> 'phone'), '+250788410316', 'rule c: rider phone shown while the trip is active');
select is((driver_job('FLT-2433') ->> 'firstName'), 'Innocent', 'driver sees the rider''s first name');
select is((driver_job((select id from trips where driver_id = 'driver-3' and status = 'completed' limit 1)) ->> 'phone'), null, 'rule c: no rider phone after the trip ends');
select is(driver_job('FLT-2431'), null, 'driver gets nothing for another driver''s trip');
select is((select count(*)::int from documents where driver_id is not null and driver_id <> 'driver-3'), 0, 'driver sees only their own documents');
select is((select count(*)::int from job_offers where driver_id <> 'driver-3'), 0, 'driver sees only their own offers');

-- ── Firm admins ──
select pg_temp.act_as('admin-2'); -- firm-1
select is((select count(*)::int from trips where firm_id <> 'firm-1'), 0, 'firm admin sees only their firm''s trips');
select is((select count(*)::int from drivers where firm_id <> 'firm-1'), 0, 'firm admin sees only their firm''s drivers');
select is((select count(*)::int from cars where firm_id <> 'firm-1'), 0, 'firm admin sees only their firm''s cars');
select is((select count(*)::int from documents d where d.driver_id in (select id from drivers where firm_id = 'firm-1') or d.car_id in (select id from cars where firm_id = 'firm-1')), (select count(*)::int from documents), 'firm admin sees only their firm''s documents');
select is((select count(*)::int from fee_invoices where firm_id <> 'firm-1' or status = 'draft'), 0, 'firm admin sees only their own sent invoices');
select is((select count(*)::int from company_invoices), 0, 'firm admin sees no company invoices');
select is((select count(*)::int from admins), 1, 'firm admin sees only themself on the team');
select lives_ok($$select set_driver_approval('driver-2', 'suspended')$$, 'firm admin can suspend their own driver');
select is((select approval::text from drivers where id = 'driver-2'), 'suspended', 'the suspension took effect');
select lives_ok($$select set_driver_approval('driver-2', 'approved')$$, 'firm admin can approve their own driver (Step 3b)');
select throws_ok($$select set_driver_approval('driver-8', 'approved')$$, '42501', null, 'firm admin cannot approve another firm''s driver');
select throws_ok($$select set_driver_approval('driver-8', 'suspended')$$, '42501', null, 'firm admin cannot suspend another firm''s driver');
select lives_ok($$select set_driver_approval('driver-5', 'suspended')$$, 'suspending a driver on a trip is accepted');
select is((select approval::text || '/' || suspend_after_trip from drivers where id = 'driver-5'), 'approved/true', 'a driver on a trip is suspended when the trip ends');
select throws_ok($$select review_document('driver', 'driver-11', 'criminal_record', 'approve')$$, '42501', null, 'firm admin cannot approve documents');
select throws_ok($$select set_firm_fee('firm-1', 10)$$, '42501', null, 'firm admin cannot change the platform fee');
select lives_ok($$select set_firm_rates('firm-1', 9000, null)$$, 'firm admin sets their own hire rates');
select throws_ok($$select set_firm_rates('firm-2', 9000, null)$$, '42501', null, 'firm admin cannot set another firm''s rates');

-- ── Company admins (rule b) ──
select pg_temp.act_as('admin-4'); -- co-1
select is((select count(*)::int from trips where not (company_id = 'co-1' and (payment_method = 'company_account' or type = 'shared_commute'))), 0, 'rule b: only company-billed trips and shared seats');
select ok(exists (select 1 from trips where id = 'FLT-2400'), 'rule b: the company sees its shared commute seat');
select ok(not exists (select 1 from trips where id = 'FLT-2401'), 'rule b: a staff member''s own MoMo ride stays private');
select is((select count(*)::int from riders where company_id is distinct from 'co-1'), 0, 'company admin sees only their staff');
select is((select count(*)::int from company_invoices where company_id <> 'co-1' or status = 'draft'), 0, 'company admin sees only their own sent invoices');
select is((select count(*)::int from documents), 0, 'company admin sees no driver documents');
select is((select count(*)::int from fee_invoices), 0, 'company admin sees no firm fee invoices');

-- Dispatch: the open queue is for platform admins; firm admins reassign trips already given to their firm.
select pg_temp.act_as('admin-2'); -- firm-1
select throws_ok($$select assign_driver('FLT-2436', 'driver-4')$$, '42501', null, 'firm admin cannot dispatch from the open queue');
select throws_ok($$select reassign_driver('FLT-2434', 'driver-4')$$, '42501', null, 'firm admin cannot take another firm''s trip');
select lives_ok($$select reassign_driver('FLT-2435', 'driver-4')$$, 'firm admin reassigns their own firm''s trip to their own driver');
select pg_temp.act_as('admin-1');
select lives_ok($$select assign_driver('FLT-2437', 'driver-8')$$, 'platform admin dispatches from the open queue');
-- ── Storage: document files ──
select pg_temp.act_as('driver-3');
select ok(app.can_read_document_file('driver-3/driving_licence/scan.pdf'), 'driver can open their own document file');
select ok(not app.can_read_document_file('driver-4/driving_licence/scan.pdf'), 'driver cannot open another driver''s file');
select pg_temp.act_as('admin-3'); -- firm-2
select ok(not app.can_read_document_file('driver-3/driving_licence/scan.pdf'), 'firm admin cannot open another firm''s driver file');
select ok(app.can_read_document_file('driver-8/driving_licence/scan.pdf'), 'firm admin can open their own driver''s file');
select pg_temp.act_as('admin-4');
select ok(not app.can_read_document_file('driver-3/driving_licence/scan.pdf'), 'company admin cannot open document files');
select pg_temp.act_as('admin-1');
select ok(app.can_read_document_file('driver-3/driving_licence/scan.pdf'), 'platform admin can open document files');
select pg_temp.as_runner();
select is((select public from storage.buckets where id = 'documents'), false, 'the documents bucket is private');
-- ── Step 6b: a signed-out visitor (anon) sees nothing of the app; a signed-in customer sees the map ──
select set_config('role', 'anon', true);
select throws_ok($$select * from public.free_cars()$$, '42501', null, 'signed out: free cars are refused');
select throws_ok($$select count(*) from public.firms$$, '42501', null, 'anon still cannot read the firms table');
select pg_temp.act_as('rider-1');
select ok((select count(*) from public.free_cars()) > 0, 'a signed-in customer sees free cars on the map');
select ok(not exists (select 1 from jsonb_array_elements(public.quote_firms()) firm where firm ? 'tin' or firm ? 'momo_merchant_code' or firm ? 'airtel_merchant_code'), 'quote_firms leaves out TIN and merchant codes');
select pg_temp.as_runner();
select is((select count(*)::int from public.free_cars()), (select count(*)::int from drivers d join cars c on c.id = d.car_id and c.availability = 'available' join firms f on f.id = d.firm_id and f.status = 'active' where d.approval = 'approved' and d.status = 'online'), 'free cars are exactly the approved, online drivers with a free car in an active firm');
-- ── Phase 12: every table is locked, and a signed-out visitor reads no personal data ──
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity), 0, 'every table in public has row level security on');
create function pg_temp.anon_rows(tbl text) returns integer language plpgsql as $$
declare n integer;
begin
  execute format('select count(*)::int from public.%I', tbl) into n;
  return n;
exception when insufficient_privilege then return 0;
end $$;
select pg_temp.as_runner();
set local role anon;
select is(pg_temp.anon_rows('driver_positions') + pg_temp.anon_rows('trip_route_points'), 0, 'signed out: no driver positions or route points');
select is(pg_temp.anon_rows('riders') + pg_temp.anon_rows('drivers') + pg_temp.anon_rows('trips') + pg_temp.anon_rows('admins'), 0, 'signed out: no riders, drivers, trips or admins');
select is(pg_temp.anon_rows('audit_log') + pg_temp.anon_rows('notifications') + pg_temp.anon_rows('chat_messages') + pg_temp.anon_rows('tips') + pg_temp.anon_rows('documents') + pg_temp.anon_rows('incidents'), 0, 'signed out: no audit log, notifications, chat, tips, documents or incidents');
select throws_ok($$select report_position(-1.95, 30.06)$$, '42501', null, 'signed out: cannot send a GPS position (refused before the function runs)');
reset role;
select * from finish();
rollback;

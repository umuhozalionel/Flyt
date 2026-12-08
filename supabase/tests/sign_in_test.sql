-- Step 3b: email and password sign-in, driver sign-up, sole drivers, sign-in history. Run with: npx supabase test db
begin;
-- Step 12: the larger test data (tests/fixtures/test-data.ts), for this transaction only.
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(35);

create function pg_temp.act_as(person text) returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('sub', (select id from auth.users where email = person || '@flyt.test'), 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- method: how the session was opened. 'otp' (an email code) proves the email; 'password' alone does not.
create function pg_temp.act_as_user(uid uuid, method text default 'password', sid uuid default null) returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', (json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal1',
    'amr', json_build_array(json_build_object('method', method, 'timestamp', 0)))::jsonb
    || case when sid is null then '{}'::jsonb else jsonb_build_object('session_id', sid) end)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.as_runner() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
create function pg_temp.new_user(uid uuid, mail text, meta jsonb default '{}') returns void language sql as $$
  insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', mail, now(), meta, now(), now())
$$;

-- ── Customers ──
select pg_temp.as_runner();
select pg_temp.new_user('c0000000-0000-4000-8000-000000000001', 'ama@example.com', '{"name": "Ama K", "phone": "0788 555 111", "consent": true}');
select pg_temp.new_user('c0000000-0000-4000-8000-000000000002', 'ben@example.com');
select pg_temp.act_as_user('c0000000-0000-4000-8000-000000000001');
select is((select name || '|' || phone || '|' || email from register_rider()), 'Ama K|+250788555111|ama@example.com', 'a new customer account is made from what was given at sign-up');
select is((select count(*)::int from riders where auth_user_id = 'c0000000-0000-4000-8000-000000000001'), 1, 'one account per login');
select is((select id from register_rider('Other', '0788 999 000', true)), (select id from riders where email = 'ama@example.com'), 'signing in again returns the same account');
select is((select company_id from riders where email = 'ama@example.com'), null, 'a customer is never put in a company at sign-up');
select pg_temp.act_as_user('c0000000-0000-4000-8000-000000000002');
select throws_ok($$select register_rider('Ben', '0788 555 111', true)$$, 'P0001', 'This phone number is already on another account. Use another number, or write to Flyt support.', 'one phone per account');
select throws_ok($$select register_rider('Ben', '0788 555 222', false)$$, 'P0001', 'Accept the Terms and Privacy Policy to continue', 'consent is needed');
select throws_ok($$select register_rider('Ben', '12345', true)$$, 'P0001', 'Enter a valid Rwandan mobile number', 'the phone must be a Rwandan mobile number');

-- Fixed in Step 3b: a customer login has no Ops rights.
select pg_temp.as_runner();
select set_config('test.paid_trip', (select id from trips where status = 'completed' and payment_method <> 'company_account' and rider_id is distinct from (select id from riders where email = 'ama@example.com') limit 1), true);
select pg_temp.act_as_user('c0000000-0000-4000-8000-000000000001');
select throws_ok($$select set_driver_approval('driver-1', 'suspended')$$, '42501', null, 'a customer cannot suspend a driver');
select throws_ok($$select add_driver('{"firmId": "firm-1", "name": "X", "phone": "0788 777 009", "zone": "remera"}')$$, '42501', null, 'a customer cannot add a driver');
select throws_ok($$select confirm_payment(current_setting('test.paid_trip'), true)$$, '42501', null, 'a customer cannot mark another trip paid');

-- ── Driver sign-up ──
select pg_temp.as_runner();
set local role anon;
select is((select array_agg(id order by id) from signup_firms()), array['firm-1', 'firm-2'], 'signed out, sign-up lists only active firms (not Flyt Ltd while its licence is pending)');
select pg_temp.as_runner();
select pg_temp.new_user('d0000000-0000-4000-8000-000000000001', 'dan@example.com');
select pg_temp.act_as_user('d0000000-0000-4000-8000-000000000001');
select throws_ok($$select register_driver('firm-3', 'Dan', '0788 777 001', true)$$, 'P0001', 'Pick a firm from the list', 'a firm that is not active cannot be picked');
select throws_ok($$select register_driver('flyt-ltd', 'Dan', '0788 777 001', true)$$, 'P0001', 'Pick a firm from the list', 'no sole drivers before Flyt Ltd is active');
select throws_ok($$select register_driver('firm-1', 'Dan', '+250 788 330 110', true)$$, 'P0001', 'This phone number is already on another driver account. Ask your firm, or write to Flyt support.', 'a phone already on a driver is refused (no phone match any more)');
select is((select approval::text || '/' || status::text || '/' || firm_id from register_driver('firm-1', 'Dan', '0788 777 001', true)), 'pending/offline/firm-1', 'a new driver is pending and offline under the firm they picked');
select is((select count(*)::int from documents where driver_id = (select id from drivers where email = 'dan@example.com') and review = 'missing'), 4, 'every document starts missing');
select throws_ok($$select set_driver_approval((select id from drivers where email = 'dan@example.com'), 'approved')$$, '42501', null, 'a driver cannot approve themself');

-- Firm admin of firm-1 sees and approves their own pending driver once the documents are in.
select pg_temp.act_as('admin-3');
select is((select count(*)::int from drivers where email = 'dan@example.com'), 0, 'another firm''s admin does not see the new driver');
select pg_temp.act_as('admin-2');
select is((select count(*)::int from drivers where email = 'dan@example.com' and approval = 'pending'), 1, 'their own firm admin sees the pending driver');
select throws_ok($$select set_driver_approval((select id from drivers where email = 'dan@example.com'), 'approved')$$, 'P0001', 'Expired, missing or rejected documents must be fixed before approval', 'not approved while documents are missing');
select pg_temp.as_runner();
update documents set review = 'on_file', expiry_date = date '2030-01-01' where driver_id = (select id from drivers where email = 'dan@example.com');
select pg_temp.act_as('admin-2');
select is((select approval::text from set_driver_approval((select id from drivers where email = 'dan@example.com'), 'approved')), 'approved', 'the firm admin approves their own driver');

-- Sole drivers: Flyt Ltd once active; platform admins only; owner's permission and the car's documents needed.
select pg_temp.as_runner();
update firms set status = 'active' where id = 'flyt-ltd';
select pg_temp.new_user('d0000000-0000-4000-8000-000000000002', 'sam@example.com');
select pg_temp.act_as_user('d0000000-0000-4000-8000-000000000002');
select is((select firm_id from register_driver('flyt-ltd', 'Sam', '0788 777 002', true)), 'flyt-ltd', 'a sole driver signs up under Flyt Ltd');
select set_config('test.sam', (select id from drivers where email = 'sam@example.com'), true);
select is((select count(*)::int from documents where driver_id = (select id from drivers where email = 'sam@example.com') and type = 'owner_permission'), 1, 'a sole driver also needs the owner''s permission');
select pg_temp.as_runner();
update documents set review = 'on_file', expiry_date = date '2030-01-01' where driver_id = (select id from drivers where email = 'sam@example.com');
select pg_temp.act_as('admin-2');
select throws_ok($$select set_driver_approval(current_setting('test.sam'), 'approved')$$, '42501', null, 'a firm admin cannot approve a sole driver');
select pg_temp.act_as('admin-1');
select throws_ok($$select set_driver_approval(current_setting('test.sam'), 'approved')$$, 'P0001', 'Add the driver''s car before approval', 'no approval without a car');

-- ── Firm-made drivers link only by a proven email ──
select pg_temp.act_as('admin-2');
select lives_ok($$select add_driver('{"firmId": "firm-1", "name": "Eve", "phone": "0788 777 003", "email": "Eve@Example.com", "zone": "remera"}')$$, 'a firm adds a driver with an email');
select pg_temp.as_runner();
select pg_temp.new_user('d0000000-0000-4000-8000-000000000003', 'eve@example.com');
select pg_temp.act_as_user('d0000000-0000-4000-8000-000000000003', 'password');
select throws_ok($$select claim_driver()$$, '42501', 'First time here? Choose "First time or forgot password" to get a code by email.', 'a password alone does not link a firm-made driver');
select pg_temp.act_as_user('d0000000-0000-4000-8000-000000000003', 'otp');
select is((select name from claim_driver()), 'Eve', 'after an email code the firm-made driver is linked');

-- ── Ending sessions ends rights at once ──
select pg_temp.as_runner();
insert into auth.sessions (id, user_id, created_at, updated_at) values ('5e550000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000003', now(), now());
select pg_temp.act_as_user('d0000000-0000-4000-8000-000000000003', 'password', '5e550000-0000-4000-8000-000000000001');
select is((select app.driver_id() is not null), true, 'a live session has the driver''s rights');
select pg_temp.as_runner();
delete from auth.sessions where id = '5e550000-0000-4000-8000-000000000001';
select pg_temp.act_as_user('d0000000-0000-4000-8000-000000000003', 'password', '5e550000-0000-4000-8000-000000000001');
select is((select app.driver_id()), null, 'an ended session has no rights, even with a token that has not expired');

-- ── Sign-in history ──
select pg_temp.as_runner();
set local role anon;
select lives_ok($$select log_auth_event('failed_sign_in', 'ama@example.com', 'customer', 'test')$$, 'a failed sign-in is recorded while signed out');
select throws_ok($$select log_auth_event('sign_in', 'ama@example.com', 'customer')$$, '42501', null, 'a sign-in is recorded only for the signed-in login');
select pg_temp.act_as_user('c0000000-0000-4000-8000-000000000001');
select lives_ok($$select log_auth_event('sign_in', 'someone-else@example.com', 'customer')$$, 'the signed-in person records their sign-in');
select is((select string_agg(event || ':' || email, ',' order by id) from sign_in_history), 'failed_sign_in:ama@example.com,sign_in:ama@example.com', 'each person sees their own history, under their own email');
select pg_temp.act_as_user('c0000000-0000-4000-8000-000000000002');
select is((select count(*)::int from sign_in_history), 0, 'nobody else sees it');

select * from finish();
rollback;

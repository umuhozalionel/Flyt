-- Step 11: sign in with a phone number or an email for every account kind; one phone per login; "phone verified";
-- 5 wrong tries then a 15-minute wait; phone changes. Run with: npx supabase test db
begin;
-- Step 12: the larger test data (tests/fixtures/test-data.ts), for this transaction only.
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(52);

create function pg_temp.act_as(person text) returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('sub', (select id from auth.users where email = person || '@flyt.test'), 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.as_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'anon', true);
end $$;
create function pg_temp.as_runner() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

-- ── Phone format ──
select pg_temp.as_runner();
select is(app.normal_phone('0788 123 456'), '+250788123456', '0788 123 456 becomes +250788123456');
select is(app.normal_phone('788123456'), '+250788123456', '788123456 becomes +250788123456');
select is(app.normal_phone('+250 788 123 456'), '+250788123456', '+250 788 123 456 becomes +250788123456');
select throws_ok($$select app.normal_phone('0688 123 456')$$, 'P0001', 'Enter a valid Rwandan mobile number', 'not a Rwandan mobile number is refused');
select is((select count(*)::int from (select phone from riders union all select phone from drivers union all select phone from admins where phone is not null) p where phone !~ '^\+2507[2389]\d{7}$'), 0, 'every stored phone is +2507XXXXXXXX');
select is((select count(*)::int from (select phone_verified from riders union all select phone_verified from drivers union all select phone_verified from admins) p where phone_verified), 0, 'every account starts with the phone not verified');
select is((select phone from companies where id = 'co-1'), '+250788600101', 'company contact numbers use the same form');

-- ── Signing in: every account kind, with the phone (any form) or the email ──
select pg_temp.as_anon();
select is(sign_in_check('0788 410 301', 'flyt-dev-only', 'customer'), 'rider-1@flyt.test', 'customer: phone 0788 410 301');
select is(sign_in_check('788410301', 'flyt-dev-only', 'customer'), 'rider-1@flyt.test', 'customer: phone 788410301');
select is(sign_in_check('+250 788 410 301', 'flyt-dev-only', 'customer'), 'rider-1@flyt.test', 'customer: phone +250 788 410 301');
select is(sign_in_check('Rider-1@flyt.test', 'flyt-dev-only', 'customer'), 'rider-1@flyt.test', 'customer: email');
select is(sign_in_check('0788 330 110', 'flyt-dev-only', 'driver'), 'driver-1@flyt.test', 'driver: phone');
select is(sign_in_check('driver-1@flyt.test', 'flyt-dev-only', 'driver'), 'driver-1@flyt.test', 'driver: email');
select is(sign_in_check('0788 200 001', 'flyt-dev-only', 'staff'), 'admin-1@flyt.test', 'platform admin: phone');
select is(sign_in_check('0788 200 002', 'flyt-dev-only', 'staff'), 'admin-2@flyt.test', 'firm admin: phone');
select is(sign_in_check('0788 600 101', 'flyt-dev-only', 'staff'), 'admin-4@flyt.test', 'company admin: phone');
select is(sign_in_check('admin-4@flyt.test', 'flyt-dev-only', 'staff'), 'admin-4@flyt.test', 'company admin: email');

-- ── The same answer for an unknown phone, an unknown email and a wrong password ──
select is(sign_in_check('0788 000 001', 'flyt-dev-only', 'customer'), null, 'unknown phone: no answer');
select is(sign_in_check('nobody@flyt.test', 'flyt-dev-only', 'customer'), null, 'unknown email: no answer');
select is(sign_in_check('0788 410 301', 'wrong password', 'customer'), null, 'wrong password: no answer');
select is(sign_in_check('hello', 'flyt-dev-only', 'customer'), null, 'not a phone or email: no answer');
select pg_temp.as_runner();
select is((select count(*)::int from sign_in_history where event = 'failed_sign_in' and at >= now() and email in ('+250788000001', 'nobody@flyt.test', '+250788410301')), 3, 'failed sign-ins are in the sign-in history under the phone or email typed');
select is((select auth_user_id from sign_in_history where event = 'failed_sign_in' and at >= now() and email = '+250788410301' limit 1), (select id from auth.users where email = 'rider-1@flyt.test'), 'a wrong password is linked to the account in the history');

-- ── 5 wrong tries, then a 15-minute wait ──
select pg_temp.as_anon();
select is(sign_in_check('0788 330 111', 'wrong', 'driver'), null, 'wrong 1');
select is(sign_in_check('0788 330 111', 'wrong', 'driver'), null, 'wrong 2');
select is(sign_in_check('788330111', 'wrong', 'driver'), null, 'wrong 3 (another form, the same login)');
select is(sign_in_check('+250 788 330 111', 'wrong', 'driver'), null, 'wrong 4');
select is(sign_in_check('0788 330 111', 'wrong', 'driver'), null, 'wrong 5');
select throws_ok($$select sign_in_check('0788 330 111', 'flyt-dev-only', 'driver')$$, 'P0429', 'Too many tries. Wait 15 minutes and try again', 'locked: even the right password waits 15 minutes');
select is(sign_in_check('driver-2@flyt.test', 'flyt-dev-only', 'driver'), 'driver-2@flyt.test', 'the email is its own login key');
select pg_temp.as_runner();
select is((select count(*)::int from sign_in_history where event = 'sign_in_locked' and at >= now() and email = '+250788330111'), 1, 'the lock is in the sign-in history');
update app.sign_in_locks set locked_until = now() - interval '1 second' where login = '+250788330111|unknown';
select pg_temp.as_anon();
select is(sign_in_check('0788 330 111', 'flyt-dev-only', 'driver'), 'driver-2@flyt.test', 'after 15 minutes the right password works again');
select pg_temp.as_runner();
select is((select count(*)::int from app.sign_in_locks where login = '+250788330111|unknown'), 0, 'a right password clears the count');
select pg_temp.as_anon();
select is(sign_in_check('0788 000 009', 'x', 'customer') is null and sign_in_check('0788 000 009', 'x', 'customer') is null and sign_in_check('0788 000 009', 'x', 'customer') is null
  and sign_in_check('0788 000 009', 'x', 'customer') is null and sign_in_check('0788 000 009', 'x', 'customer') is null, true, 'an unknown phone counts wrong tries too');
select throws_ok($$select sign_in_check('0788 000 009', 'x', 'customer')$$, 'P0429', null, 'and is locked the same way (nothing tells whether it exists)');

-- ── Server only: the email behind a phone, and code attempts ──
select throws_ok($$select login_email_for('0788 410 301')$$, '42501', null, 'signed out: the email behind a phone is never given');
select pg_temp.act_as('rider-2');
select throws_ok($$select login_email_for('0788 410 301')$$, '42501', null, 'signed in: the email behind a phone is never given');
select throws_ok($$select note_code_attempt('0788 410 301', 'failed_sign_in', 'customer')$$, '42501', null, 'signed in: code attempts are for the server only');
select pg_temp.as_runner();
set local role service_role;
select is(login_email_for('0788 410 301'), 'rider-1@flyt.test', 'the account-code function finds the email of a phone number');
reset role;
insert into admins (id, name, email, phone, role, firm_id) values ('admin-t', 'Grace', 'grace@example.com', '0788 555 901', 'firm_admin', 'firm-2');
set local role service_role;
select is(login_email_for('0788 555 901'), 'grace@example.com', 'invited staff with no login yet: the code goes to the invite email');
reset role;

-- ── One phone per login ──
select throws_ok($$insert into riders (id, name, phone, email) values ('rider-t', 'X', '0788 330 110', 'x@example.com')$$, '23505', null, 'a customer can''t take a driver''s phone');
select throws_ok($$insert into drivers (id, firm_id, name, phone, email, zone) values ('driver-t', 'firm-1', 'X', '0788 200 001', 'y@example.com', 'remera')$$, '23505', null, 'a driver can''t take a platform admin''s phone');
select throws_ok($$insert into admins (id, name, email, phone, role, firm_id) values ('admin-u', 'X', 'z@example.com', '0788 410 301', 'firm_admin', 'firm-1')$$, '23505', null, 'staff can''t take a customer''s phone');
select lives_ok($$insert into admins (id, name, email, phone, role, firm_id) values ('admin-v', 'Aline', 'rider-1@flyt.test', '0788 410 301', 'firm_admin', 'firm-1')$$, 'the same person (same login) may use their number on another account of theirs');

-- ── Phone changes: own Account, and Ops ──
update riders set phone_verified = true, phone_verified_at = now() where id = 'rider-1';
select pg_temp.act_as('rider-1');
select throws_ok($$select change_my_phone('0788 330 110')$$, '23505', null, 'Account: a phone in use by another login is refused');
select is(change_my_phone('0788 555 777'), '+250788555777', 'Account: the customer changes their number');
select pg_temp.as_runner();
select is((select phone || '|' || phone_verified::text || '|' || coalesce(phone_verified_at::text, '-') from riders where id = 'rider-1'), '+250788555777|false|-', 'the new number is not verified');
select ok(exists (select 1 from audit_log where entity = 'riders' and entity_id = 'rider-1' and changes ? 'phone' and changes ? 'phone_verified'), 'the phone change is in the audit log');
select is((select phone from admins where id = 'admin-v'), '+250788410301', 'a team row not linked to the login keeps its number until linked');
select pg_temp.act_as('admin-1');
select throws_ok($$select ops_update_customer('rider-2', 'Eric', '0788 200 002', 'en', 'Customer asked')$$, '23505', null, 'Ops: a customer can''t get another login''s phone');
select is((select phone from set_admin_phone('admin-2', '0788 555 781', 'New number')), '+250788555781', 'Ops: a team member''s phone changes');
select pg_temp.as_anon();
select is(sign_in_check('0788 555 781', 'flyt-dev-only', 'staff'), 'admin-2@flyt.test', 'the new number signs in');

select * from finish();
rollback;

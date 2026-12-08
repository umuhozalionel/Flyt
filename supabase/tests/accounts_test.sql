-- Step 17 (2026-12-08): Ops > Accounts. Run with: npx supabase test db
-- Same rules as tests/accounts.test.ts. admin-1 = platform admin, admin-2 = firm admin (firm-1), rider-20 = a customer.
begin;
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(42);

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
create function pg_temp.uid(person text) returns uuid language sql as $$ select id from auth.users where email = person || '@flyt.test' $$;
create temp table t (name text primary key, value text);
grant all on t to public;
-- Two live sessions for rider-20, to see them end.
insert into auth.sessions (id, user_id, created_at, updated_at) values (gen_random_uuid(), pg_temp.uid('rider-20'), now(), now()), (gen_random_uuid(), pg_temp.uid('rider-20'), now(), now());

-- ── Who can see and act ──
select pg_temp.as_anon();
select throws_ok($$ select ops_accounts() $$, '42501', null, 'signed out: no list');
select throws_ok($$ select give_temp_password('customer', 'rider-20', 'x') $$, '42501', null, 'signed out: no temporary password');
select pg_temp.act_as('rider-20');
select throws_ok($$ select ops_accounts() $$, '42501', null, 'a customer: no list');
select throws_ok($$ select set_account_access('customer', 'rider-21', false, 'x') $$, '42501', null, 'a customer cannot switch access');
select pg_temp.act_as('admin-2');
select throws_ok($$ select ops_accounts() $$, '42501', null, 'a firm admin: no list');
select throws_ok($$ select sign_out_everywhere('driver', 'driver-1', 'x') $$, '42501', null, 'a firm admin cannot sign a driver out');

-- ── The list (platform admin) ──
select pg_temp.act_as('admin-1');
select ok(jsonb_array_length(ops_accounts()) = (select count(*) from riders) + (select count(*) from drivers) + (select count(*) from admins), 'every customer, driver and team row');
select is((select a->>'email' from jsonb_array_elements(ops_accounts()) a where a->>'kind' = 'customer' and a->>'id' = 'rider-20'), 'rider-20@flyt.test', '... with the login email');
select is((select (a->>'hasLogin')::boolean from jsonb_array_elements(ops_accounts()) a where a->>'kind' = 'customer' and a->>'id' = 'rider-20'), true, '... and whether there is a login');
select ok(ops_accounts()::text !~ '\$2[aby]\$' and ops_accounts()::text !~* 'encrypted', 'never a password or its hash');
select throws_ok($$ select set_account_access('customer', 'rider-20', false, '  ') $$, 'P0001', 'Give a reason', 'a reason is needed');
select throws_ok($$ select give_temp_password('staff', 'admin-1', 'test') $$, 'P0001', 'You can''t do this to your own login', 'never on your own login');

-- ── Temporary password ──
insert into t select 'pw', give_temp_password('customer', 'rider-20', 'Lost phone, called support');
select is((select char_length(value) from t where name = 'pw'), 12, 'a 12-character temporary password, returned once');
select ok((select value ~ '^[A-HJ-NP-Za-km-z2-9]{12}$' from t where name = 'pw'), '... without look-alike characters');
select pg_temp.as_runner();
select ok((select encrypted_password = extensions.crypt((select value from t where name = 'pw'), encrypted_password) from auth.users where id = pg_temp.uid('rider-20')), '... stored only as a bcrypt hash');
select is((select must_change_password from riders where id = 'rider-20'), true, '... must be changed at the next sign-in');
select ok((select temp_password_until between now() + interval '23 hours 59 minutes' and now() + interval '24 hours' from riders where id = 'rider-20'), '... works for 24 hours');
select is((select count(*)::int from auth.sessions where user_id = pg_temp.uid('rider-20')), 0, '... and every session ended');
select is(sign_in_check('rider-20@flyt.test', (select value from t where name = 'pw'), 'customer'), 'rider-20@flyt.test', 'the temporary password signs in');
select is(sign_in_check('rider-20@flyt.test', 'flyt-dev-only', 'customer'), null, 'the old password does not');
select pg_temp.act_as('rider-20');
select is(my_login_state(), '{"mustChangePassword": true}'::jsonb, 'the app is told to ask for a new password');
select is(app.rider_id(), null, 'until then the customer can do nothing');
select lives_ok($$ select password_changed() $$, 'they set their own password');
select is(app.rider_id(), 'rider-20', '... and can use the app again');
select pg_temp.as_runner();
select is((select row(must_change_password, temp_password_until)::text from riders where id = 'rider-20'), '(f,)', '... the temporary password rule ends');

-- An unused temporary password stops working after 24 hours.
select pg_temp.act_as('admin-1');
insert into t select 'pw2', give_temp_password('driver', 'driver-1', 'Forgot at the rank');
select pg_temp.as_runner();
update drivers set temp_password_until = now() - interval '1 minute' where id = 'driver-1';
select throws_ok(format($$ select sign_in_check('driver-1@flyt.test', %L, 'driver') $$, (select value from t where name = 'pw2')), 'P0403', null, 'an expired temporary password is refused');

-- ── Access off and on ──
select pg_temp.act_as('admin-1');
select lives_ok($$ select set_account_access('customer', 'rider-21', false, 'Fraud report under review') $$, 'access switched off');
select pg_temp.as_runner();
select is((select access_off_reason from riders where id = 'rider-21'), 'Fraud report under review', '... with the reason');
select is((select banned_until from auth.users where id = pg_temp.uid('rider-21')), 'infinity'::timestamptz, '... Supabase Auth refuses the login and its refresh');
select throws_ok($$ select sign_in_check('rider-21@flyt.test', 'flyt-dev-only', 'customer') $$, 'P0403', 'This account is switched off. Contact Flyt support', '... sign-in says so');
select is(login_email_for('rider-21@flyt.test'), null, '... and no reset code is sent');
select pg_temp.act_as('rider-21');
select is(app.rider_id(), null, '... a session still open can do nothing');
select pg_temp.act_as('admin-1');
select lives_ok($$ select set_account_access('customer', 'rider-21', true, 'Review done') $$, 'access back on');
select pg_temp.as_runner();
select is(sign_in_check('rider-21@flyt.test', 'flyt-dev-only', 'customer'), 'rider-21@flyt.test', '... signs in again');
select ok(exists (select 1 from audit_log where entity = 'riders' and entity_id = 'rider-21' and changes->>'_reason' = 'Fraud report under review' and changes ? 'access_off_at'), 'access changes are audited with the reason');

-- ── Sign out everywhere and reset code ──
insert into auth.sessions (id, user_id, created_at, updated_at) values (gen_random_uuid(), pg_temp.uid('driver-2'), now(), now());
select pg_temp.act_as('admin-1');
select lives_ok($$ select sign_out_everywhere('driver', 'driver-2', 'Phone stolen') $$, 'sign out everywhere');
select pg_temp.as_runner();
select is((select count(*)::int from auth.sessions where user_id = pg_temp.uid('driver-2')), 0, '... every session ended');
select ok(exists (select 1 from audit_log where entity = 'drivers' and entity_id = 'driver-2' and changes->>'_action' = 'signed_out_everywhere' and changes->>'_reason' = 'Phone stolen'), '... audited');
select pg_temp.act_as('admin-1');
select is(note_reset_code('driver', 'driver-3', 'Asked by phone'), 'driver-3@flyt.test', 'reset code: goes to the login email');
select pg_temp.as_runner();
select ok(exists (select 1 from audit_log where entity = 'drivers' and entity_id = 'driver-3' and changes->>'_action' = 'reset_code_sent'), '... audited');

-- ── Firm admins: their own drivers' sign-ins, read only ──
insert into sign_in_history (auth_user_id, email, event, portal) values
  (pg_temp.uid('driver-4'), 'driver-4@flyt.test', 'sign_in', 'driver'),
  (pg_temp.uid('driver-8'), 'driver-8@flyt.test', 'sign_in', 'driver');
select pg_temp.act_as('admin-2');
select is((select count(*)::int from sign_in_history where email = 'driver-4@flyt.test'), 1, 'a firm admin sees their driver''s sign-ins');
select is((select count(*)::int from sign_in_history where email = 'driver-8@flyt.test'), 0, '... not another firm''s');

select * from finish();
rollback;

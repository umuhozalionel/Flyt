-- Phase 9: admin sign-in, authenticator step, team, audit log and Ops management. Run with: npx supabase test db
begin;
-- Step 12: the larger test data (tests/fixtures/test-data.ts), for this transaction only.
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(41);

-- Act as a seeded person. aal2 means they passed the authenticator-app step.
create function pg_temp.act_as(person text, aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('sub', (select id from auth.users where email = person || '@flyt.test'), 'role', 'authenticated', 'aal', aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- method: how the session was opened. 'otp' (an email code) proves the email; 'password' alone does not.
create function pg_temp.act_as_user(uid uuid, aal text default 'aal1', method text default 'otp') returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal,
    'amr', json_build_array(json_build_object('method', method, 'timestamp', 0)))::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.as_runner() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

-- ── The authenticator step for platform admins ──
select pg_temp.act_as('admin-1', 'aal1');
select is((select count(*)::int from trips), 0, 'platform admin without the authenticator step sees no trips');
select is((select count(*)::int from admins), 1, 'platform admin without the authenticator step sees only their own team row');
select throws_ok($$select set_active_plan('Test')$$, '42501', null, 'platform admin without the authenticator step cannot change prices');
select ok((my_admin_status() ->> 'needsMfa')::boolean, 'the app is told to ask for the authenticator code');
select pg_temp.act_as('admin-1', 'aal2');
select ok((select count(*) from trips) > 0, 'after the authenticator step the platform admin sees all trips');
select ok(not (my_admin_status() ->> 'needsMfa')::boolean, 'no authenticator code needed after the step');
select pg_temp.act_as('admin-2', 'aal1');
select ok((select count(*) from trips) > 0, 'a firm admin needs no authenticator step');

-- ── Invite by email, first sign-in links the row ──
select pg_temp.act_as('admin-1');
select lives_ok($$select invite_admin('Grace Test', 'Grace.Test@Example.com', 'firm_admin', 'firm-2')$$, 'platform admin invites a firm admin by email');
select is((select email from admins where name = 'Grace Test'), 'grace.test@example.com', 'the email is stored in lower case');
select throws_ok($$select invite_admin('Grace Again', 'grace.test@example.com', 'firm_admin', 'firm-2')$$, 'P0001', 'This person already has this role', 'the same email cannot get the same role twice');
select throws_ok($$select invite_admin('Bad', 'not-an-email', 'firm_admin', 'firm-2')$$, 'P0001', 'Enter a valid email address', 'a bad email is refused');
select pg_temp.act_as('admin-2');
select throws_ok($$select invite_admin('X', 'x@example.com', 'platform_admin')$$, '42501', null, 'a firm admin cannot invite team members');

select pg_temp.as_runner();
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', 'aaaaaaaa-0000-4000-8000-00000000aaaa', 'authenticated', 'authenticated', 'grace.test@example.com', now(), now(), now());
select pg_temp.act_as_user('aaaaaaaa-0000-4000-8000-00000000aaaa', 'aal1', 'password');
select throws_ok($$select * from claim_admin('ops')$$, '42501', 'First time here? Choose "First time or forgot password" to get a code by email.',
  'a password alone (anyone can sign up with any email) never links an invite');
select pg_temp.act_as_user('aaaaaaaa-0000-4000-8000-00000000aaaa');
select is((select array_agg(role::text) from claim_admin('ops')), array['firm_admin'], 'first sign-in with the email code links the invited row');
select is((select count(*)::int from drivers where firm_id <> 'firm-2'), 0, 'the new firm admin sees only their firm');
select throws_ok($$select * from claim_admin('company')$$, '42501', null, 'no company portal access without a company role');

select pg_temp.as_runner();
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', 'bbbbbbbb-0000-4000-8000-00000000bbbb', 'authenticated', 'authenticated', 'stranger@example.com', now(), now(), now());
select pg_temp.act_as_user('bbbbbbbb-0000-4000-8000-00000000bbbb');
select throws_ok($$select * from claim_admin('ops')$$, '42501', null, 'an email that is not on the team gets no access');
select is((select count(*)::int from trips), 0, 'a stranger sees no trips');

-- ── Deactivate: access ends at once ──
select pg_temp.act_as('admin-1');
select lives_ok($$select set_admin_active((select id from admins where name = 'Grace Test'), false)$$, 'platform admin turns a team member off');
select pg_temp.act_as_user('aaaaaaaa-0000-4000-8000-00000000aaaa');
select is((select count(*)::int from drivers), 0, 'a deactivated admin sees nothing at once');
select throws_ok($$select * from claim_admin('ops')$$, '42501', 'Your access has been turned off. Ask a Flyt platform admin.', 'a deactivated admin is told their access is off');
select pg_temp.act_as('admin-1');
select throws_ok($$select set_admin_active('admin-1', false)$$, 'P0001', 'You cannot turn off your own access', 'nobody turns off their own access');
select lives_ok($$select set_admin_active((select id from admins where name = 'Grace Test'), true)$$, 'and can turn it back on');
select lives_ok($$select update_admin('admin-3', 'Odette N.', 'company_admin', null, 'co-3')$$, 'platform admin changes a role');
select is((select role::text || '/' || company_id from admins where id = 'admin-3'), 'company_admin/co-3', 'the role and company changed');

-- ── Audit log ──
select ok(exists (select 1 from audit_log where entity = 'admins' and entity_id = 'admin-3' and actor_name = 'Ange Uwimana' and changes ? 'role'), 'role change is in the audit log with who did it');
select lives_ok($$select set_firm_fee('firm-1', 15)$$, 'fee change');
select ok(exists (select 1 from audit_log where entity = 'firms' and entity_id = 'firm-1' and changes -> 'fee_percent' ->> 'to' = '15'), 'fee change is in the audit log');
select lives_ok($$select set_driver_approval('driver-2', 'suspended')$$, 'suspension');
select ok(exists (select 1 from audit_log where entity = 'drivers' and entity_id = 'driver-2' and changes -> 'approval' ->> 'to' = 'suspended'), 'suspension is in the audit log');
select throws_ok($$update audit_log set actor_name = 'x'$$, '42501', null, 'the audit log cannot be edited');
select throws_ok($$delete from audit_log$$, '42501', null, 'the audit log cannot be deleted');
select pg_temp.act_as('admin-2');
select is((select count(*)::int from audit_log), 0, 'firm admins cannot read the audit log');

-- ── Management forms ──
select pg_temp.act_as('admin-1');
select lives_ok($$select update_firm('firm-3', '{"status": "active", "hourlyRate": 9000}')$$, 'platform admin edits a firm');
select is((select status::text || '/' || hourly_rate from firms where id = 'firm-3'), 'active/9000', 'firm status and rate changed');
select throws_ok($$select update_firm('firm-3', '{"tin": "12"}')$$, 'P0001', 'TIN must be 9 digits', 'a bad TIN is refused');
select lives_ok($$select set_distance('remera', 'city-centre', 7.5)$$, 'platform admin edits a distance');
select is((select km from place_distances where (from_place, to_place) in (('city-centre', 'remera'), ('remera', 'city-centre'))), 7.5::numeric(5,1), 'the existing row changed, in either order');
select ok((system_health() ->> 'database')::boolean, 'platform admin reads system health');
select pg_temp.act_as('admin-2');
select throws_ok($$select system_health()$$, '42501', null, 'firm admins cannot read system health');
select throws_ok($$select update_firm('firm-1', '{"feePercent": 10}')$$, '42501', null, 'firm admins cannot edit firm details');

select * from finish();
rollback;

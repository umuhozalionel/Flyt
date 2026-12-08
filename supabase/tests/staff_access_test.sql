-- Staff sign-in fix: a platform admin's read-only company view is logged; nobody else can log one. Run with: npx supabase test db
begin;
-- Step 12: the larger test data (tests/fixtures/test-data.ts), for this transaction only.
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(7);

create function pg_temp.act_as(person text, aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('sub', (select id from auth.users where email = person || '@flyt.test'), 'role', 'authenticated', 'aal', aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

select pg_temp.act_as('admin-1');
select lives_ok($$select log_company_view('co-1')$$, 'a platform admin can open a company dashboard read-only');
select is((select count(*)::int from audit_log where action = 'viewed' and entity = 'companies' and entity_id = 'co-1'), 1, 'the view is in the audit log');
select is((select actor_role from audit_log where action = 'viewed' and entity_id = 'co-1' order by at desc limit 1), 'platform_admin', 'the log names a platform admin');
select throws_ok($$select log_company_view('nope')$$, 'P0001', 'Company not found', 'an unknown company is refused');

select pg_temp.act_as('admin-1', 'aal1');
select throws_ok($$select log_company_view('co-1')$$, '42501', null, 'no view without the authenticator step');
select pg_temp.act_as('admin-4');
select throws_ok($$select log_company_view('co-2')$$, '42501', null, 'a company admin cannot view another company');
select pg_temp.act_as('admin-2');
select throws_ok($$select log_company_view('co-1')$$, '42501', null, 'a firm admin cannot view a company dashboard');

select * from finish();
rollback;

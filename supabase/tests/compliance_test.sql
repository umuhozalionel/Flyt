-- Step 20 (2026-12-08): compliance questions and the features they unlock. Run with: npx supabase test db
-- Same rules as tests/compliance.test.ts. admin-1 = platform admin, admin-2 = firm admin, rider-20 = a customer.
begin;
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(33);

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

-- ── Start rows ──
select is((select count(*)::int from compliance_items), 16, '16 questions');
select results_eq($$select authority, count(*)::int from compliance_items group by authority order by authority$$, $$values ('NCSA', 3), ('RRA', 4), ('RURA', 9)$$, '9 RURA, 4 RRA, 3 NCSA');
select is((select item_id from feature_switches where feature = 'publicSharedRides'), 'rura-shared-seats', 'public shared rides wait for the seat-sales question');
select is((select question from compliance_items where id = 'rura-shared-seats'), 'May an app sell individual seats on shared routes, and under which licence?', '... worded as asked');
select is((select array_agg(id order by sort) from compliance_items where authority = 'RURA'), array['rura-tariff', 'rura-platform-licence', 'rura-sole-drivers', 'rura-meter', 'rura-rented-cars', 'rura-bus-licences', 'rura-platform-registration', 'rura-shared-seats', 'rura-driver-moves'], '... after the other RURA questions (Step 21 adds driver moves last)');
select is((select count(*)::int from compliance_items where status <> 'not_asked'), 0, 'all Not asked');
select is((select count(*)::int from feature_switches where enabled), 0, 'every feature switched off');
select is(feature_switches(), '{"liveMeter": false, "driverRecruiting": false, "receiptVat": false, "youthRental": false, "schoolServices": false, "privateOwnerCars": false, "publicSharedRides": false}'::jsonb, 'feature_switches(): all off');

-- ── Who can read and change ──
select pg_temp.as_anon();
select is((feature_switches()->>'liveMeter')::boolean, false, 'signed out: can read which features are on');
select throws_ok($$ select count(*) from compliance_items $$, '42501', null, 'signed out: cannot read the questions');
select pg_temp.act_as('rider-20');
select is((select count(*)::int from compliance_items), 0, 'a customer sees no questions');
select throws_ok($$ select update_compliance_item('rura-meter', 'approved', current_date, null, null) $$, null, null, 'a customer cannot change a question');
select throws_ok($$ select * from set_feature_switch('liveMeter', true) $$, null, null, 'a customer cannot switch a feature');
select pg_temp.act_as('admin-2');
select is((select count(*)::int from feature_switches), 0, 'a firm admin sees no switches');
select throws_ok($$ select update_compliance_item('rura-meter', 'approved', current_date, null, null) $$, null, null, 'a firm admin cannot change a question');
select throws_ok($$ select set_compliance_letter('rura-meter', 'rura-meter/1.pdf', 'x.pdf') $$, null, null, 'a firm admin cannot add a letter');

-- ── A platform admin ──
select pg_temp.act_as('admin-1');
select is((select count(*)::int from compliance_items), 16, 'a platform admin sees every question');
select throws_ok($$ select update_compliance_item('rura-meter', 'asked', null, null, null) $$, 'P0001', 'Give the date the question was asked', 'asked needs the date');
select lives_ok($$ select update_compliance_item('rura-meter', 'answer_received', date '2026-12-01', ' RURA/ICT/2026/7 ', 'Reply received') $$, 'status, date, reference and note saved');
select is((select reference from compliance_items where id = 'rura-meter'), 'RURA/ICT/2026/7', '... reference trimmed');
select throws_ok($$ select * from set_feature_switch('liveMeter', true) $$, 'P0001', 'This feature stays off until its compliance question is Approved', 'cannot switch on before Approved');
select throws_ok($$ select set_compliance_letter('rura-meter', 'other/1.pdf', 'x.pdf') $$, 'P0001', null, 'a letter must sit in its question''s folder');
select lives_ok($$ select set_compliance_letter('rura-meter', 'rura-meter/1.pdf', 'reply.pdf') $$, 'the letter is linked');
select lives_ok($$ select update_compliance_item('rura-meter', 'approved', date '2026-12-01', 'RURA/ICT/2026/7', 'Approved') $$, 'Approved');
select is((feature_switches()->>'liveMeter')::boolean, false, 'Approved alone does not switch the feature on');
select lives_ok($$ select * from set_feature_switch('liveMeter', true) $$, 'switched on once Approved');
select is((feature_switches()->>'liveMeter')::boolean, true, '... and it is on');
select lives_ok($$ select update_compliance_item('rura-meter', 'refused', date '2026-12-01', 'RURA/ICT/2026/7', 'Withdrawn') $$, 'status changed away from Approved');
select is((feature_switches()->>'liveMeter')::boolean, false, '... the feature went off by itself');

-- ── Public shared rides follow their switch ──
select is(app.public_rides_on(), false, 'public rides off');
select pg_temp.as_runner();
update compliance_items set status = 'approved', asked_on = current_date where id = 'rura-shared-seats';
update feature_switches set enabled = true where feature = 'publicSharedRides';
select is(app.public_rides_on(), true, 'public rides on once Approved and switched on');

-- ── Audit ──
select ok(exists (select 1 from audit_log where entity = 'compliance_items' and entity_id = 'rura-meter' and changes->'status'->>'to' = 'approved'), 'question changes are in the audit log');
select ok(exists (select 1 from audit_log where entity = 'feature_switches' and entity_id = 'liveMeter' and changes->'enabled'->>'to' = 'false'), 'switch changes are in the audit log');

select * from finish();
rollback;

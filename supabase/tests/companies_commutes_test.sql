-- Step 10 (approved 2026-12-07): company applications, staff groups (benefits), email invites, who pays what,
-- seats on commute routes, public routes behind the flag, VAT settings. Run with: npx supabase test db
-- The benefit cases below are the same as in tests/companies-commutes.test.ts (lib/benefits.ts): app and database agree.
-- admin-1 = platform admin, admin-4 = company admin of co-1, admin-5 = company admin of co-2, rider-2 = co-1 "All staff" (50%),
-- rider-1 = co-1 "Managers" (full), rider-20 = a customer with an open invite from co-1, rider-21 = a customer with no company.
begin;
-- Step 12: the larger test data (tests/fixtures/test-data.ts), for this transaction only.
\ir fixtures/test_data.psql
create extension if not exists pgtap with schema extensions;
select plan(80);

create function pg_temp.act_as(person text) returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('sub', (select id from auth.users where email = person || '@flyt.test'), 'email', person || '@flyt.test', 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.as_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('role', 'anon', true);
end $$;
create function pg_temp.as_runner() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
-- A Monday next month at a Kigali hour (no trips there yet, so monthly limits start at zero).
create function pg_temp.monday(h integer, plus_days integer default 0) returns timestamptz language sql stable as $$
  select ((d + ((8 - extract(isodow from d)::integer) % 7 + plus_days) * interval '1 day')::date + make_interval(hours => h)) at time zone 'Africa/Kigali'
  from (select (date_trunc('month', now() at time zone 'Africa/Kigali') + interval '1 month')::date as d) x
$$;
create function pg_temp.benefit(kind text, val integer, limit_rwf integer default null, limit_trips integer default null, types public.trip_type[] default null,
  h_from smallint default null, h_to smallint default null, day_list smallint[] default null, is_active boolean default true)
returns public.company_benefits language sql stable as $$
  select ('t', 'co-1', 't', kind, val, limit_rwf, limit_trips, types, h_from, h_to, day_list, is_active, now())::public.company_benefits
$$;
create function pg_temp.book(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision, kind public.trip_type, pay public.payment_method, at timestamptz)
returns public.trips language sql as $$
  select * from public.create_booking_at(lat1, lng1, 'A', lat2, lng2, 'B', kind, pay, null, at)
$$;

-- ── Benefit cases (fare, used Rwf, used trips, type, time) — the same table as the unit test ──
select pg_temp.as_runner();
select is(app.benefit_split(4321, pg_temp.benefit('full', 0), 0, 0, 'private', pg_temp.monday(9)), 4321, 'case 1: full pays the fare');
select is(app.benefit_split(4321, pg_temp.benefit('percent', 50), 0, 0, 'private', pg_temp.monday(9)), 2161, 'case 2: 50% of 4321 = 2161 (half up)');
select is(app.benefit_split(1000, pg_temp.benefit('percent', 33), 0, 0, 'private', pg_temp.monday(9)), 330, 'case 3: 33% of 1000 = 330');
select is(app.benefit_split(1010, pg_temp.benefit('percent', 15), 0, 0, 'private', pg_temp.monday(9)), 152, 'case 4: 15% of 1010 = 152 (151.5 half up)');
select is(app.benefit_split(1500, pg_temp.benefit('amount', 2000), 0, 0, 'private', pg_temp.monday(9)), 1500, 'case 5: amount above the fare pays the fare');
select is(app.benefit_split(5000, pg_temp.benefit('amount', 2000), 0, 0, 'private', pg_temp.monday(9)), 2000, 'case 6: amount below the fare');
select is(app.benefit_split(4000, pg_temp.benefit('percent', 50, 30000), 29000, 3, 'private', pg_temp.monday(9)), 1000, 'case 7: capped by what is left of the monthly Rwf limit');
select is(app.benefit_split(4000, pg_temp.benefit('percent', 50, 30000), 30000, 3, 'private', pg_temp.monday(9)), 0, 'case 8: monthly Rwf limit used up');
select is(app.benefit_split(4000, pg_temp.benefit('full', 0, null, 20), 0, 20, 'private', pg_temp.monday(9)), 0, 'case 9: monthly ride limit used up');
select is(app.benefit_split(4000, pg_temp.benefit('full', 0, null, 20), 0, 19, 'private', pg_temp.monday(9)), 4000, 'case 10: one ride left');
select is(app.benefit_split(4000, pg_temp.benefit('full', 0, null, null, '{airport}'), 0, 0, 'private', pg_temp.monday(9)), 0, 'case 11: ride type not covered');
select is(app.benefit_split(4000, pg_temp.benefit('full', 0, null, null, '{airport}'), 0, 0, 'airport', pg_temp.monday(9)), 4000, 'case 12: ride type covered');
select is(app.benefit_split(4000, pg_temp.benefit('full', 0, null, null, null, 6::smallint, 21::smallint), 0, 0, 'private', pg_temp.monday(22)), 0, 'case 13: outside the hours (22:00)');
select is(app.benefit_split(4000, pg_temp.benefit('full', 0, null, null, null, 6::smallint, 21::smallint), 0, 0, 'private', pg_temp.monday(6)), 4000, 'case 14: from hour is included (06:00)');
select is(app.benefit_split(4000, pg_temp.benefit('full', 0, null, null, null, null, null, '{1,2,3,4,5}'), 0, 0, 'private', pg_temp.monday(10, 5)), 0, 'case 15: Saturday not covered');
select is(app.benefit_split(4000, pg_temp.benefit('full', 0, null, null, null, null, null, null, false), 0, 0, 'private', pg_temp.monday(9)), 0, 'case 16: group switched off');
select is(app.benefit_split(0, pg_temp.benefit('full', 0), 0, 0, 'private', pg_temp.monday(9)), 0, 'case 17: fare 0');

-- ── Applications (public page, signed out) ──
select pg_temp.as_anon();
select throws_ok($$ select apply_company('Kigali Bakers', '12345', 'Ann', 'ann@bakers.rw', '0788 111 222', 10, true) $$, null, 'The TIN has 9 digits', 'an application needs a 9-digit TIN');
select throws_ok($$ select apply_company('Kigali Bakers', '123456789', 'Ann', 'ann@bakers.rw', '0788 111 222', 10, false) $$, null, 'Accept the Terms and Privacy notice', 'an application needs consent');
select throws_ok($$ select apply_company('Akagera Group', '123456789', 'Ann', 'ann@bakers.rw', '0788 111 222', 10, true) $$, null, 'A company with this name has already applied or is on Flyt', 'a name already on Flyt is refused');
select isnt(apply_company('Kigali Bakers', '123 456 789', 'Ann Uwera', 'Ann@Bakers.rw', '0788 111 222', 10, true), null, 'signed out, a company can apply');
select throws_ok($$ select * from companies $$, null, null, 'signed out, nobody can read companies');
select pg_temp.as_runner();
select is((select status::text || ' ' || tin || ' ' || contact_email from companies where name = 'Kigali Bakers'), 'applied 123456789 ann@bakers.rw', 'the application waits as "applied"');

-- ── Approve and reject: platform admins only ──
select pg_temp.act_as('admin-4');
select throws_ok($$ select decide_company((select id from companies where name = 'Kigali Bakers'), true) $$, null, null, 'a company admin cannot approve');
select pg_temp.act_as('admin-1');
select throws_ok($$ select decide_company('co-5', false, '') $$, null, null, 'rejecting needs a reason');
select is((decide_company('co-5', false, 'TIN does not match RRA')).status::text, 'rejected', 'a platform admin rejects with a reason');
select throws_ok($$ select decide_company('co-5', true) $$, null, 'This company is not waiting for a decision', 'a decided application cannot be decided again');
select is((decide_company((select id from companies where name = 'Kigali Bakers'), true)).status::text, 'active', 'a platform admin approves');
select pg_temp.as_runner();
select is((select role::text || ' ' || email from admins where company_id = (select id from companies where name = 'Kigali Bakers')), 'company_admin ann@bakers.rw', 'on approval the contact becomes the company admin');
select is((select count(*)::integer from audit_log where entity = 'companies' and entity_id = 'co-5' and changes::text like '%TIN does not match RRA%'), 1, 'the reject reason is in the audit log');

-- ── Only approved, active companies invite and change groups ──
select pg_temp.act_as('admin-1');
select is((set_company_suspended('co-2', true, 'Unpaid invoice')).status::text, 'suspended', 'a platform admin suspends a company');
select pg_temp.act_as('admin-5');
select throws_ok($$ select invite_staff('co-2', array['x@kivu.rw']) $$, null, 'Only an approved, active company can do this', 'a suspended company cannot invite');
select throws_ok($$ select save_benefit('{"companyId":"co-2","name":"All","kind":"full"}') $$, null, 'Only an approved, active company can do this', 'a suspended company cannot add a group');
select throws_ok($$ select invite_staff('co-1', array['x@kivu.rw']) $$, null, null, 'a company admin cannot invite for another company');
select pg_temp.act_as('admin-1');
select is((set_company_suspended('co-2', false, 'Paid')).status::text, 'active', 'and activates it again');
select pg_temp.act_as('admin-4');
select throws_ok($$ select add_staff('co-1', 'X', '0788 999 111') $$, null, 'Invite staff by email. They accept the invite in the Flyt App', 'adding staff by phone is refused');
select is(invite_staff('co-1', array['rider-21@flyt.test', ' Rider-21@flyt.test ', 'rider-2@flyt.test', 'rider-20@flyt.test'], 'ben-1'), 1, 'invites: staff already linked and open invites are skipped, emails are cleaned');
select throws_ok($$ select invite_staff('co-1', array['not an email']) $$, null, 'Not an email address: not an email', 'a wrong email is refused');
select is((select count(*)::integer from company_invites where company_id = 'co-1'), 2, 'a company admin sees their own invites');
select pg_temp.act_as('admin-5');
select is((select count(*)::integer from company_invites where company_id = 'co-1'), 0, 'another company admin sees none of them');

-- ── Accept links once; only the invited email ──
select pg_temp.act_as('rider-21');
select is((select count(*)::integer from company_invites), 1, 'a customer sees only invites to their own email');
select throws_ok(format('select accept_invite(%L)', (select id from company_invites where email = 'rider-20@flyt.test')), null, 'Invite not found', 'a customer cannot accept someone else''s invite');
select is((accept_invite((select id from company_invites where email = 'rider-21@flyt.test'))).company_id, 'co-1', 'accepting links the customer to the company');
select pg_temp.as_runner();
select is((select benefit_id from riders where id = 'rider-21'), 'ben-1', 'with the group the invite named');
select pg_temp.act_as('rider-21');
select throws_ok(format('select accept_invite(%L)', (select id from company_invites where email = 'rider-21@flyt.test')), null, 'This invite is no longer open', 'an invite links once');
select pg_temp.act_as('admin-5');
select is(invite_staff('co-2', array['rider-21@flyt.test']), 1, 'another company invites the same person');
select pg_temp.act_as('rider-21');
select throws_ok(format('select accept_invite(%L)', (select id from company_invites where email = 'rider-21@flyt.test' and company_id = 'co-2')), null, 'Leave your current company first', 'a linked customer must leave first');
select is((leave_company()).company_id, null, 'a customer can leave their company');
select lives_ok(format('select decline_invite(%L)', (select id from company_invites where email = 'rider-21@flyt.test' and company_id = 'co-2')), 'and decline an invite');
select pg_temp.act_as('admin-4');
select lives_ok(format('select revoke_invite(%L)', (select id from company_invites where email = 'rider-20@flyt.test')), 'a company admin cancels an open invite');
select pg_temp.act_as('rider-20');
select throws_ok(format('select accept_invite(%L)', (select id from company_invites where email = 'rider-20@flyt.test')), null, 'This invite is no longer open', 'a cancelled invite cannot be accepted');

-- ── Who pays what, fixed at booking (remera → kcc) ──
select pg_temp.act_as('rider-2');
select lives_ok($$ select pg_temp.book(-1.9578, 30.1127, -1.9545, 30.093, 'private', 'momo', pg_temp.monday(9)) $$, 'a staff member books');
select is((select (company_pays = (fare * 50 + 50) / 100 and customer_pays = fare - company_pays and payment_method = 'momo' and payment_status = 'pending' and company_id = 'co-1') from trips where rider_id = 'rider-2' and scheduled_for = pg_temp.monday(9)),
  true, 'All staff (50%): the company pays half (half up), the customer the rest by MoMo');
select throws_ok($$ select pg_temp.book(-1.9578, 30.1127, -1.9545, 30.093, 'private', 'company_account', pg_temp.monday(10)) $$, null, null, 'company account is refused when the company pays only part');
select is((select (company_pays, customer_pays)::text from pg_temp.book(-1.9578, 30.1127, -1.9545, 30.093, 'private', 'airtel', pg_temp.monday(22))), '(0,' || (select fare from trips where rider_id = 'rider-2' and scheduled_for = pg_temp.monday(9)) || ')', 'outside the group''s hours the customer pays it all');
select pg_temp.act_as('rider-1');
select is((select (company_pays = fare and customer_pays = 0 and payment_method = 'company_account' and payment_status = 'billed_to_company')
  from pg_temp.book(-1.9578, 30.1127, -1.9545, 30.093, 'private', 'momo', pg_temp.monday(9))), true, 'Managers (full): the company pays it all, billed to the company');
select pg_temp.act_as('rider-21');
select is((select (company_pays, payment_method::text)::text from pg_temp.book(-1.9578, 30.1127, -1.9545, 30.093, 'private', 'momo', pg_temp.monday(9))), '(0,momo)', 'a customer with no company pays it all');
select throws_ok($$ select pg_temp.book(-1.9578, 30.1127, -1.9545, 30.093, 'private', 'company_account', pg_temp.monday(11)) $$, null, null, 'a customer with no company cannot use a company account');
select pg_temp.as_runner();
select is((select count(*)::integer from trips where company_pays + customer_pays <> fare), 0, 'every trip: company part + customer part = fare');

-- ── A later fare change keeps the split ──
update trips set fare = fare - 100 where rider_id = 'rider-2' and scheduled_for = pg_temp.monday(9);
select is((select (company_pays + customer_pays = fare and company_pays = (select ((fare + 100) * 50 + 50) / 100 from trips t where t.id = trips.id)) from trips where rider_id = 'rider-2' and scheduled_for = pg_temp.monday(9)), true, 'a corrected fare keeps the company part (capped) and the customer pays the rest');
update trips set fare = 0, platform_fee = 0 where rider_id = 'rider-1' and scheduled_for = pg_temp.monday(9);
select is((select (company_pays, customer_pays)::text from trips where rider_id = 'rider-1' and scheduled_for = pg_temp.monday(9)), '(0,0)', 'a voided company-paid trip is 0 for both');

-- ── Company invoices show the company part only ──
update trips set status = 'completed', completed_at = pg_temp.monday(9) + interval '20 minutes' where rider_id = 'rider-2' and scheduled_for = pg_temp.monday(9);
select is((select (company_pays > 0 and customer_pays > 0) from trips where rider_id = 'rider-2' and scheduled_for = pg_temp.monday(9)), true, 'the part-paid trip is completed');
select is((select (l->>'fare')::integer from jsonb_array_elements(app.company_lines_for(array(select id from trips where rider_id = 'rider-2' and scheduled_for = pg_temp.monday(9)), to_char(pg_temp.monday(9) at time zone 'Africa/Kigali', 'YYYY-MM'))) l),
  (select company_pays from trips where rider_id = 'rider-2' and scheduled_for = pg_temp.monday(9)), 'the company invoice line is the company part, not the fare');
select pg_temp.act_as('admin-4');
select is((select count(*)::integer from trips where rider_id = 'rider-2' and scheduled_for = pg_temp.monday(22)), 0, 'a company admin does not see a ride the customer paid alone');
select is((select count(*)::integer from trips where rider_id = 'rider-2' and scheduled_for = pg_temp.monday(9)), 1, 'but sees the part-paid ride');

-- ── Seats: a full departure is refused ──
select pg_temp.as_runner();
update commute_routes set seats_per_car = 2 where id = 'route-1';
select pg_temp.act_as('rider-2');
select is((seats_left('route-1', pg_temp.monday(7) + interval '15 minutes')), 2, 'seats left on an empty departure');
select is((select (company_pays = fare and commute_route_id = 'route-1') from pg_temp.book(-1.9578, 30.1127, -1.9545, 30.093, 'shared_commute', 'company_account', pg_temp.monday(7) + interval '15 minutes')), true, 'a seat on the company route is paid by the company');
select pg_temp.act_as('rider-3');
select lives_ok($$ select pg_temp.book(-1.9578, 30.1127, -1.9545, 30.093, 'shared_commute', 'company_account', pg_temp.monday(7) + interval '20 minutes') $$, 'the second seat');
select is((seats_left('route-1', pg_temp.monday(7) + interval '15 minutes')), 0, 'no seats left');
select pg_temp.act_as('rider-1');
select throws_ok($$ select pg_temp.book(-1.9578, 30.1127, -1.9545, 30.093, 'shared_commute', 'company_account', pg_temp.monday(7) + interval '10 minutes') $$, null, 'This departure is full. Pick another time', 'a full departure is refused');
select lives_ok($$ select pg_temp.book(-1.9578, 30.1127, -1.9545, 30.093, 'shared_commute', 'company_account', pg_temp.monday(17) + interval '30 minutes') $$, 'the evening departure still has seats');

-- ── Public routes: hidden and refused while public shared rides are off ──
select pg_temp.as_runner();
insert into commute_routes (id, company_id, name, stops, departure_times, seats_per_car, rider_ids, is_public) values ('route-pub', null, 'Public test', array['kicukiro', 'city-centre'], array['08:00'], 4, '{}', true);
select pg_temp.act_as('rider-21');
select is((select count(*)::integer from commute_routes where id = 'route-pub'), 0, 'a public route is hidden while public shared rides are off');
select throws_ok($$ select pg_temp.book(-1.9706, 30.1044, -1.9441, 30.0619, 'shared_commute', 'momo', pg_temp.monday(8)) $$, null, 'No shared route between these stops', 'and cannot be booked');
select pg_temp.act_as('admin-1');
select throws_ok($$ select set_setting('public_shared_rides', 'true') $$, null, null, 'public shared rides are not switched on from Ops');
select pg_temp.as_runner();
-- Step 20: public shared rides are on once their compliance question is Approved and the switch is on.
update compliance_items set status = 'approved', asked_on = current_date where id = 'rura-platform-licence';
update feature_switches set enabled = true where feature = 'publicSharedRides';
select pg_temp.act_as('rider-21');
select is((select count(*)::integer from commute_routes where id = 'route-pub'), 1, 'once switched on (Compliance), any customer sees a public route');
select is((select (company_pays, customer_pays = fare, payment_method::text)::text from pg_temp.book(-1.9706, 30.1044, -1.9441, 30.0619, 'shared_commute', 'momo', pg_temp.monday(8))), '(0,t,momo)', 'and pays their own seat');

-- ── Tax settings: platform admins only ──
select pg_temp.act_as('admin-2');
select throws_ok($$ select set_firm_vat('firm-1', false) $$, null, null, 'a firm admin cannot change VAT registration');
select pg_temp.act_as('admin-1');
select is((set_firm_vat('flyt-ltd', true)).vat_registered, true, 'Flyt Ltd''s own firm has its own VAT setting');
select throws_ok($$ select set_setting('vat_rate', '60') $$, null, 'The VAT rate is a whole number from 0 to 50%', 'VAT rate is checked');
select lives_ok($$ select set_setting('vat_rate', '18') $$, 'VAT rate saved');

select * from finish();
rollback;

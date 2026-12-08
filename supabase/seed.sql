-- Local start data for Supabase (Step 12), generated from lib/mock-data.ts (scripts/supabase-sql.ts). Loaded by supabase db reset.
-- Names and phone numbers are made up, except Lionel's own staff account (his email; the local test password only).
-- Times are relative to midnight in Kigali today (or to last month for the invoiced trips), so the data always looks current.
-- Local sign-in: email <id>@flyt.test (or the phone number) and the test password (lib/local-accounts.ts).
-- Local only: the seed never reaches a cloud project.

create function pg_temp.at(minutes integer) returns timestamptz language sql stable as $$
  select (date_trunc('day', now() at time zone 'Africa/Kigali') at time zone 'Africa/Kigali') + minutes * interval '1 minute'
$$;
create function pg_temp.last_month_at(minutes integer) returns timestamptz language sql stable as $$
  select (date_trunc('month', (now() at time zone 'Africa/Kigali') - interval '1 month') at time zone 'Africa/Kigali') + minutes * interval '1 minute'
$$;
create function pg_temp.day(days integer) returns date language sql stable as $$
  select (now() at time zone 'Africa/Kigali')::date + days
$$;

-- Only the 5 quick-pick places stay in the local start data (the migration adds 10 for every project).
delete from public.place_distances where from_place not in ('city-centre', 'kacyiru', 'nyamirambo', 'kimihurura', 'airport') or to_place not in ('city-centre', 'kacyiru', 'nyamirambo', 'kimihurura', 'airport');
delete from public.places where id not in ('city-centre', 'kacyiru', 'nyamirambo', 'kimihurura', 'airport');

insert into public.pricing_plans (name, first_km, per_km, shared_seat_percent, is_active) values
  ('Baseline', 1500, 500, 40, false),
  ('Test', 1200, 750, 40, true);

insert into public.airport_zones (place_id, price) values
  ('city-centre', 12000);

update public.pricing_tariff set name = 'RURA taxi cab tariff, Board Decision No. 002/BD/RD-TRP/RURA/015', decided_on = '2015-10-26'::date, airport_first_km = 2500, airport_per_km = 600, waiting_free_minutes = 15, waiting_block_minutes = 15, waiting_block_rwf = 1000 where id = 1;

insert into public.firms (id, name, type, rura_licence_no, licence_expiry, tin, momo_merchant_code, airtel_merchant_code, fee_percent, hourly_rate, daily_rate, status, tips_enabled) values
  ('firm-1', 'Kigali City Cabs Cooperative', 'taxi', 'RURA/TX/2025/0418', pg_temp.day(590), '103847261', '*182*8*1*482910#', '*500*4*2*482911#', 12, null, null, 'active', true),
  ('firm-2', 'Imena Mobility Rentals', 'rental', 'RURA/RN/2025/0281', pg_temp.day(450), '109284735', '*182*8*1*731640#', '*500*4*2*731641#', 12, 12000, 40000, 'active', false);

insert into public.companies (id, name, contact_name, phone, staff_count, status, join_code) values
  ('co-1', 'Akagera Group', 'Solange Mutesi', '+250788600101', 86, 'active', 'AKAGERA-24');

insert into public.riders (id, name, phone, email, language, company_id, saved_places, emergency_contacts, consent_at, created_at) values
  ('rider-1', 'Aline Mukamana', '+250788410301', 'rider-1@flyt.test', 'en', 'co-1', '[{"id":"sp-rider-1-home","label":"Home","placeId":"kimihurura"},{"id":"sp-rider-1-work","label":"Work","placeId":"city-centre"}]'::jsonb, '[]'::jsonb, pg_temp.last_month_at(23580), pg_temp.last_month_at(23580)),
  ('rider-2', 'Eric Niyonzima', '+250788410302', 'rider-2@flyt.test', 'en', 'co-1', '[{"id":"sp-rider-2-home","label":"Home","placeId":"kimihurura"},{"id":"sp-rider-2-work","label":"Work","placeId":"city-centre"}]'::jsonb, '[]'::jsonb, pg_temp.last_month_at(23580), pg_temp.last_month_at(23580)),
  ('rider-13', 'Vestine Nyiraneza', '+250788410313', 'rider-13@flyt.test', 'en', null, '[{"id":"sp-rider-13-home","label":"Home","placeId":"kimihurura"},{"id":"sp-rider-13-work","label":"Work","placeId":"city-centre"}]'::jsonb, '[]'::jsonb, pg_temp.last_month_at(23580), pg_temp.last_month_at(23580)),
  ('rider-14', 'Alain Rukundo', '+250788410314', 'rider-14@flyt.test', 'en', null, '[{"id":"sp-rider-14-home","label":"Home","placeId":"kimihurura"},{"id":"sp-rider-14-work","label":"Work","placeId":"city-centre"}]'::jsonb, '[]'::jsonb, pg_temp.last_month_at(23580), pg_temp.last_month_at(23580));

insert into public.cars (id, firm_id, plate, make, model, colour, year, seats, power, availability, zone) values
  ('car-4', 'firm-1', 'RAE 231 E', 'Nissan', 'Leaf', 'Charcoal', 2023, 4, 'electric', 'available', 'kacyiru'),
  ('car-6', 'firm-1', 'RAD 305 G', 'Kia', 'Niro EV', 'Black', 2025, 4, 'electric', 'available', 'city-centre'),
  ('car-8', 'firm-2', 'RAC 379 I', 'Hyundai', 'Ioniq 5', 'Midnight blue', 2021, 4, 'electric', 'available', 'kimihurura'),
  ('car-12', 'firm-2', 'RAE 527 M', 'Kia', 'Niro EV', 'Black', 2025, 4, 'electric', 'out_of_service', 'nyamirambo'),
  ('car-13', 'flyt-ltd', 'RAF 512 N', 'Toyota', 'Vitz', 'Silver', 2019, 4, 'fuel', 'available', 'kacyiru');

insert into public.drivers (id, firm_id, name, phone, email, rating, status, approval, zone, car_id, suspend_after_trip, tips_opt_in, tip_momo_number) values
  ('driver-4', 'firm-1', 'Beatrice Mukamana', '+250788330113', 'driver-4@flyt.test', 4.9, 'offline', 'approved', 'kacyiru', 'car-4', false, true, '+250788330113'),
  ('driver-8', 'firm-2', 'Florence Mukashyaka', '+250788330117', 'driver-8@flyt.test', 4.9, 'offline', 'approved', 'kimihurura', 'car-8', false, false, null),
  ('driver-6', 'firm-1', 'Claudine Nyirahabimana', '+250788330115', 'driver-6@flyt.test', 5, 'offline', 'pending', 'city-centre', 'car-6', false, false, null),
  ('driver-12', 'firm-2', 'Marie Claire Umutesi', '+250788330121', 'driver-12@flyt.test', 4.5, 'offline', 'suspended', 'nyamirambo', 'car-12', false, false, null),
  ('driver-13', 'flyt-ltd', 'Innocent Habineza', '+250788330122', 'driver-13@flyt.test', 5, 'offline', 'pending', 'kacyiru', 'car-13', false, false, null);

insert into public.documents (id, driver_id, car_id, type, expiry_date, review, reject_reason) values
  ('driver-4-driving_licence', 'driver-4', null, 'driving_licence', pg_temp.day(460), 'on_file', null),
  ('driver-4-national_id', 'driver-4', null, 'national_id', null, 'on_file', null),
  ('driver-4-criminal_record', 'driver-4', null, 'criminal_record', pg_temp.day(170), 'on_file', null),
  ('driver-4-professional_certificate', 'driver-4', null, 'professional_certificate', pg_temp.day(290), 'on_file', null),
  ('driver-8-driving_licence', 'driver-8', null, 'driving_licence', pg_temp.day(460), 'on_file', null),
  ('driver-8-national_id', 'driver-8', null, 'national_id', null, 'on_file', null),
  ('driver-8-criminal_record', 'driver-8', null, 'criminal_record', pg_temp.day(170), 'on_file', null),
  ('driver-8-professional_certificate', 'driver-8', null, 'professional_certificate', pg_temp.day(290), 'on_file', null),
  ('driver-6-driving_licence', 'driver-6', null, 'driving_licence', pg_temp.day(460), 'on_file', null),
  ('driver-6-national_id', 'driver-6', null, 'national_id', null, 'on_file', null),
  ('driver-6-criminal_record', 'driver-6', null, 'criminal_record', pg_temp.day(170), 'missing', null),
  ('driver-6-professional_certificate', 'driver-6', null, 'professional_certificate', pg_temp.day(290), 'on_file', null),
  ('driver-12-driving_licence', 'driver-12', null, 'driving_licence', pg_temp.day(-6), 'on_file', null),
  ('driver-12-national_id', 'driver-12', null, 'national_id', null, 'on_file', null),
  ('driver-12-criminal_record', 'driver-12', null, 'criminal_record', pg_temp.day(170), 'on_file', null),
  ('driver-12-professional_certificate', 'driver-12', null, 'professional_certificate', pg_temp.day(290), 'on_file', null),
  ('driver-13-driving_licence', 'driver-13', null, 'driving_licence', pg_temp.day(460), 'on_file', null),
  ('driver-13-national_id', 'driver-13', null, 'national_id', null, 'on_file', null),
  ('driver-13-criminal_record', 'driver-13', null, 'criminal_record', pg_temp.day(170), 'on_file', null),
  ('driver-13-professional_certificate', 'driver-13', null, 'professional_certificate', pg_temp.day(290), 'on_file', null),
  ('driver-13-owner_permission', 'driver-13', null, 'owner_permission', null, 'missing', null),
  ('car-4-registration', null, 'car-4', 'registration', pg_temp.day(545), 'on_file', null),
  ('car-4-inspection', null, 'car-4', 'inspection', pg_temp.day(160), 'on_file', null),
  ('car-4-insurance', null, 'car-4', 'insurance', pg_temp.day(233), 'on_file', null),
  ('car-6-registration', null, 'car-6', 'registration', pg_temp.day(545), 'on_file', null),
  ('car-6-inspection', null, 'car-6', 'inspection', pg_temp.day(160), 'on_file', null),
  ('car-6-insurance', null, 'car-6', 'insurance', pg_temp.day(233), 'on_file', null),
  ('car-8-registration', null, 'car-8', 'registration', pg_temp.day(545), 'on_file', null),
  ('car-8-inspection', null, 'car-8', 'inspection', pg_temp.day(160), 'on_file', null),
  ('car-8-insurance', null, 'car-8', 'insurance', pg_temp.day(233), 'on_file', null),
  ('car-12-registration', null, 'car-12', 'registration', pg_temp.day(545), 'on_file', null),
  ('car-12-inspection', null, 'car-12', 'inspection', pg_temp.day(-3), 'on_file', null),
  ('car-12-insurance', null, 'car-12', 'insurance', pg_temp.day(233), 'on_file', null),
  ('car-13-registration', null, 'car-13', 'registration', pg_temp.day(545), 'on_file', null),
  ('car-13-inspection', null, 'car-13', 'inspection', pg_temp.day(160), 'on_file', null),
  ('car-13-insurance', null, 'car-13', 'insurance', pg_temp.day(233), 'on_file', null);

insert into public.commute_routes (id, company_id, name, stops, departure_times, seats_per_car, rider_ids) values
  ('route-1', 'co-1', 'Kimihurura to City Centre', array['kimihurura', 'kacyiru', 'city-centre'], array['07:15', '17:30'], 3, array['rider-1', 'rider-2']);

insert into public.trips (id, type, rider_id, company_id, firm_id, driver_id, car_id, pickup, dropoff, distance_km, hire_quantity, scheduled_for, fare, platform_fee, plan_name, status, payment_method, payment_status, receipt_no, rider_rating, rating_tags, rating_comment, driver_rating, cancel_reason, cancelled_by, commute_route_id, created_at, updated_at, assigned_at, accepted_at, arrived_at, started_at, completed_at, cancelled_at, rider_paid_at, paid_at, auto_offer_ended, corrections, voided_at, void_reason, ebm_credit_note_needed) values
  ('FLT-1001', 'private', 'rider-14', null, 'firm-1', 'driver-4', 'car-4', 'kimihurura', 'city-centre', 4, null, null, 3000, 360, 'Baseline', 'completed', 'momo', 'paid', 'EBM-2026-00001', 5, array['Friendly']::text[], null, 5, null, null, null, pg_temp.last_month_at(16380), pg_temp.last_month_at(16409), pg_temp.last_month_at(16382), pg_temp.last_month_at(16383), pg_temp.last_month_at(16389), pg_temp.last_month_at(16390), pg_temp.last_month_at(16404), null, pg_temp.last_month_at(16406), pg_temp.last_month_at(16408), null, '[]'::jsonb, null, null, false),
  ('FLT-1002', 'private', 'rider-1', 'co-1', 'firm-1', 'driver-4', 'car-4', 'kacyiru', 'city-centre', 4.5, null, null, 3250, 390, 'Baseline', 'completed', 'company_account', 'billed_to_company', 'EBM-2026-00002', 5, null, null, 5, null, null, null, pg_temp.last_month_at(19230), pg_temp.last_month_at(19257), pg_temp.last_month_at(19232), pg_temp.last_month_at(19233), pg_temp.last_month_at(19239), pg_temp.last_month_at(19240), pg_temp.last_month_at(19252), null, null, null, null, '[]'::jsonb, null, null, false),
  ('FLT-1003', 'private', 'rider-13', null, 'firm-1', null, null, 'nyamirambo', 'kacyiru', 8, null, null, 6450, 774, 'Test', 'cancelled_by_rider', 'momo', 'pending', null, null, null, null, null, 'Plans changed', 'rider', null, pg_temp.at(-360), pg_temp.at(-356), null, null, null, null, null, pg_temp.at(-356), null, null, null, '[]'::jsonb, null, null, false),
  ('FLT-1004', 'private', 'rider-14', null, 'firm-1', 'driver-4', 'car-4', 'city-centre', 'nyamirambo', 4, null, null, 0, 0, 'Test', 'completed', 'momo', 'paid', 'EBM-2026-00003', 5, null, null, 5, null, null, null, pg_temp.at(-6480), pg_temp.at(-6360), pg_temp.at(-6478), pg_temp.at(-6477), pg_temp.at(-6471), pg_temp.at(-6470), pg_temp.at(-6459), null, pg_temp.at(-6457), pg_temp.at(-6455), null, jsonb_build_array(jsonb_build_object('at', pg_temp.at(-6360), 'byAdminId', 'admin-1', 'fromFare', 3450, 'toFare', 0, 'reason', 'Driver took the wrong customer; the customer was charged by mistake', 'feePercent', 12, 'void', true)), pg_temp.at(-6360), 'Driver took the wrong customer; the customer was charged by mistake', true),
  ('FLT-1005', 'private', 'rider-14', null, 'firm-1', null, null, 'kimihurura', 'city-centre', 4, null, null, 3450, 414, 'Test', 'requested', 'momo', 'pending', null, null, null, null, null, null, null, null, pg_temp.at(590), pg_temp.at(590), null, null, null, null, null, null, null, null, 'ops', '[]'::jsonb, null, null, false);

insert into public.incidents (id, trip_id, type, description, status, notes, reported_by, created_at) values
  ('INC-301', 'FLT-1004', 'complaint', 'Customer was charged for a ride they did not take.', 'closed', array['Trip voided; the firm issues an EBM credit note.']::text[], 'rider', pg_temp.at(-6390));

insert into public.admins (id, name, phone, email, role, firm_id, company_id) values
  ('admin-1', 'Ange Uwimana', '+250788200001', 'admin-1@flyt.test', 'platform_admin', null, null),
  ('admin-2', 'Jean Paul Mugenzi', '+250788200002', 'admin-2@flyt.test', 'firm_admin', 'firm-1', null),
  ('admin-4', 'Solange Mutesi', '+250788200004', 'admin-4@flyt.test', 'company_admin', null, 'co-1');

-- Last month's invoices, worked out by Postgres from the trips above (only the ones in the start data are kept).
do $$
declare last_month text := to_char((now() at time zone 'Africa/Kigali') - interval '1 month', 'YYYY-MM');
begin
  perform app.build_invoices(last_month);
  delete from public.fee_invoices where period = last_month and firm_id not in ('firm-1');
  delete from public.company_invoices where period = last_month and company_id not in ('co-1');
  update public.fee_invoices set status = (case firm_id when 'firm-1' then 'sent' else 'sent' end)::public.invoice_status where period = last_month;
  update public.company_invoices set status = (case company_id when 'co-1' then 'sent' else 'sent' end)::public.invoice_status where period = last_month;
end $$;

-- The chat and tip of the completed trip.
insert into public.chat_messages (trip_id, channel, sender, sender_id, body, quick_reply, created_at) values
  ('FLT-1001', 'rider_driver', 'driver', 'driver-4', 'I''m here', true, pg_temp.last_month_at(16389)),
  ('FLT-1001', 'rider_driver', 'rider', 'rider-14', 'Coming out now', true, pg_temp.last_month_at(16389));
insert into public.tips (trip_id, rider_id, driver_id, amount, rider_sent_at, driver_received_at) values
  ('FLT-1001', 'rider-14', 'driver-4', 1000, pg_temp.last_month_at(16410), pg_temp.last_month_at(16440));

-- Step 10: staff groups (benefits), an open invite, a company waiting for approval, VAT-registered firms.
insert into public.company_benefits (id, company_id, name, kind, value, monthly_limit_rwf, monthly_limit_trips, ride_types, hours_from, hours_to, days) values
  ('ben-1', 'co-1', 'All staff', 'percent', 50, 30000, 20, null, 6, 21, '{1,2,3,4,5}'::smallint[]),
  ('ben-2', 'co-1', 'Managers', 'full', 0, null, null, null, null, null, null);
update public.riders set benefit_id = 'ben-2' where id = 'rider-1';
update public.riders set benefit_id = 'ben-1' where id = 'rider-2';
insert into public.company_invites (company_id, email, benefit_id, invited_by) values
  ('co-1', 'rider-13@flyt.test', 'ben-1', 'admin-4');
insert into public.companies (id, name, contact_name, phone, staff_count, status, join_code, tin, contact_email, consent_at, applied_at) values
  ('co-5', 'Nyungwe Logistics', 'Aimable Kalisa', '+250788600105', 35, 'applied', 'APP-0005', '102345678', 'co-5-contact@flyt.test', pg_temp.at(-840), pg_temp.at(-840));
update public.firms set vat_registered = true where id in ('firm-1', 'firm-2');

-- Local auth users: one per seeded rider, driver and team member.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, phone, phone_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change, phone_change, phone_change_token, email_change_token_current, reauthentication_token)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email, extensions.crypt('flyt-dev-only', extensions.gen_salt('bf')), now(), u.phone, now(),
  '{"provider":"phone","providers":["phone","email"]}', '{}', now(), now(), '', '', '', '', '', '', '', ''
from (values
  ('4764059e-0000-4000-8000-00074764059e', 'rider-1@flyt.test', '250788410301'),
  ('4764059f-0000-4000-8000-00074764059f', 'rider-2@flyt.test', '250788410302'),
  ('a51cae55-0000-4000-8000-0008a51cae55', 'rider-13@flyt.test', '250788410313'),
  ('a51cae56-0000-4000-8000-0008a51cae56', 'rider-14@flyt.test', '250788410314'),
  ('dc5733cf-0000-4000-8000-0008dc5733cf', 'driver-4@flyt.test', '250788330113'),
  ('dc5733d3-0000-4000-8000-0008dc5733d3', 'driver-8@flyt.test', '250788330117'),
  ('dc5733d1-0000-4000-8000-0008dc5733d1', 'driver-6@flyt.test', '250788330115'),
  ('ae8f45e6-0000-4000-8000-0009ae8f45e6', 'driver-12@flyt.test', '250788330121'),
  ('ae8f45e7-0000-4000-8000-0009ae8f45e7', 'driver-13@flyt.test', '250788330122'),
  ('a1e212b5-0000-4000-8000-000ba1e212b5', 'muhozalionel@gmail.com', '250788200000'),
  ('bc127133-0000-4000-8000-0007bc127133', 'admin-1@flyt.test', '250788200001'),
  ('bc127134-0000-4000-8000-0007bc127134', 'admin-2@flyt.test', '250788200002'),
  ('bc127136-0000-4000-8000-0007bc127136', 'admin-4@flyt.test', '250788200004')
) as u(id, email, phone);

insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), id, id::text, 'phone', jsonb_build_object('sub', id::text, 'phone', phone, 'phone_verified', true), now(), now(), now() from auth.users where id in ('4764059e-0000-4000-8000-00074764059e', '4764059f-0000-4000-8000-00074764059f', 'a51cae55-0000-4000-8000-0008a51cae55', 'a51cae56-0000-4000-8000-0008a51cae56', 'dc5733cf-0000-4000-8000-0008dc5733cf', 'dc5733d3-0000-4000-8000-0008dc5733d3', 'dc5733d1-0000-4000-8000-0008dc5733d1', 'ae8f45e6-0000-4000-8000-0009ae8f45e6', 'ae8f45e7-0000-4000-8000-0009ae8f45e7', 'a1e212b5-0000-4000-8000-000ba1e212b5', 'bc127133-0000-4000-8000-0007bc127133', 'bc127134-0000-4000-8000-0007bc127134', 'bc127136-0000-4000-8000-0007bc127136')
union all
select gen_random_uuid(), id, id::text, 'email', jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true), now(), now(), now() from auth.users where id in ('4764059e-0000-4000-8000-00074764059e', '4764059f-0000-4000-8000-00074764059f', 'a51cae55-0000-4000-8000-0008a51cae55', 'a51cae56-0000-4000-8000-0008a51cae56', 'dc5733cf-0000-4000-8000-0008dc5733cf', 'dc5733d3-0000-4000-8000-0008dc5733d3', 'dc5733d1-0000-4000-8000-0008dc5733d1', 'ae8f45e6-0000-4000-8000-0009ae8f45e6', 'ae8f45e7-0000-4000-8000-0009ae8f45e7', 'a1e212b5-0000-4000-8000-000ba1e212b5', 'bc127133-0000-4000-8000-0007bc127133', 'bc127134-0000-4000-8000-0007bc127134', 'bc127136-0000-4000-8000-0007bc127136');

update public.riders r set auth_user_id = u.id from auth.users u where u.email = r.id || '@flyt.test';
update public.drivers d set auth_user_id = u.id from auth.users u where u.email = d.id || '@flyt.test';
update public.admins a set auth_user_id = u.id from auth.users u where u.email = a.id || '@flyt.test';
-- Lionel's own account (row from the migration): his phone, and his local sign-in with the test password.
update public.admins set phone = '+250788200000', auth_user_id = 'a1e212b5-0000-4000-8000-000ba1e212b5' where id = 'admin-owner';

-- Local browser push: the push function inside the local Supabase network, with a dev-only secret.
insert into app.push_settings (function_url, secret) values ('http://supabase_kong_Flyt:8000/functions/v1/push', 'local-dev-push-secret');

-- The events log starts empty too.
delete from public.events;

-- The audit log starts empty: loading start data is not a change anyone made.
alter table public.audit_log disable trigger audit_log_no_update;
delete from public.audit_log;
alter table public.audit_log enable trigger audit_log_no_update;

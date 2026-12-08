import { buildSeed, START_PLACES, type MockDb } from "../lib/mock-data"
import { buildTestData } from "../tests/fixtures/test-data"
import { defaultPlaceData } from "../lib/places"
import { LOCAL_TEST_PASSWORD } from "../lib/local-accounts"
import { EMPTY_TARIFF } from "../lib/pricing"

// SQL generated from the app's own data, so Supabase and local data start from the same rows: supabase/seed.sql (the
// small start data, lib/mock-data.ts) and supabase/tests/fixtures/test_data.psql (the larger test data that each database
// test loads inside its own transaction, tests/fixtures/test-data.ts).
// tests/supabase-sync.test.ts checks the committed files match; run it with UPDATE_SQL=1 to rewrite them.

const q = (value: string) => `'${value.replace(/'/g, "''")}'`
const v = (value: unknown): string => {
  if (value == null) return "null"
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  if (Array.isArray(value)) return value.length ? `array[${value.map((item) => v(item)).join(", ")}]` : "'{}'"
  if (typeof value === "object") return `${q(JSON.stringify(value))}::jsonb`
  return q(String(value))
}

const j = (value: unknown) => `${q(JSON.stringify(value))}::jsonb`

const TIME_FUNCTIONS = `create function pg_temp.at(minutes integer) returns timestamptz language sql stable as $$
  select (date_trunc('day', now() at time zone 'Africa/Kigali') at time zone 'Africa/Kigali') + minutes * interval '1 minute'
$$;
create function pg_temp.last_month_at(minutes integer) returns timestamptz language sql stable as $$
  select (date_trunc('month', (now() at time zone 'Africa/Kigali') - interval '1 month') at time zone 'Africa/Kigali') + minutes * interval '1 minute'
$$;
create function pg_temp.day(days integer) returns date language sql stable as $$
  select (now() at time zone 'Africa/Kigali')::date + days
$$;
`

export function placesSql() {
  const { places, distances: placeDistances } = defaultPlaceData()
  return [
    "-- Reference data: the 10 Kigali places of version 1 and road distances. Generated from lib/places.ts (scripts/supabase-sql.ts).",
    "insert into public.places (id, name, lat, lng) values",
    places.map((place) => `  (${q(place.id)}, ${q(place.name)}, ${place.lat ?? "null"}, ${place.lng ?? "null"})`).join(",\n") + ";",
    "",
    "insert into public.place_distances (from_place, to_place, km) values",
    placeDistances.map((row) => `  (${q(row.from)}, ${q(row.to)}, ${row.km})`).join(",\n") + ";",
    "",
  ].join("\n")
}

/** The fixed moment the seed is built from. Every time in seed.sql is written relative to it, so the demo always looks current. */
export const SEED_REFERENCE = new Date("2026-11-19T08:00:00Z")
/** Password of every local test account. Local Supabase only: the seed never reaches a cloud project. */
export const DEV_PASSWORD = LOCAL_TEST_PASSWORD
export const devEmail = (id: string) => `${id}@flyt.test`
/** SMS code for every seeded phone in local Supabase ([auth.sms.test_otp] in supabase/config.toml). */
export const TEST_OTP = "123456"

const phoneDigits = (phone: string) => `250${phone.replace(/\D/g, "").slice(-9)}`
/** A fixed uuid per seeded person, so auth users and app rows link the same way every reset. */
export function seedUuid(id: string) {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  const hex = hash.toString(16).padStart(8, "0")
  return `${hex}-0000-4000-8000-${id.length.toString(16).padStart(4, "0")}${hex}`
}

/** Everyone with a local sign-in: customers, drivers and team members (Lionel's own row included, with his email). */
export function seedPeople(seed: MockDb = buildSeed(SEED_REFERENCE)) {
  return [
    ...seed.riders.map((row) => ({ id: row.id, phone: row.phone, email: devEmail(row.id) })),
    ...seed.drivers.map((row) => ({ id: row.id, phone: row.phone, email: devEmail(row.id) })),
    ...seed.admins.filter((row) => row.phone && row.email).map((row) => ({ id: row.id, phone: row.phone!, email: row.id === "admin-owner" ? row.email!.toLowerCase() : devEmail(row.id) })),
  ]
}

export function testOtpToml(seed: MockDb = buildSeed(SEED_REFERENCE)) {
  // Local only: the start data's phones and the test data's (tests/db sign in some test-data people by phone code).
  const people = [...seedPeople(seed), ...seedPeople(buildTestData(SEED_REFERENCE, { driversOnline: false }))]
  const phones = [...new Set(people.map((person) => phoneDigits(person.phone)))]
  return phones.map((phone) => `${phone} = "${TEST_OTP}"`).join("\n")
}

interface SeedOptions {
  /** Step 12 start data: dates in last month are written as "day N of last month", so the invoices always find them. */
  lastMonthAnchor?: boolean
  /** Step 12 start data: only these places stay (quick picks); the others are removed locally. */
  keepPlaces?: string[]
  /** Step 12 start data: the events log starts empty, like the audit log. */
  clearEvents?: boolean
  /** Test data: no header functions (the fixture defines them). */
  forFixture?: boolean
}

// Step 12: the start data is small (lib/mock-data.ts), and every driver starts offline.
export function seedSql(seed: MockDb = buildSeed(SEED_REFERENCE), options: SeedOptions = { lastMonthAnchor: true, keepPlaces: START_PLACES, clearEvents: true }) {
  const ref = SEED_REFERENCE
  const kigaliDay = new Date(ref.getTime() + 2 * 3_600_000).toISOString().slice(0, 10)
  const midnight = Date.parse(`${kigaliDay}T00:00:00Z`) - 2 * 3_600_000
  const lastMonth = (() => {
    const [year, month] = kigaliDay.split("-").map(Number)
    return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`
  })()
  const lastMonthStart = Date.parse(`${lastMonth}-01T00:00:00Z`) - 2 * 3_600_000
  const at = (iso: string | undefined) => {
    if (!iso) return "null"
    const kigali = new Date(Date.parse(iso) + 2 * 3_600_000).toISOString()
    if (options.lastMonthAnchor && kigali.startsWith(lastMonth)) return `pg_temp.last_month_at(${Math.round((Date.parse(iso) - lastMonthStart) / 60_000)})`
    return `pg_temp.at(${Math.round((Date.parse(iso) - midnight) / 60_000)})`
  }
  const day = (date: string | undefined) => (date ? `pg_temp.day(${Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${kigaliDay}T00:00:00Z`)) / 86_400_000)})` : "null")
  const rows = (table: string, columns: string[], values: string[][]) => (values.length ? `insert into public.${table} (${columns.join(", ")}) values\n${values.map((row) => `  (${row.join(", ")})`).join(",\n")};\n` : "")
  const out: string[] = []
  if (!options.forFixture)
    out.push(`-- Local start data for Supabase (Step 12), generated from lib/mock-data.ts (scripts/supabase-sql.ts). Loaded by supabase db reset.
-- Names and phone numbers are made up, except Lionel's own staff account (his email; the local test password only).
-- Times are relative to midnight in Kigali today (or to last month for the invoiced trips), so the data always looks current.
-- Local sign-in: email <id>@flyt.test (or the phone number) and the test password (lib/local-accounts.ts).
-- Local only: the seed never reaches a cloud project.

${TIME_FUNCTIONS}`)
  if (options.keepPlaces) {
    const keep = options.keepPlaces.map((id) => q(id)).join(", ")
    out.push(`-- Only the 5 quick-pick places stay in the local start data (the migration adds 10 for every project).
delete from public.place_distances where from_place not in (${keep}) or to_place not in (${keep});
delete from public.places where id not in (${keep});
`)
  }
  out.push(rows("pricing_plans", ["name", "first_km", "per_km", "shared_seat_percent", "is_active"], seed.pricing.plans.map((plan) => [v(plan.name), v(plan.firstKm), v(plan.perKm), v(plan.sharedSeatPercent), v(plan.isActive)])))
  out.push(rows("airport_zones", ["place_id", "price"], seed.pricing.airportZones.map((zone) => [v(zone.placeId), v(zone.price)])))
  // Step 13: the RURA tariff row (the migration makes it empty).
  const tariff = seed.pricing.tariff ?? EMPTY_TARIFF
  out.push(`update public.pricing_tariff set name = ${v(tariff.name)}, decided_on = ${tariff.decidedOn ? `${v(tariff.decidedOn)}::date` : "null"}, airport_first_km = ${v(tariff.airportFirstKm)}, airport_per_km = ${v(tariff.airportPerKm)}, waiting_free_minutes = ${v(tariff.waitingFreeMinutes)}, waiting_block_minutes = ${v(tariff.waitingBlockMinutes)}, waiting_block_rwf = ${v(tariff.waitingBlockRwf)} where id = 1;\n`)
  out.push(rows("firms", ["id", "name", "type", "rura_licence_no", "licence_expiry", "tin", "momo_merchant_code", "airtel_merchant_code", "fee_percent", "hourly_rate", "daily_rate", "status", "tips_enabled"], seed.firms.filter((firm) => firm.id !== "flyt-ltd").map((firm) => [v(firm.id), v(firm.name), v(firm.type), v(firm.ruraLicenceNo), day(firm.licenceExpiry), v(firm.tin), v(firm.momoMerchantCode), v(firm.airtelMerchantCode), v(firm.feePercent), v(firm.hourlyRate), v(firm.dailyRate), v(firm.status), v(!!firm.tipsEnabled)])))
  // Step 10: a company that has applied is added after the trips, with the benefits (below).
  const approved = seed.companies.filter((company) => company.status !== "applied")
  out.push(rows("companies", ["id", "name", "contact_name", "phone", "staff_count", "status", "join_code"], approved.map((company) => [v(company.id), v(company.name), v(company.contactName), v(company.phone), v(company.staffCount), v(company.status), v(company.joinCode)])))
  // Flyt Ltd's firm record (sole drivers) comes from migration 20261207000200, not the seed.
  out.push(rows("riders", ["id", "name", "phone", "email", "language", "company_id", "saved_places", "emergency_contacts", "consent_at", "created_at"], seed.riders.map((rider) => [v(rider.id), v(rider.name), v(rider.phone), v(rider.email), v(rider.language), v(rider.companyId), j(rider.savedPlaces), j(rider.emergencyContacts), at(rider.consentAt), at(rider.createdAt)])))
  out.push(rows("cars", ["id", "firm_id", "plate", "make", "model", "colour", "year", "seats", "power", "availability", "zone"], seed.cars.map((car) => [v(car.id), v(car.firmId), v(car.plate), v(car.make), v(car.model), v(car.colour), v(car.year), v(car.seats), v(car.power), v(car.availability), v(car.zone)])))
  out.push(rows("drivers", ["id", "firm_id", "name", "phone", "email", "rating", "status", "approval", "zone", "car_id", "suspend_after_trip", "tips_opt_in", "tip_momo_number"], seed.drivers.map((driver) => [v(driver.id), v(driver.firmId), v(driver.name), v(driver.phone), v(driver.email), v(driver.rating), v(driver.status), v(driver.approval), v(driver.zone), v(driver.carId), v(!!driver.suspendAfterTrip), v(!!driver.tipsOptIn), v(driver.tipMomoNumber)])))
  const docs = [...seed.drivers.flatMap((driver) => driver.documents.map((doc) => ({ doc, driver: driver.id, car: undefined as string | undefined }))), ...seed.cars.flatMap((car) => car.documents.map((doc) => ({ doc, driver: undefined as string | undefined, car: car.id })))]
  out.push(rows("documents", ["id", "driver_id", "car_id", "type", "expiry_date", "review", "reject_reason"], docs.map(({ doc, driver, car }) => [v(doc.id), v(driver), v(car), v(doc.type), day(doc.expiryDate), v(doc.review), v(doc.rejectReason)])))
  out.push(rows("commute_routes", ["id", "company_id", "name", "stops", "departure_times", "seats_per_car", "rider_ids"], seed.commuteRoutes.map((route) => [v(route.id), v(route.companyId), v(route.name), v(route.stops), v(route.departureTimes), v(route.seatsPerCar), v(route.riderIds)])))
  const voids = seed.trips.some((trip) => trip.voidedAt)
  const tripColumns = ["id", "type", "rider_id", "company_id", "firm_id", "driver_id", "car_id", "pickup", "dropoff", "distance_km", "hire_quantity", "scheduled_for", "fare", "platform_fee", "plan_name", "status", "payment_method", "payment_status", "receipt_no", "rider_rating", "rating_tags", "rating_comment", "driver_rating", "cancel_reason", "cancelled_by", "commute_route_id", "created_at", "updated_at", "assigned_at", "accepted_at", "arrived_at", "started_at", "completed_at", "cancelled_at", "rider_paid_at", "paid_at", "auto_offer_ended", ...(voids ? ["corrections", "voided_at", "void_reason", "ebm_credit_note_needed"] : [])]
  const voidValues = (trip: MockDb["trips"][number]) =>
    voids
      ? [
          trip.corrections?.length
            ? `jsonb_build_array(${trip.corrections.map((item) => `jsonb_build_object('at', ${at(item.at)}, 'byAdminId', ${v(item.byAdminId)}, 'fromFare', ${item.fromFare}, 'toFare', ${item.toFare}, 'reason', ${v(item.reason)}, 'feePercent', ${item.feePercent}, 'void', ${!!item.void})`).join(", ")})`
            : "'[]'::jsonb",
          at(trip.voidedAt),
          v(trip.voidReason),
          v(!!trip.ebmCreditNoteNeeded),
        ]
      : []
  out.push(rows("trips", tripColumns, seed.trips.map((trip) => [v(trip.id), v(trip.type), v(trip.riderId), v(trip.companyId), v(trip.firmId), v(trip.driverId), v(trip.carId), v(trip.pickup), v(trip.dropoff), v(trip.distanceKm), v(trip.hireQuantity), at(trip.scheduledFor), v(trip.fare), v(trip.platformFee), v(trip.planName), v(trip.status), v(trip.paymentMethod), v(trip.paymentStatus), v(trip.receiptNo), v(trip.riderRating), trip.ratingTags ? `${v(trip.ratingTags)}::text[]` : "null", v(trip.ratingComment), v(trip.driverRating), v(trip.cancelReason), v(trip.cancelledBy), v(trip.commuteRouteId), at(trip.createdAt), at(trip.updatedAt), at(trip.assignedAt), at(trip.acceptedAt), at(trip.arrivedAt), at(trip.startedAt), at(trip.completedAt), at(trip.cancelledAt), at(trip.riderPaidAt), at(trip.paidAt), v(trip.autoOfferEnded), ...voidValues(trip)])))
  if (seed.offers.length) out.push(`-- The assigned trip has its 20-second job offer open from the moment the data is loaded.\n` + rows("job_offers", ["id", "trip_id", "driver_id", "status", "created_at", "expires_at"], seed.offers.map((offer) => [v(offer.id), v(offer.tripId), v(offer.driverId), v(offer.status), "now()", "now() + interval '20 seconds'"])))
  out.push(rows("incidents", ["id", "trip_id", "type", "description", "status", "notes", "reported_by", "created_at"], seed.incidents.map((incident) => [v(incident.id), v(incident.tripId), v(incident.type), v(incident.description), v(incident.status), incident.notes.length ? `${v(incident.notes)}::text[]` : "'{}'", v(incident.reportedBy), at(incident.createdAt)])))
  // Seeded team members sign in with an email code (Phase 9); locally the code shows in the local inbox (http://127.0.0.1:54324).
  // The owner's row (admin-owner) comes from the migration, not the seed.
  out.push(rows("admins", ["id", "name", "phone", "email", "role", "firm_id", "company_id"], seed.admins.filter((admin) => admin.id !== "admin-owner").map((admin) => [v(admin.id), v(admin.name), v(admin.phone), v(admin.email), v(admin.role), v(admin.firmId), v(admin.companyId)])))
  // Last month's invoices, worked out by Postgres from the trips above, with the status the app data gives them.
  const feeStatus = seed.feeInvoices.map((invoice) => `when ${v(invoice.firmId)} then ${v(invoice.status)}`).join(" ")
  const companyStatus = seed.companyInvoices.map((invoice) => `when ${v(invoice.companyId)} then ${v(invoice.status)}`).join(" ")
  out.push(`-- Last month's invoices, worked out by Postgres from the trips above${options.lastMonthAnchor ? " (only the ones in the start data are kept)" : ""}.
do $$
declare last_month text := to_char((now() at time zone 'Africa/Kigali') - interval '1 month', 'YYYY-MM');
begin
  perform app.build_invoices(last_month);
${options.lastMonthAnchor ? `  delete from public.fee_invoices where period = last_month and firm_id not in (${seed.feeInvoices.map((invoice) => v(invoice.firmId)).join(", ")});
  delete from public.company_invoices where period = last_month and company_id not in (${seed.companyInvoices.map((invoice) => v(invoice.companyId)).join(", ")});
` : ""}  update public.fee_invoices set status = (case firm_id ${feeStatus} else 'sent' end)::public.invoice_status where period = last_month;
  update public.company_invoices set status = (case company_id ${companyStatus} else 'sent' end)::public.invoice_status where period = last_month;
end $$;
`)
  if (seed.chat.length || seed.tips.length)
    out.push(`-- The chat and tip of the completed trip.\n` +
      rows("chat_messages", ["trip_id", "channel", "sender", "sender_id", "body", "quick_reply", "created_at"], seed.chat.map((m) => [v(m.tripId), v(m.channel), v(m.sender), v(m.senderId), v(m.body), v(m.quickReply), at(m.createdAt)])) +
      rows("tips", ["trip_id", "rider_id", "driver_id", "amount", "rider_sent_at", "driver_received_at"], seed.tips.map((tip) => [v(tip.tripId), v(tip.riderId), v(tip.driverId), v(tip.amount), at(tip.riderSentAt), at(tip.driverReceivedAt)])))
  // Step 10: staff groups, an invite, a company that has applied, VAT-registered firms. After the trips, so the trips
  // above keep the old rule (company account = the company pays it all).
  out.push(`-- Step 10: staff groups (benefits), an open invite, a company waiting for approval, VAT-registered firms.\n` +
    rows("company_benefits", ["id", "company_id", "name", "kind", "value", "monthly_limit_rwf", "monthly_limit_trips", "ride_types", "hours_from", "hours_to", "days"], (seed.benefits ?? []).map((b) => [v(b.id), v(b.companyId), v(b.name), v(b.kind), v(b.value), v(b.monthlyLimitRwf), v(b.monthlyLimitTrips), b.rideTypes ? `${v(b.rideTypes)}::public.trip_type[]` : "null", v(b.hoursFrom), v(b.hoursTo), b.days ? `'{${b.days.join(",")}}'::smallint[]` : "null"])) +
    seed.riders.filter((rider) => rider.benefitId).map((rider) => `update public.riders set benefit_id = ${v(rider.benefitId)} where id = ${v(rider.id)};\n`).join("") +
    rows("company_invites", ["company_id", "email", "benefit_id", "invited_by"], (seed.invites ?? []).map((invite) => [v(invite.companyId), v(invite.email), v(invite.benefitId), v(invite.invitedBy)])) +
    rows("companies", ["id", "name", "contact_name", "phone", "staff_count", "status", "join_code", "tin", "contact_email", "consent_at", "applied_at"], seed.companies.filter((company) => company.status === "applied").map((company) => [v(company.id), v(company.name), v(company.contactName), v(company.phone), v(company.staffCount), v(company.status), v(company.joinCode), v(company.tin), v(company.contactEmail), at(company.consentAt), at(company.appliedAt)])) +
    `update public.firms set vat_registered = true where id in (${seed.firms.filter((firm) => firm.vatRegistered).map((firm) => v(firm.id)).join(", ")});\n`)
  // Auth users for local sign-in. One per seeded person: phone (SMS test code) and a dev email.
  const people = seedPeople(seed)
  const users = people.map((person) => ({ ...person, uuid: seedUuid(person.id), digits: phoneDigits(person.phone) }))
  const owner = seed.admins.find((admin) => admin.id === "admin-owner" && admin.phone)
  out.push(`-- Local auth users: one per seeded rider, driver and team member.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, phone, phone_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change, phone_change, phone_change_token, email_change_token_current, reauthentication_token)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email, extensions.crypt(${q(DEV_PASSWORD)}, extensions.gen_salt('bf')), now(), u.phone, now(),
  '{"provider":"phone","providers":["phone","email"]}', '{}', now(), now(), '', '', '', '', '', '', '', ''
from (values
${users.map((user) => `  (${q(user.uuid)}, ${q(user.email)}, ${q(user.digits)})`).join(",\n")}
) as u(id, email, phone);

insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), id, id::text, 'phone', jsonb_build_object('sub', id::text, 'phone', phone, 'phone_verified', true), now(), now(), now() from auth.users where id in (${users.map((user) => q(user.uuid)).join(", ")})
union all
select gen_random_uuid(), id, id::text, 'email', jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true), now(), now(), now() from auth.users where id in (${users.map((user) => q(user.uuid)).join(", ")});

update public.riders r set auth_user_id = u.id from auth.users u where u.email = r.id || '@flyt.test';
update public.drivers d set auth_user_id = u.id from auth.users u where u.email = d.id || '@flyt.test';
update public.admins a set auth_user_id = u.id from auth.users u where u.email = a.id || '@flyt.test';
${owner ? `-- Lionel's own account (row from the migration): his phone, and his local sign-in with the test password.
update public.admins set phone = ${q(owner.phone!)}, auth_user_id = ${q(seedUuid("admin-owner"))} where id = 'admin-owner';
` : ""}`)
  // Local only: browser push goes to the local push function (supabase functions serve) with a dev secret.
  out.push(`-- Local browser push: the push function inside the local Supabase network, with a dev-only secret.
insert into app.push_settings (function_url, secret) values ('http://supabase_kong_Flyt:8000/functions/v1/push', 'local-dev-push-secret');
`)
  // Loading sample data is not a change anyone made: the audit log starts empty.
  if (options.clearEvents) out.push(`-- The events log starts empty too.\ndelete from public.events;\n`)
  out.push(`-- The audit log starts empty: loading start data is not a change anyone made.
alter table public.audit_log disable trigger audit_log_no_update;
delete from public.audit_log;
alter table public.audit_log enable trigger audit_log_no_update;
`)
  return out.filter(Boolean).join("\n")
}

/** Clears the seeded rows (triggers off while clearing: nothing here is a change anyone made). Lionel's row and Flyt Ltd stay. */
function clearSql() {
  const tables = ["chat_messages", "tips", "notifications", "job_offers", "events", "trip_pins", "trip_shares", "trip_route_points", "reward_points", "lost_items", "favourite_drivers", "invoice_credits", "incidents", "fee_invoices", "company_invoices", "company_invites", "company_benefits", "trips", "commute_routes", "documents", "driver_positions", "driver_seen", "driver_preferences", "drivers", "cars", "riders", "pricing_plans", "airport_zones", "sign_in_history", "push_subscriptions", "notification_mutes", "pricing_changes"]
  return `set local session_replication_role = replica;
${tables.map((table) => `delete from public.${table};`).join("\n")}
delete from public.admins where id <> 'admin-owner';
update public.admins set phone = null, auth_user_id = null where id = 'admin-owner';
delete from public.companies;
delete from public.firms where id <> 'flyt-ltd';
delete from app.push_settings;
delete from app.sign_in_locks;
set local session_replication_role = origin;
delete from auth.users where email like '%@flyt.test' or id = ${q(seedUuid("admin-owner"))};
`
}

/**
 * Step 12: the larger test data for database tests. Each pgTAP file loads it with \\ir fixtures/test_data.psql right
 * after begin, so it replaces the start data inside that test's transaction only (rolled back at the end).
 */
export function fixtureSql() {
  const { places, distances } = defaultPlaceData()
  return `-- Test data for the database tests (Step 12), generated from tests/fixtures/test-data.ts (scripts/supabase-sql.ts).
-- Loaded by each file in supabase/tests inside its own transaction: it replaces the small start data, then is rolled back.
-- Do not edit by hand: UPDATE_SQL=1 npx vitest run tests/supabase-sync.test.ts
\\set QUIET on
${TIME_FUNCTIONS}
-- Clear the start data.
${clearSql()}-- All 10 places of the migration.
insert into public.places (id, name, lat, lng) values
${places.map((place) => `  (${q(place.id)}, ${q(place.name)}, ${place.lat ?? "null"}, ${place.lng ?? "null"})`).join(",\n")}
on conflict (id) do nothing;
insert into public.place_distances (from_place, to_place, km) values
${distances.map((row) => `  (${q(row.from)}, ${q(row.to)}, ${row.km})`).join(",\n")}
on conflict do nothing;

${seedSql(buildTestData(SEED_REFERENCE, { driversOnline: false }), { forFixture: true })}
\\set QUIET off
`
}

/** The app tests against a local Supabase (tests/db) load the test data before they run, and put the start data back after. */
export const loadTestDataSql = () => `begin;\n${fixtureSql()}commit;\n`
export const restoreStartDataSql = () =>
  `begin;\n\\set QUIET on\n${TIME_FUNCTIONS}${clearSql()}-- Accounts the tests signed up are local test accounts too: they go, so the start data is exactly as after a reset.\ndelete from auth.users;\n${seedSql(buildSeed(SEED_REFERENCE), { lastMonthAnchor: true, keepPlaces: START_PLACES, clearEvents: true, forFixture: true })}\\set QUIET off\ncommit;\n`

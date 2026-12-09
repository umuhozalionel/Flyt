import type { DriverMove, RecruitOffer, RecruitSettings } from "./recruiting"
import type { ComplianceItem, FeatureSwitch } from "./compliance"
import { fareSplit, quoteFare } from "./pricing"
import { kigaliDay, kigaliMonth, previousMonth } from "./time"
import { defaultSettings } from "./additions"
import { defaultPlaceData } from "./places"
import { addSignInData, type SignInData } from "./local-accounts"
import type {
  Tariff,
  InvoiceCredit,
  PricingChange,
  DriverPosition,
  FlytEvent,
  RoutePoint,
  AuditEntry,
  Place,
  PlaceDistance,
  AppNotification,
  BonusTarget,
  ChatMessage,
  DriverPreferences,
  FavouriteDriver,
  LostItem,
  NotificationType,
  PushSubscriptionInput,
  Tip,
  AdminUser,
  AppSettings,
  Car,
  CommuteRoute,
  Company,
  CompanyBenefit,
  CompanyInvite,
  CompanyInvoice,
  ComplianceDocument,
  Driver,
  FeeInvoice,
  Firm,
  Incident,
  JobOffer,
  PlaceId,
  PlanName,
  PricingConfig,
  Rider,
  Trip,
} from "./types"
import { companyInvoiceFor, feeInvoiceFor } from "./invoices"

// Start data (Step 12): a small set of records, the same ids as supabase/seed.sql (generated from this file by
// scripts/supabase-sql.ts). Only local data (lib/data/mock.ts) and a local Supabase use it: the cloud never gets it.
// Names and phone numbers are made up, except Lionel's own staff account (his email; local password only).
// Dates are relative to the moment it is built, so it always looks current. Every fare comes from the fare engine.
// Tests start from the larger test data in tests/fixtures/test-data.ts instead.

export interface MockDb extends SignInData {
  version: number
  seededAt: string
  pilotStart: string
  firms: Firm[]
  companies: Company[]
  riders: Rider[]
  drivers: Driver[]
  cars: Car[]
  trips: Trip[]
  offers: JobOffer[]
  commuteRoutes: CommuteRoute[]
  feeInvoices: FeeInvoice[]
  companyInvoices: CompanyInvoice[]
  incidents: Incident[]
  pricing: PricingConfig
  admins: AdminUser[]
  // Phase 6B additions
  pins: Record<string, { pin: string; wrongTries: number }>
  /** Notifications with who they are for ("rider:rider-1", "driver:driver-2", "admin:admin-1"). */
  notifications: (AppNotification & { to: string })[]
  mutes: Record<string, NotificationType[]>
  pushSubscriptions: (PushSubscriptionInput & { to: string })[]
  chat: ChatMessage[]
  favourites: FavouriteDriver[]
  preferences: DriverPreferences[]
  shares: { token: string; tripId: string; revokedAt?: string }[]
  lostItems: LostItem[]
  bonusTargets: BonusTarget[]
  settings: AppSettings
  tips: Tip[]
  // Phase 9: places managed from Ops, the audit log and push settings
  places: Place[]
  distances: PlaceDistance[]
  audit: AuditEntry[]
  pushSettings?: { functionUrl: string; secretSet: boolean }
  /** Phase 10: last GPS positions and trip route points. Optional so samples saved before Phase 10 still load. */
  positions?: DriverPosition[]
  routePoints?: RoutePoint[]
  /** Phase 13: the events log, newest first. Optional so older samples still load. */
  events?: FlytEvent[]
  /** Step 9: credit lines and price changes added from Ops. Optional so older local data still loads. */
  invoiceCredits?: InvoiceCredit[]
  pricingChanges?: PricingChange[]
  /** Phase 13: the key behind the export codes, made once per browser. */
  exportKey?: string
  /** Step 10: company staff groups and email invites. Optional so older local data still loads. */
  benefits?: CompanyBenefit[]
  invites?: CompanyInvite[]
  /** Step 20: compliance questions and the features they unlock. Optional: made from the start rows when missing. */
  compliance?: ComplianceItem[]
  featureSwitches?: FeatureSwitch[]
  /** Step 21: driver recruiting. Optional so older local data still loads. */
  recruitOffers?: RecruitOffer[]
  driverMoves?: DriverMove[]
  recruitSettings?: RecruitSettings
}

/** A fixed 4-digit PIN for each seeded trip, so the data is the same every time. */
export function seedPin(tripId: string) {
  let hash = 0
  for (const char of tripId) hash = (hash * 31 + char.charCodeAt(0)) % 10_000
  return String(hash).padStart(4, "0")
}

/** Step 12: a new version replaces any local data saved in a browser with this start data on its next load. */
export const SEED_VERSION = 10
/** Days since the pilot started when the data is built. Weeks 1 to 4 use Baseline, weeks 5 to 8 use Test. */
export const PILOT_DAY = 33
export const TEST_PLAN_FROM_DAY = 28

const MIN = 60_000

/** Kigali local time (UTC+2) on a given Kigali date, as a UTC Date. */
export function kigaliAt(day: string, hour: number, minute = 0) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + ((hour - 2) * 60 + minute) * MIN)
}

export function dayOffset(day: string, days: number) {
  return kigaliDay(addDaysUtc(day, days))
}
const addDaysUtc = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000)

/** The 5 places of the start data. They are quick picks only (Step 13 brings search for any place in Rwanda). */
export const START_PLACES: PlaceId[] = ["city-centre", "kacyiru", "nyamirambo", "kimihurura", "airport"]

/**
 * Step 13: the latest RURA taxi-cab tariff that could be read: Board Decision No. 002/BD/RD-TRP/RURA/015 of 26 October
 * 2015 (rura.rw). Ordinary taxis Rwf 1,500 the first km and Rwf 500 each further km; airport taxis Rwf 2,500 and Rwf 600;
 * waiting 15 minutes free, then Rwf 1,000 for each 15 minutes. RURA's newer tariff file (2024) is a scan and could not
 * be read: Ops must check these figures ("Tariff not confirmed with RURA" until the Compliance row is Approved).
 */
export const START_TARIFF: Tariff = {
  name: "RURA taxi cab tariff, Board Decision No. 002/BD/RD-TRP/RURA/015",
  decidedOn: "2015-10-26",
  airportFirstKm: 2500,
  airportPerKm: 600,
  waitingFreeMinutes: 15,
  waitingBlockMinutes: 15,
  waitingBlockRwf: 1000,
}

/** Price plans: Baseline follows the tariff's ordinary taxi prices (Step 13). Airport zones keep only places in the start data. */
export const pricingFor = (active: PlanName, zones: PricingConfig["airportZones"]): PricingConfig => ({
  plans: [
    { name: "Baseline", firstKm: 1500, perKm: 500, sharedSeatPercent: 40, isActive: active === "Baseline" },
    { name: "Test", firstKm: 1200, perKm: 750, sharedSeatPercent: 40, isActive: active === "Test" },
  ],
  airportZones: zones,
  tariff: { ...START_TARIFF },
})

/** Every test account's phone number (unique Rwandan mobile numbers, made up). */
export const START_PHONES: Record<string, string> = {
  "admin-owner": "+250788200000",
  "admin-1": "+250788200001",
  "admin-2": "+250788200002",
  "admin-4": "+250788200004",
  "rider-1": "+250788410301",
  "rider-2": "+250788410302",
  "rider-13": "+250788410313",
  "rider-14": "+250788410314",
  "driver-4": "+250788330113",
  "driver-6": "+250788330115",
  "driver-8": "+250788330117",
  "driver-12": "+250788330121",
  "driver-13": "+250788330122",
}

/**
 * Step 12 start data, these records only:
 * staff (4), firms (3), drivers (5, all offline), cars (5), customers (4), companies (2), trips (5), places (5),
 * 1 firm fee invoice, 1 company invoice, 1 incident, and only the chat, notifications and tips these trips need.
 * Price plans, document types, flags and settings stay as they are.
 */
export function buildSeed(now: Date = new Date()): MockDb {
  const today = kigaliDay(now)
  const pilotStart = dayOffset(today, -PILOT_DAY)
  const inDays = (days: number) => dayOffset(today, days)
  const lastMonth = previousMonth(kigaliMonth(now))
  const iso = (date: Date) => date.toISOString()
  const after = (date: Date, minutes: number) => iso(new Date(date.getTime() + minutes * MIN))

  const firms: Firm[] = [
    { id: "firm-1", name: "Kigali City Cabs Cooperative", type: "taxi", ruraLicenceNo: "RURA/TX/2025/0418", licenceExpiry: inDays(590), tin: "103847261", momoMerchantCode: "*182*8*1*482910#", airtelMerchantCode: "*500*4*2*482911#", feePercent: 12, status: "active", vatRegistered: true, tipsEnabled: true },
    { id: "firm-2", name: "Imena Mobility Rentals", type: "rental", ruraLicenceNo: "RURA/RN/2025/0281", licenceExpiry: inDays(450), tin: "109284735", momoMerchantCode: "*182*8*1*731640#", airtelMerchantCode: "*500*4*2*731641#", feePercent: 12, hourlyRate: 12000, dailyRate: 40000, status: "active", vatRegistered: true },
    // Flyt Ltd (flyt_direct) is added by addSignInData below; hidden while privateOwnerCars is off.
  ]

  const companies: Company[] = [
    { id: "co-1", name: "Akagera Group", contactName: "Solange Mutesi", phone: "+250788600101", staffCount: 86, status: "active", joinCode: "AKAGERA-24" },
    { id: "co-5", name: "Nyungwe Logistics", contactName: "Aimable Kalisa", phone: "+250788600105", staffCount: 35, status: "applied", joinCode: "APP-0005", tin: "102345678", contactEmail: "co-5-contact@flyt.test", consentAt: after(now, -1440), appliedAt: after(now, -1440) },
  ]

  const joined = iso(kigaliAt(pilotStart, 9))
  const customer = (id: string, name: string, extra: Partial<Rider> = {}): Rider => ({
    id, name, phone: START_PHONES[id], email: `${id}@flyt.test`, language: "en",
    savedPlaces: [{ id: `sp-${id}-home`, label: "Home", placeId: "kimihurura" }, { id: `sp-${id}-work`, label: "Work", placeId: "city-centre" }],
    emergencyContacts: [], consentAt: joined, createdAt: joined, ...extra,
  })
  const riders: Rider[] = [
    customer("rider-1", "Aline Mukamana", { companyId: "co-1", benefitId: "ben-2" }),
    customer("rider-2", "Eric Niyonzima", { companyId: "co-1", benefitId: "ben-1" }),
    customer("rider-13", "Vestine Nyiraneza"),
    customer("rider-14", "Alain Rukundo"),
  ]

  const doc = (owner: string, type: ComplianceDocument["type"], days?: number, review: ComplianceDocument["review"] = "on_file"): ComplianceDocument => ({ id: `${owner}-${type}`, type, expiryDate: days == null ? undefined : inDays(days), review })
  const driverDocs = (id: string, missing?: ComplianceDocument["type"], expiredLicence = false) => [
    doc(id, "driving_licence", expiredLicence ? -6 : 460),
    doc(id, "national_id", undefined, missing === "national_id" ? "missing" : "on_file"),
    doc(id, "criminal_record", 170, missing === "criminal_record" ? "missing" : "on_file"),
    doc(id, "professional_certificate", 290),
  ]
  const drivers: Driver[] = [
    { id: "driver-4", firmId: "firm-1", name: "Beatrice Mukamana", phone: START_PHONES["driver-4"], email: "driver-4@flyt.test", rating: 4.9, status: "offline", approval: "approved", zone: "kacyiru", carId: "car-4", documents: driverDocs("driver-4"), tipsOptIn: true, tipMomoNumber: START_PHONES["driver-4"] },
    { id: "driver-8", firmId: "firm-2", name: "Florence Mukashyaka", phone: START_PHONES["driver-8"], email: "driver-8@flyt.test", rating: 4.9, status: "offline", approval: "approved", zone: "kimihurura", carId: "car-8", documents: driverDocs("driver-8") },
    // Pending: the criminal record is not on file yet.
    { id: "driver-6", firmId: "firm-1", name: "Claudine Nyirahabimana", phone: START_PHONES["driver-6"], email: "driver-6@flyt.test", rating: 5, status: "offline", approval: "pending", zone: "city-centre", carId: "car-6", documents: driverDocs("driver-6", "criminal_record") },
    // Suspended: the driving licence has expired.
    { id: "driver-12", firmId: "firm-2", name: "Marie Claire Umutesi", phone: START_PHONES["driver-12"], email: "driver-12@flyt.test", rating: 4.5, status: "offline", approval: "suspended", zone: "nyamirambo", carId: "car-12", documents: driverDocs("driver-12", undefined, true) },
    // Flyt Ltd sole driver, pending: everything on file except the car owner's written permission.
    { id: "driver-13", firmId: "flyt-ltd", name: "Innocent Habineza", phone: START_PHONES["driver-13"], email: "driver-13@flyt.test", rating: 5, status: "offline", approval: "pending", zone: "kacyiru", carId: "car-13",
      documents: [...driverDocs("driver-13"), { id: "driver-13-owner_permission", type: "owner_permission", review: "missing" }] },
  ]

  const carDocs = (id: string, inspectionDays = 160) => [doc(id, "registration", 545), doc(id, "inspection", inspectionDays), doc(id, "insurance", 233)]
  const cars: Car[] = [
    { id: "car-4", firmId: "firm-1", plate: "RAE 231 E", make: "Nissan", model: "Leaf", colour: "Charcoal", year: 2023, seats: 4, power: "electric", availability: "available", zone: "kacyiru", documents: carDocs("car-4") },
    { id: "car-6", firmId: "firm-1", plate: "RAD 305 G", make: "Kia", model: "Niro EV", colour: "Black", year: 2025, seats: 4, power: "electric", availability: "available", zone: "city-centre", documents: carDocs("car-6") },
    { id: "car-8", firmId: "firm-2", plate: "RAC 379 I", make: "Hyundai", model: "Ioniq 5", colour: "Midnight blue", year: 2021, seats: 4, power: "electric", availability: "available", zone: "kimihurura", documents: carDocs("car-8") },
    { id: "car-12", firmId: "firm-2", plate: "RAE 527 M", make: "Kia", model: "Niro EV", colour: "Black", year: 2025, seats: 4, power: "electric", availability: "out_of_service", zone: "nyamirambo", documents: carDocs("car-12", -3) },
    { id: "car-13", firmId: "flyt-ltd", plate: "RAF 512 N", make: "Toyota", model: "Vitz", colour: "Silver", year: 2019, seats: 4, power: "fuel", availability: "available", zone: "kacyiru", documents: carDocs("car-13") },
  ]

  // One private commute route for Akagera Group.
  const commuteRoutes: CommuteRoute[] = [
    { id: "route-1", companyId: "co-1", name: "Kimihurura to City Centre", stops: ["kimihurura", "kacyiru", "city-centre"], departureTimes: ["07:15", "17:30"], seatsPerCar: 3, riderIds: ["rider-1", "rider-2"] },
  ]

  // Places: the 5 quick picks, and road distances between them.
  const placeData = defaultPlaceData()
  const places = placeData.places.filter((place) => START_PLACES.includes(place.id))
  const distances = placeData.distances.filter((row) => START_PLACES.includes(row.from) && START_PLACES.includes(row.to))
  const planOn = (day: string): PlanName => (Date.parse(day) - Date.parse(pilotStart) >= TEST_PLAN_FROM_DAY * 86_400_000 ? "Test" : "Baseline")
  const airportZones = [{ placeId: "city-centre" as PlaceId, price: 12000 }]

  // Trips: two completed last month (on the invoices), one cancelled, one voided, one waiting in Dispatch.
  const firm1 = firms[0]
  const priced = (pickup: PlaceId, dropoff: PlaceId, day: string) => {
    const planName = planOn(day)
    const quote = quoteFare({ type: "private", pickup, dropoff, firm: firm1 }, pricingFor(planName, airportZones))
    return { planName, distanceKm: quote.distanceKm, fare: quote.fare, platformFee: fareSplit(quote.fare, firm1.feePercent).platformFee }
  }
  const lastMonthDay = `${lastMonth}-12`
  const ride = (id: string, start: Date, day: string, pickup: PlaceId, dropoff: PlaceId, extra: Partial<Trip>): Trip => {
    const price = priced(pickup, dropoff, day)
    return { id, type: "private", riderId: "rider-14", firmId: "firm-1", pickup, dropoff, ...price, status: "requested", paymentMethod: "momo", paymentStatus: "pending", createdAt: iso(start), updatedAt: iso(start), ...extra }
  }
  const done = (start: Date, rideMinutes: number) => ({
    status: "completed" as const, driverId: "driver-4", carId: "car-4",
    assignedAt: after(start, 2), acceptedAt: after(start, 3), arrivedAt: after(start, 9), startedAt: after(start, 10),
    completedAt: after(start, 10 + rideMinutes), updatedAt: after(start, 15 + rideMinutes), riderRating: 5, driverRating: 5,
  })
  const t1 = kigaliAt(lastMonthDay, 9)
  const t2 = kigaliAt(`${lastMonth}-14`, 8, 30)
  const t3 = kigaliAt(inDays(-1), 18)
  const t4 = kigaliAt(inDays(-5), 12)
  const t5 = new Date(now.getTime() - 10 * MIN)
  const trip1 = ride("FLT-1001", t1, lastMonthDay, "kimihurura", "city-centre", { ...done(t1, 14), paymentStatus: "paid", receiptNo: `EBM-${lastMonth.slice(0, 4)}-00001`, riderPaidAt: after(t1, 26), paidAt: after(t1, 28), ratingTags: ["Friendly"] })
  const trip2 = ride("FLT-1002", t2, `${lastMonth}-14`, "kacyiru", "city-centre", { ...done(t2, 12), riderId: "rider-1", companyId: "co-1", paymentMethod: "company_account", paymentStatus: "billed_to_company", receiptNo: `EBM-${lastMonth.slice(0, 4)}-00002` })
  const trip3 = ride("FLT-1003", t3, inDays(-1), "nyamirambo", "kacyiru", { riderId: "rider-13", status: "cancelled_by_rider", cancelledBy: "rider", cancelReason: "Plans changed", cancelledAt: after(t3, 4), updatedAt: after(t3, 4) })
  const trip4 = ride("FLT-1004", t4, inDays(-5), "city-centre", "nyamirambo", { ...done(t4, 11), paymentStatus: "paid", receiptNo: `EBM-${inDays(-5).slice(0, 4)}-00003`, riderPaidAt: after(t4, 23), paidAt: after(t4, 25) })
  // Voided by a platform admin: fare 0, record kept, an EBM credit note flagged for the firm.
  const voidedAt = after(t4, 120)
  Object.assign(trip4, {
    corrections: [{ at: voidedAt, byAdminId: "admin-1", fromFare: trip4.fare, toFare: 0, reason: "Driver took the wrong customer; the customer was charged by mistake", feePercent: firm1.feePercent, void: true }],
    fare: 0, platformFee: 0, voidedAt, voidReason: "Driver took the wrong customer; the customer was charged by mistake", ebmCreditNoteNeeded: true, updatedAt: voidedAt,
  })
  const trip5 = ride("FLT-1005", t5, today, "kimihurura", "city-centre", { riderId: "rider-14", autoOfferEnded: "ops" })
  const trips = [trip1, trip2, trip3, trip4, trip5]

  // Last month's invoices: one firm fee invoice (Kigali City Cabs) and one company invoice (Akagera Group), both sent.
  const feeInvoices: FeeInvoice[] = [{ id: `FI-${lastMonth}-1`, ...feeInvoiceFor(firm1, trips, lastMonth), status: "sent" }]
  const companyInvoices: CompanyInvoice[] = [{ id: `CI-${lastMonth}-1`, ...companyInvoiceFor("co-1", trips, lastMonth), status: "sent" }]

  const benefits: CompanyBenefit[] = [
    { id: "ben-1", companyId: "co-1", name: "All staff", kind: "percent", value: 50, monthlyLimitRwf: 30000, monthlyLimitTrips: 20, hoursFrom: 6, hoursTo: 21, days: [1, 2, 3, 4, 5], active: true, createdAt: iso(now) },
    { id: "ben-2", companyId: "co-1", name: "Managers", kind: "full", value: 0, active: true, createdAt: iso(now) },
  ]
  const invites: CompanyInvite[] = [{ id: "invite-1", companyId: "co-1", email: "rider-13@flyt.test", benefitId: "ben-1", invitedBy: "admin-4", createdAt: iso(now) }]

  const incidents: Incident[] = [
    { id: "INC-301", tripId: "FLT-1004", type: "complaint", description: "Customer was charged for a ride they did not take.", status: "closed", notes: ["Trip voided; the firm issues an EBM credit note."], reportedBy: "rider", createdAt: after(t4, 90) },
  ]

  const chat: ChatMessage[] = [
    { id: "chat-1", tripId: "FLT-1001", channel: "rider_driver", sender: "driver", senderId: "driver-4", body: "I'm here", quickReply: true, createdAt: after(t1, 9) },
    { id: "chat-2", tripId: "FLT-1001", channel: "rider_driver", sender: "rider", senderId: "rider-14", body: "Coming out now", quickReply: true, createdAt: after(t1, 9) },
  ]
  const tips: Tip[] = [{ id: "tip-1", tripId: "FLT-1001", riderId: "rider-14", driverId: "driver-4", amount: 1000, riderSentAt: after(t1, 30), driverReceivedAt: after(t1, 60) }]
  // No notifications: the "request waiting" notice for FLT-1005 is sent by the app itself after 5 minutes (Postgres the same).
  const notifications: MockDb["notifications"] = []

  const admins: AdminUser[] = [
    // Flyt's owner: the first platform admin of a new cloud project (also added by migration 20261120000400).
    { id: "admin-owner", name: "Lionel Umuhoza", phone: START_PHONES["admin-owner"], email: "Muhozalionel@gmail.com", role: "platform_admin", active: true },
    { id: "admin-1", name: "Ange Uwimana", phone: START_PHONES["admin-1"], email: "admin-1@flyt.test", role: "platform_admin", active: true },
    { id: "admin-2", name: "Jean Paul Mugenzi", phone: START_PHONES["admin-2"], email: "admin-2@flyt.test", role: "firm_admin", firmId: "firm-1", active: true },
    { id: "admin-4", name: "Solange Mutesi", phone: START_PHONES["admin-4"], email: "admin-4@flyt.test", role: "company_admin", companyId: "co-1", active: true },
  ]

  const seed: MockDb = {
    version: SEED_VERSION,
    seededAt: iso(now),
    pilotStart,
    firms,
    companies,
    riders,
    drivers,
    cars,
    trips,
    offers: [] as JobOffer[],
    commuteRoutes,
    feeInvoices,
    companyInvoices,
    benefits,
    invites,
    incidents,
    pricing: pricingFor(planOn(today), airportZones),
    admins,
    pins: Object.fromEntries(trips.map((trip) => [trip.id, { pin: seedPin(trip.id), wrongTries: 0 }])),
    notifications,
    mutes: {},
    pushSubscriptions: [],
    chat,
    favourites: [],
    preferences: [],
    shares: [],
    lostItems: [],
    bonusTargets: [] as BonusTarget[],
    settings: { ...defaultSettings },
    tips,
    places,
    distances,
    audit: [],
  }
  // Flyt Ltd's firm record and an email and password for every test account.
  return addSignInData(seed, today, iso(now))
}

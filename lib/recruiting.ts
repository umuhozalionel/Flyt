import { documentBlocks } from "./documents"
import type { ComplianceDocument, Driver, FirmType, Incident, JobOffer, Rider, Trip } from "./types"

// Step 21 (approved 2026-12-08 with all 8 recommendations): drivers' performance record, "Open to offers", firm
// admins' ranked list and offers to join or rent. The same counting and score as Postgres
// (supabase/migrations/20261209000100_driver_recruiting.sql, app.driver_stats and app.driver_score).

export interface RecruitSettings {
  /** Points for each part; they add up to 100. */
  weights: { rating: number; completion: number; acceptance: number; cancellations: number; experience: number; safety: number }
  /** Minimum record before "Open to offers": completed trips and months on Flyt. */
  minTrips: number
  minMonths: number
  /** Months of trips the record covers. */
  windowMonths: number
  /** Open offers a firm may have at once (one per driver). */
  maxOpenOffers: number
  /** Days an offer stays open before it expires by itself. */
  offerDays: number
  /** Days before the same firm may offer a driver again after a Decline. */
  declineWaitDays: number
  /** Days of notice before a move takes effect. */
  noticeDays: number
  /** Days after a move before the driver can be open to offers again. */
  coolOffDays: number
  /** Declines in 30 days that take the Recruit page away from a firm for 30 days. */
  declineCap: number
}

export const DEFAULT_RECRUIT_SETTINGS: RecruitSettings = {
  weights: { rating: 30, completion: 20, acceptance: 15, cancellations: 15, experience: 10, safety: 10 },
  minTrips: 50,
  minMonths: 2,
  windowMonths: 6,
  maxOpenOffers: 10,
  offerDays: 7,
  declineWaitDays: 30,
  noticeDays: 7,
  coolOffDays: 90,
  declineCap: 5,
}

export type ScoreBand = "top" | "strong" | "good" | "low" | "new"
export type RecruitWant = "join" | "rent"
export type RecruitOfferKind = "join" | "rent"
export type RecruitOfferStatus = "open" | "accepted" | "declined" | "expired" | "withdrawn"
export type DriverMoveStatus = "pending" | "approved" | "done" | "refused"

/** The counts a record is made of (the last 6 months unless said otherwise). */
export interface DriverStats {
  /** Completed trips that count (not voided, at least 0.5 km and 3 minutes). */
  trips: number
  /** Whole months since the driver's first completed trip. */
  months: number
  offersReceived: number
  offersAccepted: number
  /** Trips the driver accepted that ended completed or cancelled by the driver. */
  acceptedTrips: number
  completedTrips: number
  driverCancels: number
  ratingSum: number
  ratedTrips: number
  /** Incidents confirmed against the driver. */
  incidents: number
  docsOk: boolean
}

export interface DriverScore {
  score: number
  band: ScoreBand
  /** Points per part, one decimal. */
  parts: { rating: number; completion: number; acceptance: number; cancellations: number; experience: number; safety: number }
  adjustedRating: number
  /** Average rating as shown to firms: rounded to 0.1 (none without rated trips). */
  rating?: number
  acceptance: number
  completion: number
  cancelsPer100: number
  meetsMinimum: boolean
}

const PRIOR_RATING = 4.5
const PRIOR_TRIPS = 20
const clamp = (value: number) => Math.min(1, Math.max(0, value))
const one = (value: number) => Math.round(value * 10) / 10

/** Score 0-100 and band. Same formula as app.driver_score. */
export function driverScore(stats: DriverStats, settings: RecruitSettings = DEFAULT_RECRUIT_SETTINGS): DriverScore {
  const w = settings.weights
  const adjustedRating = Math.round(((stats.ratingSum + PRIOR_RATING * PRIOR_TRIPS) / (stats.ratedTrips + PRIOR_TRIPS)) * 100) / 100
  const acceptance = stats.offersReceived ? stats.offersAccepted / stats.offersReceived : 1
  const completion = stats.acceptedTrips ? stats.completedTrips / stats.acceptedTrips : 1
  const cancelsPer100 = stats.acceptedTrips ? (stats.driverCancels / stats.acceptedTrips) * 100 : 0
  const parts = {
    rating: one(w.rating * clamp(adjustedRating - 4)),
    completion: one(w.completion * clamp((completion - 0.85) / 0.15)),
    acceptance: one(w.acceptance * clamp((acceptance - 0.5) / 0.5)),
    cancellations: one(w.cancellations * clamp(1 - cancelsPer100 / 10)),
    experience: one((w.experience / 2) * Math.min(stats.trips / 500, 1) + (w.experience / 2) * Math.min(stats.months / 12, 1)),
    safety: one(w.safety * clamp(1 - stats.incidents / 2)),
  }
  const score = one(Object.values(parts).reduce((sum, part) => sum + part, 0))
  const meetsMinimum = stats.trips >= settings.minTrips && stats.months >= settings.minMonths
  const band: ScoreBand = !meetsMinimum ? "new" : score >= 85 ? "top" : score >= 70 ? "strong" : score >= 50 ? "good" : "low"
  return {
    score,
    band,
    parts,
    adjustedRating,
    rating: stats.ratedTrips ? one(stats.ratingSum / stats.ratedTrips) : undefined,
    acceptance: Math.round(acceptance * 1000) / 1000,
    completion: Math.round(completion * 1000) / 1000,
    cancelsPer100: one(cancelsPer100),
    meetsMinimum,
  }
}

/** Bands firm admins may see in the Recruit list (below 50 and "new" are not listed). */
export const LISTED_BANDS: ScoreBand[] = ["top", "strong", "good"]

const DAY = 86_400_000
const minutes = (from?: string, to?: string) => (from && to ? (Date.parse(to) - Date.parse(from)) / 60_000 : 0)

/** A completed trip that counts toward the record: not voided, at least 0.5 km and 3 minutes long. */
export function countsForRecord(trip: Trip) {
  return trip.status === "completed" && !trip.voidedAt && trip.distanceKm >= 0.5 && minutes(trip.startedAt, trip.completedAt) >= 3
}

/** The record's counts, from the trips, offers, incidents and documents (same rules as app.driver_stats). */
export function driverStats(
  driver: Pick<Driver, "id" | "phone"> & { documents?: ComplianceDocument[] },
  data: { trips: Trip[]; offers: JobOffer[]; incidents: Incident[]; riders: Pick<Rider, "id" | "phone">[] },
  now = new Date(),
  settings: RecruitSettings = DEFAULT_RECRUIT_SETTINGS,
): DriverStats {
  const since = new Date(now)
  since.setMonth(since.getMonth() - settings.windowMonths)
  const inWindow = (at?: string) => !!at && Date.parse(at) >= since.getTime() && Date.parse(at) <= now.getTime()
  const mine = data.trips.filter((trip) => trip.driverId === driver.id)
  const counted = mine.filter((trip) => countsForRecord(trip) && inWindow(trip.completedAt))
  const firstDone = mine.filter((trip) => trip.status === "completed" && trip.completedAt).map((trip) => Date.parse(trip.completedAt!))
  const months = firstDone.length ? Math.floor((now.getTime() - Math.min(...firstDone)) / (30.44 * DAY)) : 0
  const offers = data.offers.filter((offer) => offer.driverId === driver.id && inWindow(offer.createdAt) && offer.status !== "pending")
  const accepted = mine.filter((trip) => inWindow(trip.acceptedAt) && ((trip.status === "completed" && !trip.voidedAt) || trip.status === "cancelled_by_driver"))
  // Ratings: a customer counts at most 3 times in each 30-day period; customers with the driver's own phone never.
  const phones = new Map(data.riders.map((rider) => [rider.id, rider.phone]))
  const perBucket = new Map<string, number>()
  let ratingSum = 0
  let ratedTrips = 0
  for (const trip of [...counted].sort((a, b) => Date.parse(a.completedAt!) - Date.parse(b.completedAt!))) {
    if (!trip.riderRating) continue
    if (phones.get(trip.riderId) && phones.get(trip.riderId) === driver.phone) continue
    const key = `${trip.riderId}|${Math.floor(Date.parse(trip.completedAt!) / (30 * DAY))}`
    const used = perBucket.get(key) ?? 0
    if (used >= 3) continue
    perBucket.set(key, used + 1)
    ratingSum += trip.riderRating
    ratedTrips += 1
  }
  const tripIds = new Set(mine.map((trip) => trip.id))
  const today = now.toISOString().slice(0, 10)
  return {
    trips: counted.length,
    months,
    offersReceived: offers.length,
    offersAccepted: offers.filter((offer) => offer.status === "accepted").length,
    acceptedTrips: accepted.length,
    completedTrips: accepted.filter((trip) => trip.status === "completed").length,
    driverCancels: accepted.filter((trip) => trip.status === "cancelled_by_driver").length,
    ratingSum,
    ratedTrips,
    incidents: data.incidents.filter((incident) => incident.tripId && tripIds.has(incident.tripId) && inWindow(incident.confirmedAt)).length,
    docsOk: !(driver.documents ?? []).some((doc) => documentBlocks(doc, today)),
  }
}

/** "Aline M.": first name and the first letter of the last name, for the Recruit list before a driver accepts. */
export function maskedName(name: string) {
  const parts = name.trim().split(/\s+/)
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0]
}

/** Settings check (same as public.set_recruit_settings). */
export function checkRecruitSettings(settings: RecruitSettings): string | undefined {
  const w = Object.values(settings.weights)
  if (w.some((value) => !Number.isInteger(value) || value < 0 || value > 100)) return "Each weight is a whole number from 0 to 100"
  if (w.reduce((sum, value) => sum + value, 0) !== 100) return "The weights must add up to 100"
  const days = [settings.offerDays, settings.declineWaitDays, settings.noticeDays, settings.coolOffDays]
  if (days.some((value) => !Number.isInteger(value) || value < 0 || value > 365)) return "Days are whole numbers from 0 to 365"
  if (!Number.isInteger(settings.minTrips) || settings.minTrips < 0 || !Number.isInteger(settings.minMonths) || settings.minMonths < 0) return "The minimum record is whole numbers"
  if (!Number.isInteger(settings.maxOpenOffers) || settings.maxOpenOffers < 1 || settings.maxOpenOffers > 100) return "Open offers per firm: 1 to 100"
  if (!Number.isInteger(settings.declineCap) || settings.declineCap < 1) return "Declines before a pause: 1 or more"
  if (!Number.isInteger(settings.windowMonths) || settings.windowMonths < 1 || settings.windowMonths > 24) return "The record covers 1 to 24 months"
  return undefined
}

// ── What the screens get ─────────────────────────────────────────────────────────────────────────────────────

/** An offer as the driver sees it. */
export interface DriverOfferView {
  id: string
  firmId: string
  firmName: string
  firmType: FirmType
  kind: RecruitOfferKind
  carId?: string
  /** "Toyota Corolla". */
  car?: string
  weeklyRwf?: number
  depositRwf?: number
  startOn?: string
  note?: string
  status: RecruitOfferStatus
  createdAt: string
  expiresAt: string
  answeredAt?: string
}

/** The driver's own Record tab. */
export interface MyRecord {
  stats: DriverStats
  score: DriverScore
  settings: RecruitSettings
  /** The Compliance question is Approved and recruiting is switched on. */
  recruitingOn: boolean
  open: { on: boolean; wants: RecruitWant[]; zones: string[]; since?: string; blockedUntil?: string }
  offers: DriverOfferView[]
  move?: { id: string; status: DriverMoveStatus; toFirm: string; noticeUntil: string }
}

/** One open driver in the Recruit list (firm admins: no contact details, no current firm, no exact score). */
export interface RecruitRow {
  driverId: string
  name: string
  /** Platform admins only. */
  firmName?: string
  score?: number
  band: ScoreBand
  rating?: number
  ratedTrips: number
  trips: number
  months: number
  completion: number
  cancelsPer100: number
  wants: RecruitWant[]
  zones: string[]
  /** This firm's latest offer to the driver. */
  myOffer?: RecruitOfferStatus
  canOffer: boolean
}

export interface RecruitOfferRow {
  id: string
  firmId: string
  firmName: string
  driverId: string
  /** Full name, phone and email only once the driver accepted (platform admins: always). */
  driverName: string
  driverPhone?: string
  driverEmail?: string
  kind: RecruitOfferKind
  weeklyRwf?: number
  startOn?: string
  status: RecruitOfferStatus
  createdAt: string
  expiresAt: string
  answeredAt?: string
}

export interface DriverMoveRow {
  id: string
  driverId: string
  driverName: string
  fromFirm: string
  toFirm: string
  fromFirmId: string
  toFirmId: string
  kind: RecruitOfferKind
  status: DriverMoveStatus
  noticeUntil: string
  createdAt: string
  doneAt?: string
}

export interface RecruitActivity {
  offers: RecruitOfferRow[]
  moves: DriverMoveRow[]
  /** This firm can't recruit until then (too many declines). */
  blockedUntil?: string
  settings: RecruitSettings
}

export interface RecruitOfferInput {
  driverId: string
  kind: RecruitOfferKind
  carId?: string
  weeklyRwf?: number
  depositRwf?: number
  startOn?: string
  note?: string
}

/** Stored offer (local data; Postgres: public.recruit_offers). */
export interface RecruitOffer {
  id: string
  firmId: string
  driverId: string
  kind: RecruitOfferKind
  carId?: string
  weeklyRwf?: number
  depositRwf?: number
  startOn?: string
  note?: string
  status: RecruitOfferStatus
  createdBy?: string
  createdAt: string
  expiresAt: string
  answeredAt?: string
  withdrawReason?: string
}

/** Stored move (local data; Postgres: public.driver_moves). */
export interface DriverMove {
  id: string
  driverId: string
  offerId?: string
  fromFirm: string
  toFirm: string
  kind: RecruitOfferKind
  status: DriverMoveStatus
  noticeUntil: string
  decidedBy?: string
  decidedAt?: string
  refuseReason?: string
  doneAt?: string
  createdAt: string
}

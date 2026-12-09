import { ACCESS_OFF, accountReason, makeTempPassword, MustChangePasswordError, TEMP_EXPIRED, TEMP_PASSWORD_HOURS, type AccountKind, type LoginAccount } from "../accounts"
import { checkComplianceInput, effectiveSwitches, REGULATED_FEATURES, startComplianceItems, startFeatureSwitches, switchOnBlocked, type RegulatedFeature } from "../compliance"
import { documentBlocks } from "../documents"
import { checkRecruitSettings, DEFAULT_RECRUIT_SETTINGS, driverScore, driverStats, LISTED_BANDS, maskedName, type RecruitOffer, type RecruitRow, type RecruitSettings } from "../recruiting"
import { riderForDriver } from "../driver"
import { pickupEtas, pickupMinutes } from "../eta"
import { driverKmToPickup, type GpsContext } from "../gps"
import { makeJoinCode } from "../company"
import { canInvoicePeriod, generateInvoices, nextInvoiceStatus } from "../invoices"
import { kigaliDay, kigaliMonth } from "../time"
import { keepSplit, splitFare } from "../benefits"
import { departureFor } from "../commute"
import { buildDocuments, isWholeRwf, normalizePlate } from "../fleet"
import { isEmailLogin, normalizePhone } from "../format"
import { feePercentOf, suggestDrivers } from "../ops"
import { autoOfferApplies, countdownText, pickAutoDriver, seenRecently } from "../auto-offer"
import { LAST_POSITION_MS, PAUSE_ALERT_MINUTES, pauseAlertDue, totalPausedSeconds } from "../live-trip"
import { buildSeed, SEED_VERSION, type MockDb } from "../mock-data"
import { CUSTOMER_KEY, DRIVER_KEY } from "../app-access"
import { newAccount, passwordMatches, type LocalAccount } from "../local-accounts"
import { deviceId } from "../device-id"
import { checkTariff, EMPTY_TARIFF, FareError, fareSplit, firmsOffering, quoteFare, quoteFareAt } from "../pricing"
import { knownRoute } from "../geo-search"
import type { LngLat } from "../map"
import { inRwanda } from "../rwanda-border"
import { assertMove, reassignableStatuses } from "../trip-rules"
import { bonusProgress, busyAreas, chatOpen, chatRole, checkTipAmount, defaultSettings, hasPhoneNumber, HEADING_HOME_MAX_HOURS, isVerifiedRider, LOST_ITEM_CHAT_HOURS, LOST_ITEM_DAYS, newPin, PIN_MAX_TRIES, preferencesOf, rewardPoints, tipOpen } from "../additions"
import { seedPin } from "../mock-data"
import { hashOf } from "../map"
import { setPlaceData } from "../places"
import type { AdminUser, AppNotification, AppSettings, ArchiveKind, AuditEntry, Car, CommuteRoute, CompanyBenefit, CompanyInvite, DistanceSource, DriverPosition, RoutePoint, Company, Driver, Firm, FlytEvent, InvoiceCredit, JobOffer, NotificationType, PricingChange, Rider, Trip, TripStatus, Viewer } from "../types"
import type { AdminPortal, AuthPortal, DataSource, QuoteInput, RideQuote, SignInEventType, Topic } from "./types"

// Mock data source: a client-side store seeded from lib/mock-data.ts.
// It is saved to localStorage and every change is broadcast, so the rider app, driver app,
// Ops and the company portal stay in sync in this tab and in other open tabs.

const STORAGE_KEY = "flyt-mock-db"
const CHANNEL = "flyt-mock"
const isBrowser = typeof window !== "undefined"

let db: MockDb | undefined
const listeners = new Set<{ topics: Topic[]; callback: () => void }>()
let channel: BroadcastChannel | undefined

function readStorage(): MockDb | undefined {
  if (!isBrowser) return undefined
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as MockDb
    // Step 12: data saved by an older version is replaced by the start data on the next load.
    return parsed.version === SEED_VERSION ? parsed : undefined
  } catch {
    return undefined
  }
}

function writeStorage(value: MockDb) {
  if (!isBrowser) return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
  } catch {
    // Storage full or blocked: local data keeps working in this tab only.
  }
}

function notifyLocal(topics: Topic[]) {
  for (const listener of listeners) if (listener.topics.some((topic) => topics.includes(topic))) listener.callback()
}

function ensureChannel() {
  if (!isBrowser || channel || typeof BroadcastChannel === "undefined") return
  channel = new BroadcastChannel(CHANNEL)
  channel.onmessage = (event: MessageEvent<Topic[]>) => {
    db = readStorage() ?? db
    if (db && event.data.includes("places")) setPlaceData({ places: db.places, distances: db.distances })
    notifyLocal(event.data)
  }
}

// Step 6: with no server, one open Flyt tab runs the 5-second job (offers that ran out go to the next driver; waiting
// trips go to drivers who came online). Tabs take turns through a small lock so only one tab runs it at a time.
const TICK_MS = 5000
const TICK_KEY = "flyt-local-ticker"
const tabId = Math.random().toString(36).slice(2)
let ticker: ReturnType<typeof setInterval> | undefined

function ensureTicker() {
  if (!isBrowser || ticker) return
  ticker = setInterval(() => {
    const now = Date.now()
    try {
      const lock = JSON.parse(localStorage.getItem(TICK_KEY) ?? "null") as { id: string; at: number } | null
      if (lock && lock.id !== tabId && now - lock.at < TICK_MS * 2) return
      localStorage.setItem(TICK_KEY, JSON.stringify({ id: tabId, at: now }))
    } catch {
      // Storage blocked: this tab runs the job for itself.
    }
    db = readStorage() ?? db
    if (db) expireOffers()
  }, TICK_MS)
}

function store(): MockDb {
  ensureChannel()
  ensureTicker()
  if (!db) {
    db = readStorage()
    if (!db) {
      db = buildSeed(new Date())
      writeStorage(db)
    }
    setPlaceData({ places: db.places, distances: db.distances })
  }
  return db
}

function commit(topics: Topic[]) {
  if (db) writeStorage(db)
  notifyLocal(topics)
  channel?.postMessage(topics)
}

const clone = <T,>(value: T): T => structuredClone(value)
const delay = (ms = 180) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const nowIso = () => new Date().toISOString()

// ── Notifications (Phase 6B). The same events and texts as the Postgres triggers. ─────────
const viewerKey = (viewer: Viewer) => `${viewer.kind}:${viewer.id}`

function notify(to: string | undefined, type: NotificationType, title: string, body: string, dedupe: string, tripId?: string) {
  if (!to) return
  const s = store()
  if ((s.mutes[to] ?? []).includes(type)) return
  if (s.notifications.some((item) => item.to === to && item.id === `${to}|${dedupe}`)) return
  s.notifications.unshift({ id: `${to}|${dedupe}`, to, type, title, body, tripId, createdAt: nowIso() })
  // Keep the local store small.
  if (s.notifications.length > 400) s.notifications.length = 400
}

const riderKey = (trip: Trip) => `rider:${trip.riderId}`
const driverKey = (driverId?: string) => (driverId ? `driver:${driverId}` : undefined)
const firstNameOf = (driverId?: string) => store().drivers.find((item) => item.id === driverId)?.name.split(/\s+/)[0] ?? "Your driver"

/** Admins to tell about a trip: firm admins of its firm, and company admins of a company-billed trip (rule b). */
function adminKeysFor(trip: Trip | undefined) {
  if (!trip) return []
  return store()
    .admins.filter((admin) => (admin.role === "firm_admin" && admin.firmId === trip.firmId) || (admin.role === "company_admin" && !!trip.companyId && admin.companyId === trip.companyId))
    .map((admin) => `admin:${admin.id}`)
}

/** The trip's one PIN: made at booking, never re-made. Seeded trips get a fixed one from their id. */
function tripPinOf(tripId: string) {
  const s = store()
  if (!s.trips.some((item) => item.id === tripId)) return undefined
  return (s.pins[tripId] ??= { pin: seedPin(tripId), wrongTries: 0 }).pin
}

const endedStatuses: TripStatus[] = ["completed", "cancelled_by_rider", "cancelled_by_driver", "no_driver_found"]

function tripEvent(trip: Trip, to: TripStatus) {
  const name = firstNameOf(trip.driverId)
  if (to === "driver_arriving") {
    // The PIN goes in the notice too, so the rider has it without opening the trip (Part 1, 2026-11-21).
    const pin = tripPinOf(trip.id)
    notify(riderKey(trip), "driver_assigned", "Driver on the way", `${name} accepted your ride.${pin ? ` Your trip PIN is ${pin}.` : ""}`, `trip:${trip.id}:assigned`, trip.id)
  }
  if (to === "driver_arrived") notify(riderKey(trip), "driver_arrived", "Your driver is here", `${name} has arrived at the pickup.`, `trip:${trip.id}:arrived`, trip.id)
  if (to === "in_progress") notify(riderKey(trip), "trip_started", "Trip started", "Have a good ride.", `trip:${trip.id}:started`, trip.id)
  if (to === "completed") notify(riderKey(trip), "receipt_ready", "Receipt ready", `Your receipt for trip ${trip.id} is ready.`, `trip:${trip.id}:receipt`, trip.id)
  if (to === "cancelled_by_rider" && trip.cancelledBy === "ops") {
    // Step 6: Flyt Operations cancelled it. The customer is told why; the driver (if any) is told it was Ops.
    notify(riderKey(trip), "trip_cancelled_by_ops", "Trip cancelled", `Flyt Operations cancelled trip ${trip.id}: ${trip.cancelReason ?? ""}`.trim(), `trip:${trip.id}:cancelled`, trip.id)
    notify(driverKey(trip.driverId), "trip_cancelled_by_ops", "Trip cancelled", `Flyt Operations cancelled trip ${trip.id}.`, `trip:${trip.id}:cancelled`, trip.id)
  } else if (to === "cancelled_by_rider") notify(driverKey(trip.driverId), "trip_cancelled_by_rider", "Trip cancelled", `The customer cancelled trip ${trip.id}.`, `trip:${trip.id}:cancelled`, trip.id)
  // Trip ended: sharing links stop working.
  if (endedStatuses.includes(to)) for (const share of store().shares) if (share.tripId === trip.id && !share.revokedAt) share.revokedAt = nowIso()
}

/** Time-based notices, like app.run_reminders in Postgres. Each is sent once. */
function runReminders(now = Date.now()) {
  const s = store()
  const remind = s.settings.scheduledReminderMinutes * 60_000
  const today = kigaliDay(new Date(now))
  for (const trip of s.trips) {
    if (trip.scheduledFor && ["scheduled", "assigned", "driver_arriving"].includes(trip.status)) {
      const at = Date.parse(trip.scheduledFor)
      if (at >= now && at <= now + remind) {
        const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Kigali", hour: "2-digit", minute: "2-digit" }).format(new Date(at))
        notify(riderKey(trip), "scheduled_reminder", "Ride soon", `Your scheduled ride is at ${time}.`, `trip:${trip.id}:reminder`, trip.id)
        notify(driverKey(trip.driverId), "scheduled_reminder", "Scheduled ride soon", `Pickup at ${time}.`, `trip:${trip.id}:reminder`, trip.id)
      }
    }
    if (trip.status === "driver_arriving" && trip.acceptedAt) {
      const driver = s.drivers.find((item) => item.id === trip.driverId)
      const eta = driver ? pickupMinutes(driverKmToPickup(driver, trip, gpsContext(s)).km) : undefined
      if (eta != null && Date.parse(trip.acceptedAt) + Math.max(eta - 2, 0) * 60_000 <= now) notify(riderKey(trip), "driver_arriving", "Driver almost there", "About 2 minutes away.", `trip:${trip.id}:arriving`, trip.id)
    }
    if (trip.status === "requested" && Date.parse(trip.createdAt) < now - s.settings.requestWaitingMinutes * 60_000) {
      for (const key of adminKeysFor(trip)) notify(key, "request_waiting", "Request waiting", `Trip ${trip.id} has waited over ${s.settings.requestWaitingMinutes} minutes for a driver.`, `trip:${trip.id}:waiting`, trip.id)
    }
    // Step 7: a pause over 15 minutes alerts platform admins and the trip's firm admins, once per pause.
    if (pauseAlertDue(trip, now)) {
      for (const admin of s.admins.filter((item) => item.active !== false && (item.role === "platform_admin" || (item.role === "firm_admin" && item.firmId === trip.firmId))))
        notify(`admin:${admin.id}`, "trip_paused_long", "Trip paused long", `Trip ${trip.id} has been paused for over ${PAUSE_ALERT_MINUTES} minutes.`, `trip:${trip.id}:paused:${Math.floor(Date.parse(trip.pausedAt!) / 1000)}`, trip.id)
    }
  }
  const in30 = kigaliDay(new Date(Date.parse(`${today}T12:00:00Z`) + 30 * 86_400_000))
  const in7 = kigaliDay(new Date(Date.parse(`${today}T12:00:00Z`) + 7 * 86_400_000))
  for (const driver of s.drivers) {
    const car = s.cars.find((item) => item.id === driver.carId)
    for (const doc of [...driver.documents, ...(car?.documents ?? [])]) {
      if (doc.review !== "on_file" || !doc.expiryDate) continue
      if (doc.expiryDate === in30 || doc.expiryDate === in7) {
        const days = doc.expiryDate === in30 ? 30 : 7
        notify(`driver:${driver.id}`, days === 30 ? "document_expiring_30" : "document_expiring_7", "Document expiring", `${doc.type.replace(/_/g, " ")} expires on ${doc.expiryDate}.`, `doc:${doc.id}:expiry:${doc.expiryDate}:${days}`)
      }
    }
  }
}

/** Mock rule for dispatch: the open queue is for platform admins; a firm admin reassigns trips already given to their firm. */
function checkDispatch(trip: Trip, driver: Driver, byAdminId?: string) {
  if (!byAdminId) return
  const admin = store().admins.find((item) => item.id === byAdminId)
  if (!admin || admin.role === "platform_admin") return
  const current = store().drivers.find((item) => item.id === trip.driverId)
  if (admin.role === "firm_admin" && current?.firmId === admin.firmId && driver.firmId === admin.firmId) return
  throw new Error("The open queue is for Flyt Operations. You can reassign trips already given to your firm, to your own drivers")
}

function findTrip(id: string) {
  const trip = store().trips.find((item) => item.id === id)
  if (!trip) throw new Error("Trip not found")
  return trip
}
function findDriver(id: string) {
  const driver = store().drivers.find((item) => item.id === id)
  if (!driver) throw new Error("Driver not found")
  return driver
}
function findFirm(id: string) {
  const firm = store().firms.find((item) => item.id === id)
  if (!firm) throw new Error("Firm not found")
  return firm
}
function carOf(driver: Driver): Car | undefined {
  return store().cars.find((item) => item.id === driver.carId)
}

function move(trip: Trip, to: TripStatus) {
  assertMove(trip.status, to)
  // Step 7: a trip that ends or is cancelled while paused ends its pause too; the time is counted.
  if (trip.pausedAt && to !== "in_progress") {
    trip.pausedSeconds = totalPausedSeconds(trip, Date.now())
    trip.pausedAt = undefined
  }
  trip.status = to
  trip.updatedAt = nowIso()
  tripEvent(trip, to)
}

/** Free the driver and car attached to a trip. */
function release(trip: Trip) {
  if (!trip.driverId) return
  const driver = store().drivers.find((item) => item.id === trip.driverId)
  if (driver && driver.status === "on_trip") {
    // Back online after a trip or an offer counts as seen (as the Postgres trigger does).
    driver.status = "online"
    driver.lastSeenAt = nowIso()
  }
  if (driver?.suspendAfterTrip) {
    driver.approval = "suspended"
    driver.status = "offline"
    driver.suspendAfterTrip = undefined
    notify(`driver:${driver.id}`, "account_suspended", "Account suspended", "Contact your firm or Flyt Operations.", `approval:${driver.id}:${nowIso()}`)
  }
  const car = store().cars.find((item) => item.id === trip.carId)
  if (car && car.availability === "in_use") car.availability = "available"
}

const settingsNow = (): AppSettings => ({ ...defaultSettings, ...store().settings })

/**
 * Step 6, Ops switch "Set drivers offline when not seen for 2 minutes" (off by default): online drivers whose app was not
 * seen for 2 minutes go offline. Each one is written to the audit log. Drivers on a trip are never touched.
 */
function offlineUnseenDrivers(now: number) {
  if (!settingsNow().offlineWhenUnseen) return false
  let changed = false
  for (const driver of store().drivers) {
    if (driver.status !== "online" || seenRecently(driver, now)) continue
    driver.status = "offline"
    store().positions = (store().positions ?? []).filter((item) => item.driverId !== driver.id)
    recordAudit("changed", "drivers", driver.id, { status: { from: "online", to: "offline" }, reason: "Not seen for 2 minutes" }, "System", "system")
    changed = true
  }
  return changed
}

/** Expire pending offers whose time has passed (Ops setting, 160 s by default); the next driver gets the trip. */
function expireOffers() {
  const now = Date.now()
  let changed = offlineUnseenDrivers(now)
  const before = eventSnapshot()
  for (const offer of store().offers) {
    if (offer.status === "pending" && Date.parse(offer.expiresAt) <= now) {
      offer.status = "expired"
      const trip = store().trips.find((item) => item.id === offer.tripId)
      if (trip && trip.status === "assigned" && trip.driverId === offer.driverId) {
        backToQueue(trip)
        autoOffer(trip)
      }
      changed = true
    }
  }
  // Like the database's 5-second job: waiting "now" trips go to drivers who have come online since.
  for (const trip of store().trips) if (trip.status === "requested" && autoOffer(trip)) changed = true
  if (changed) {
    logEventChanges(before, eventSnapshot())
    commit(["notifications", "offers", "trips", "drivers", "cars", "events", "audit", "positions"])
  }
}

/**
 * Automatic offers (same rules as app.auto_offer): a waiting "now" trip goes to the best driver whose app was seen in the
 * last 2 minutes, for the offer time (Ops setting). After the most tries (Ops setting) it stays in the Ops queue and
 * platform admins get a notice. Returns true when something changed.
 */
function autoOffer(trip: Trip): boolean {
  const s = store()
  const settings = settingsNow()
  if (!autoOfferApplies(trip, settings)) return false
  if ((trip.autoOfferTries ?? 0) >= settings.autoOfferMaxTries) {
    trip.autoOfferEnded = "tries"
    for (const admin of s.admins.filter((item) => item.role === "platform_admin" && item.active !== false)) {
      notify(`admin:${admin.id}`, "request_waiting", "Needs a driver", `No driver took trip ${trip.id} after ${settings.autoOfferMaxTries} automatic offers. It is in the Dispatch queue.`, `trip:${trip.id}:auto-ended`, trip.id)
    }
    return true
  }
  const rows = suggestDrivers(trip, s.drivers, s.cars, s.firms, {}, Infinity, { preferences: s.preferences, favourites: s.favourites, positions: s.positions, roadFactor: settings.gpsRoadFactor })
  const best = pickAutoDriver(rows, s.offers, trip.id, Date.now())
  if (!best) return false
  attach(trip, best.driver)
  s.offers[s.offers.length - 1].auto = true
  trip.autoOfferTries = (trip.autoOfferTries ?? 0) + 1
  move(trip, "assigned")
  return true
}

function backToQueue(trip: Trip) {
  release(trip)
  move(trip, "requested")
  trip.driverId = undefined
  trip.carId = undefined
  trip.assignedAt = undefined
}

function checkDriverCanTake(trip: Trip, driver: Driver) {
  if (driver.approval !== "approved") throw new Error("This driver is not approved")
  if (driver.status !== "online") throw new Error("This driver is not online")
  const car = carOf(driver)
  if (!car) throw new Error("This driver has no car")
  if (car.availability !== "available") throw new Error("This driver's car is not available")
  const firm = findFirm(driver.firmId)
  if (firm.status !== "active") throw new Error("This driver's firm is not active")
  // Hire prices are the firm's own rates, fixed at booking, so hire trips stay with that firm.
  if ((trip.type === "hourly" || trip.type === "daily") && driver.firmId !== trip.firmId) throw new Error("Hire trips must stay with the booked firm")
  return { car, firm }
}

function attach(trip: Trip, driver: Driver) {
  if (driver.archivedAt) throw new Error("This driver is archived")
  const { car, firm } = checkDriverCanTake(trip, driver)
  trip.driverId = driver.id
  trip.carId = car.id
  if (trip.firmId !== firm.id) {
    // The fare is fixed at booking; only the platform fee follows the new firm's rate.
    trip.firmId = firm.id
    trip.platformFee = fareSplit(trip.fare, firm.feePercent).platformFee
  }
  trip.assignedAt = nowIso()
  driver.status = "on_trip"
  car.availability = "in_use"
  const now = Date.now()
  const offerId = `offer-${now}-${driver.id}`
  const seconds = settingsNow().offerSeconds
  store().offers.push({ id: offerId, tripId: trip.id, driverId: driver.id, status: "pending", createdAt: new Date(now).toISOString(), expiresAt: new Date(now + seconds * 1000).toISOString() })
  notify(`driver:${driver.id}`, "offer_new", "New trip offer", `You have ${countdownText(seconds)} to accept.`, `offer:${offerId}`, trip.id)
}

/** Pick the firm for a new booking: an active firm that offers the ride type, preferring one with a free driver. */
function pickFirm(type: Trip["type"]): Firm {
  const s = store()
  const candidates = firmsOffering(type, s.firms)
  if (!candidates.length) throw new FareError("No licensed partner offers this ride type right now")
  const withDriver = candidates.find((firm) => s.drivers.some((driver) => driver.firmId === firm.id && driver.approval === "approved" && driver.status === "online"))
  return withDriver ?? candidates[0]
}

/** Statuses in which the customer can read the trip PIN (Step 5). */
const PIN_VISIBLE: Trip["status"][] = ["driver_arriving", "driver_arrived"]

/** Step 13: the pricing with its tariff (older local data has none yet: the empty tariff, like the database row). */
function pricingOf(s: MockDb) {
  s.pricing.tariff ??= { ...EMPTY_TARIFF }
  return s.pricing
}

function quote(input: QuoteInput): RideQuote & { pickupPlace?: string; dropoffPlace?: string; distanceSource?: DistanceSource; routeMinutes?: number } {
  const firm = pickFirm(input.type)
  if (input.pickupAt && input.dropoffAt) {
    const s = store()
    const roadFactor = s.settings.gpsRoadFactor ?? defaultSettings.gpsRoadFactor
    const pickup: LngLat = [input.pickupAt.lng, input.pickupAt.lat]
    const dropoff: LngLat = [input.dropoffAt.lng, input.dropoffAt.lat]
    // Step 13: road km from a route fetched for these points in the last 30 minutes (app.road_route), else estimated.
    const road = knownRoute(pickup, dropoff)
    const at = quoteFareAt({ type: input.type, pickup, dropoff, hireQuantity: input.hireQuantity, firm, roadFactor, roadKm: road?.km }, pricingOf(s))
    return { ...at, firmId: firm.id, ...(road && at.distanceSource === "road" ? { routeMinutes: road.minutes } : {}) }
  }
  return { ...quoteFare({ ...input, firm }, pricingOf(store())), firmId: firm.id }
}

/** A picked point as stored on a trip: the address trimmed to 200 characters, the place name to 120, empty dropped (app.create_booking_at). */
function storedPoint(point: { lat: number; lng: number; address?: string; name?: string }) {
  const address = point.address?.trim().slice(0, 200)
  const name = point.name?.trim().slice(0, 120)
  return { lat: point.lat, lng: point.lng, ...(address ? { address } : {}), ...(name ? { name } : {}) }
}

function newRider(phone: string, name: string, companyId?: string): Rider {
  const now = nowIso()
  return { id: `rider-${Date.now()}`, name, phone, language: "en", companyId, savedPlaces: [], emergencyContacts: [], consentAt: now, createdAt: now }
}

// ── Step 3b: email and password sign-in on local data ─────────────────────────────────────────
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
function emailOf(email: string) {
  const address = email.trim().toLowerCase()
  if (!EMAIL_RE.test(address)) throw new Error("Enter a valid email address")
  return address
}
function checkLocalPassword(password: string) {
  if (password.length < 8) throw new Error("Use at least 8 characters for your password")
}
const accounts = () => (store().accounts ??= [])
const accountFor = (email: string) => accounts().find((account) => account.email === email)
function logSignIn(event: SignInEventType, email: string, portal: AuthPortal) {
  const s = store()
  const history = (s.signInHistory ??= [])
  // Same limit as Postgres: 20 events per email in 10 minutes.
  if (history.filter((item) => item.email === email && Date.now() - Date.parse(item.at) < 600_000).length >= 20) return
  history.unshift({ id: `signin-${Date.now()}-${history.length}`, at: nowIso(), email, event, portal, userAgent: isBrowser ? navigator.userAgent.slice(0, 300) : undefined })
  s.signInHistory = history.slice(0, 500)
  commit(["audit"])
}
// ── Step 11: phone number or email ──
export const WRONG_LOGIN = "Wrong phone number, email or password"
/** The login as typed, as a lock and history key: lower-case email, +2507XXXXXXXX phone, or the text itself. */
export function loginKey(login: string) {
  const text = (login ?? "").trim()
  return isEmailLogin(text) ? text.toLowerCase() : (normalizePhone(text) ?? text.slice(0, 60))
}
/** The email of the login a customer, driver or team row belongs to (its sign-in account, or the email on the row). */
function rowLogin(kind: "rider" | "driver" | "admin", row: { id: string; email?: string }) {
  const linked = accounts().find((account) => (kind === "rider" ? account.riderId === row.id : kind === "driver" ? account.driverId === row.id : false))
  return linked?.email ?? row.email?.trim().toLowerCase() ?? undefined
}
/** Every customer, driver and team row with this phone number. */
function rowsWithPhone(phone: string) {
  const s = store()
  return [
    ...s.riders.filter((row) => normalizePhone(row.phone) === phone).map((row) => ({ kind: "rider" as const, row })),
    ...s.drivers.filter((row) => normalizePhone(row.phone) === phone).map((row) => ({ kind: "driver" as const, row })),
    ...s.admins.filter((row) => !!row.phone && normalizePhone(row.phone) === phone).map((row) => ({ kind: "admin" as const, row })),
  ]
}
/** One phone number, one login (same rule as Postgres app.account_phone). */
function checkPhoneFree(phone: string, login: string | undefined, self?: { kind: "rider" | "driver" | "admin"; id: string }) {
  const clash = rowsWithPhone(phone).some(({ kind, row }) => !(self && self.kind === kind && self.id === row.id) && (!login || rowLogin(kind, row) !== login))
  if (clash) throw new Error("This phone number is already on another account. Use another number, or write to Flyt support.")
}
/** The sign-in account behind a phone number or an email (phones are matched here, as Postgres does on the server). */
function accountForLogin(login: string) {
  const key = loginKey(login)
  if (isEmailLogin(key)) return accountFor(key)
  if (!normalizePhone(key)) return undefined
  for (const { kind, row } of rowsWithPhone(key)) {
    const email = rowLogin(kind, row)
    const account = email ? accountFor(email) : undefined
    if (account) return account
  }
  return undefined
}
/** The email a "First time or forgot password?" code goes to: the login's, or (no login yet) the email on the row. */
function codeEmailFor(login: string) {
  const key = loginKey(login)
  if (isEmailLogin(key)) return EMAIL_RE.test(key) ? key : undefined
  if (!normalizePhone(key)) return undefined
  return accountForLogin(key)?.email ?? rowsWithPhone(key).map(({ row }) => row.email?.toLowerCase()).find(Boolean)
}
const locks = () => (store().signInLocks ??= {})
/**
 * Step 18 (same rules as Postgres app.device_wait): a login is locked on one device only, so nobody can keep someone
 * else out by typing wrong passwords. 5 wrong tries lock that device for 15 minutes. 20 wrong tries from any devices
 * make NEW devices wait 15 minutes; a device that signed in to this login before is never held up by that.
 */
const lockKey = (key: string) => `${key}|${deviceId()}`
const guardKey = (key: string) => `${key}|new-devices`
const knownKey = (key: string) => `${key}|known|${deviceId()}`
function slotWait(slot: string) {
  const until = locks()[slot]?.lockedUntil
  return until && Date.parse(until) > Date.now() ? Math.ceil((Date.parse(until) - Date.now()) / 60_000) : 0
}
/** Minutes this device must still wait for this login, or 0. */
function lockWait(key: string) {
  return Math.max(slotWait(lockKey(key)), locks()[knownKey(key)] ? 0 : slotWait(guardKey(key)))
}
/** Count one failure on a slot; `limit` within 15 minutes lock it for 15 minutes. True when this one locked it. */
function countFailure(slot: string, limit: number) {
  const now = Date.now()
  const lock = locks()[slot]
  const fresh = !lock || now - Date.parse(lock.firstAt) > 15 * 60_000 || (!!lock.lockedUntil && Date.parse(lock.lockedUntil) <= now)
  const failures = fresh ? 1 : lock.failures + 1
  if (failures >= limit) {
    locks()[slot] = { failures: 0, firstAt: nowIso(), lockedUntil: new Date(now + 15 * 60_000).toISOString() }
    return true
  }
  locks()[slot] = { failures, firstAt: fresh ? nowIso() : lock.firstAt }
  return false
}
/** A right password or code: this device's count is cleared and it becomes a known device for this login. */
function deviceOk(key: string) {
  delete locks()[lockKey(key)]
  locks()[knownKey(key)] = { failures: 0, firstAt: nowIso() }
}
const tooManyTries = (minutes: number) => new Error(`Too many tries. Wait ${minutes} minutes and try again`)
/** One wrong try: 5 within 15 minutes lock this device for this login for 15 minutes. Logged in the sign-in history. */
function failedTry(key: string, portal: AuthPortal) {
  logSignIn("failed_sign_in", key, portal)
  const locked = countFailure(lockKey(key), 5)
  countFailure(guardKey(key), 20)
  if (locked) logSignIn("sign_in_locked", key, portal)
  commit(["audit"])
}
function checkPassword(login: string, password: string, portal: AuthPortal): LocalAccount {
  const key = loginKey(login)
  if (!key) throw new Error("Enter your phone number or email")
  if (!password) throw new Error("Enter your password")
  const wait = lockWait(key)
  if (wait) throw tooManyTries(wait)
  const account = accountForLogin(key)
  if (!account || !passwordMatches(account, password)) {
    failedTry(key, portal)
    throw new Error(WRONG_LOGIN)
  }
  deviceOk(key)
  return account
}
/** A new login, or (same email, right password) the existing one. */
function signUpLogin(email: string, password: string): LocalAccount {
  const address = emailOf(email)
  checkLocalPassword(password)
  const existing = accountFor(address)
  if (existing) {
    if (!passwordMatches(existing, password)) throw new Error("An account with this email already exists. Sign in instead")
    return existing
  }
  const account = newAccount(address, password, nowIso())
  accounts().push(account)
  return account
}
function checkSignUpDetails(input: { name: string; phone: string; consent: boolean }) {
  if (!input.name.trim()) throw new Error("Enter your name")
  const phone = normalizePhone(input.phone)
  if (!phone) throw new Error("Enter a valid Rwandan mobile number")
  if (!input.consent) throw new Error("Accept the Terms and Privacy Policy to continue")
  return phone
}
/** Team rows a login may use: same email, and only once the email was proven with a code (as in Postgres). */
function staffRowsFor(account: LocalAccount) {
  if (!account.proven) return []
  return store().admins.filter((admin) => admin.active !== false && admin.email?.toLowerCase() === account.email)
}
function staffSplit(rows: AdminUser[]) {
  return { ops: clone(rows.filter((admin) => admin.role !== "company_admin")), company: clone(rows.filter((admin) => admin.role === "company_admin")), needsMfa: false }
}
/** Link a login to its driver: its own, or one a firm added with this email (proven logins only). */
function driverFor(account: LocalAccount) {
  const s = store()
  if (account.driverId) return s.drivers.find((driver) => driver.id === account.driverId)
  if (!account.proven) return undefined
  const added = s.drivers.find((driver) => driver.email?.toLowerCase() === account.email && !accounts().some((other) => other.driverId === driver.id))
  if (added) account.driverId = added.id
  return added
}

// ── Step 17 helpers ──
/** Every customer, driver and team row of one login (by its email). */
function rowsOfLogin(email: string): (Rider | Driver | AdminUser)[] {
  const s = store()
  return [...s.riders.filter((row) => rowLogin("rider", row) === email), ...s.drivers.filter((row) => rowLogin("driver", row) === email), ...s.admins.filter((row) => rowLogin("admin", row) === email)]
}
/** Access off, an expired temporary password, or (at sign-in) a temporary password to change first. */
function loginGate(account: LocalAccount, signingIn = true) {
  const rows = rowsOfLogin(account.email)
  if (rows.some((row) => row.accessOffAt)) throw new Error(ACCESS_OFF)
  const temp = rows.find((row) => row.mustChangePassword)
  if (temp?.tempPasswordUntil && Date.parse(temp.tempPasswordUntil) < Date.now()) throw new Error(TEMP_EXPIRED)
  if (temp && signingIn) throw new MustChangePasswordError()
}
/** A platform admin acting on someone else's login, with a reason. */
function accountTarget(kind: AccountKind, id: string, reason: string) {
  platformOnly()
  needReason(accountReason(reason))
  const s = store()
  const rowKind = kind === "customer" ? "rider" : kind === "driver" ? "driver" : "admin"
  const row = kind === "customer" ? s.riders.find((item) => item.id === id) : kind === "driver" ? s.drivers.find((item) => item.id === id) : s.admins.find((item) => item.id === id)
  if (!row) throw new Error("Account not found")
  const email = rowLogin(rowKind, row)
  const account = email ? accountFor(email) : undefined
  const me = actingAdmin()
  if (me && ((kind === "staff" && me.id === id) || (!!email && rowLogin("admin", me) === email))) throw new Error("You can't do this to your own login")
  const rows = email ? [...new Set([row, ...rowsOfLogin(email)])] : [row]
  return { row, rows, account, entity: kind === "customer" ? "riders" : kind === "driver" ? "drivers" : "admins" }
}
/** Local data: sign-ins live in this browser, so "everywhere" is this browser's sign-in for those rows. */
function endLocalSessions(rows: { id: string }[]) {
  if (!isBrowser) return
  const ids = new Set(rows.map((row) => row.id))
  for (const key of [CUSTOMER_KEY, DRIVER_KEY, SESSION_ADMIN_KEY]) {
    try {
      if (ids.has(JSON.parse(localStorage.getItem(key) ?? "null") ?? localStorage.getItem(key) ?? "")) localStorage.removeItem(key)
    } catch {
      if (ids.has(localStorage.getItem(key) ?? "")) localStorage.removeItem(key)
    }
  }
}

// ── Step 9 helpers ──
/** Only platform admins (in the browser, the signed-in staff member; tests run without one). */
function platformOnly() {
  const admin = isBrowser ? actingAdmin() : undefined
  if (isBrowser && admin?.role !== "platform_admin") throw new Error("Only platform admins can do this")
}
function findRider(id: string) {
  const rider = store().riders.find((item) => item.id === id)
  if (!rider) throw new Error("Customer not found")
  return rider
}
type Archivable = { archivedAt?: string; archiveReason?: string }
function archiveTarget(kind: ArchiveKind, id: string): Archivable {
  const s = store()
  const lists: Record<ArchiveKind, Archivable[] & { id?: string }[]> = {
    firm: s.firms, driver: s.drivers, car: s.cars, customer: s.riders, company: s.companies, route: s.commuteRoutes,
    place: s.places, incident: s.incidents, trip: s.trips, admin: s.admins,
  }
  const found = (lists[kind] as (Archivable & { id: string })[]).find((item) => item.id === id)
  if (!found) throw new Error("Not found")
  return found
}
const archiveTopicsLocal: Record<ArchiveKind, Topic[]> = {
  firm: ["firms"], driver: ["drivers"], car: ["cars", "drivers"], customer: ["riders"], company: ["companies"], route: ["routes"],
  place: ["places"], incident: ["incidents"], trip: ["trips"], admin: ["admins"],
}
function onAnyInvoice(tripId: string) {
  const s = store()
  return [...s.feeInvoices, ...s.companyInvoices].some((invoice) => [...invoice.lines, ...invoice.adjustments].some((line) => line.tripId === tripId))
}
function nextMonth(period: string) {
  const [year, month] = period.split("-").map(Number)
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`
}
/** Price changes whose start time has come. Trips already booked keep their fare. */
function applyPricingChanges() {
  const s = store()
  let changed = false
  for (const change of [...(s.pricingChanges ?? [])].sort((a, b) => a.startsAt.localeCompare(b.startsAt))) {
    if (change.appliedAt || change.cancelledAt || Date.parse(change.startsAt) > Date.now()) continue
    const plan = s.pricing.plans.find((item) => item.name === change.planName)
    if (plan) Object.assign(plan, { firstKm: change.firstKm, perKm: change.perKm, sharedSeatPercent: change.sharedSeatPercent })
    change.appliedAt = nowIso()
    changed = true
  }
  if (changed && db) writeStorage(db)
}

export const mockSource: DataSource = {
  subscribe(topics, callback) {
    ensureChannel()
    const listener = { topics, callback }
    listeners.add(listener)
    return () => listeners.delete(listener)
  },

  async getFirms() { await delay(); return clone(store().firms) },
  async getCompanies() { await delay(); return clone(store().companies) },
  async getMyCompany() {
    await delay()
    const customerId = testCustomerId ?? (await this.getMyAccounts("customer")).customerId
    const rider = store().riders.find((row) => row.id === customerId)
    const company = rider?.companyId ? store().companies.find((row) => row.id === rider.companyId) : undefined
    return company ? clone(company) : undefined
  },
  async getRiders() { await delay(); return clone(store().riders) },
  async getRider(id) { await delay(); return clone(store().riders.find((item) => item.id === id)) },
  async getDrivers() { await delay(); expireOffers(); return clone(store().drivers) },
  async getCars() { await delay(); return clone(store().cars) },
  async getTrips() { await delay(); expireOffers(); return clone([...store().trips].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) },
  async getTrip(id) { await delay(); expireOffers(); return clone(store().trips.find((item) => item.id === id)) },
  async getRiderTrips(riderId) {
    await delay()
    expireOffers()
    return clone(store().trips.filter((trip) => trip.riderId === riderId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)))
  },
  async getTripAssignment(tripId) {
    await delay()
    expireOffers()
    const s = store()
    const trip = s.trips.find((item) => item.id === tripId)
    if (!trip) return undefined
    return clone({
      trip,
      driver: s.drivers.find((item) => item.id === trip.driverId),
      car: s.cars.find((item) => item.id === trip.carId),
      firm: s.firms.find((item) => item.id === trip.firmId),
      rider: s.riders.find((item) => item.id === trip.riderId),
    })
  },
  async getOffers(driverId) { await delay(); expireOffers(); return clone(store().offers.filter((offer) => !driverId || offer.driverId === driverId)) },
  async getCommuteRoutes() { await delay(); return clone(store().commuteRoutes) },
  async getFeeInvoices() { await delay(); return clone(store().feeInvoices) },
  async getCompanyInvoices() { await delay(); return clone(store().companyInvoices) },
  async getIncidents() { await delay(); return clone(store().incidents) },
  async getPricing() { await delay(); return clone(pricingOf(store())) },
  async getAdmins() { await delay(); return clone(store().admins) },

  async requestSignInCode(phone) {
    await delay(200)
    if (!normalizePhone(phone)) throw new Error("Enter a valid Rwandan mobile number")
    // Local data: no SMS is sent.
    return { sent: true }
  },

  async signInAdmin({ phone, portal }) {
    await delay(300)
    const normalized = normalizePhone(phone)
    if (!normalized) throw new Error("Enter a valid Rwandan mobile number")
    const found = store().admins.filter((admin) => !!admin.phone && normalizePhone(admin.phone) === normalized && portalRoles(portal).includes(admin.role) && admin.active !== false)
    if (!found.length) throw new Error("This number has no access here")
    setSessionAdmin(found[0].id)
    return clone(found)
  },

  async getSignedInAdmins(portal) {
    await delay()
    const id = sessionAdmin()
    const me = store().admins.find((admin) => admin.id === id && admin.active !== false)
    if (!me) return []
    // The same person can hold more than one team row (same email): return all of them for this portal.
    const mine = store().admins.filter((admin) => admin.active !== false && (admin.id === me.id || (!!me.email && admin.email?.toLowerCase() === me.email.toLowerCase())))
    return clone(mine.filter((admin) => portalRoles(portal).includes(admin.role)))
  },

  async signOut() {
    const me = store().admins.find((admin) => admin.id === sessionAdmin())
    if (me?.email) logSignIn("sign_out", me.email.toLowerCase(), "staff")
    setSessionAdmin(undefined)
    notifyLocal(["admins"])
  },

  async getDocumentFileUrl() {
    // Local data keeps no files; they are stored only with Supabase.
    return undefined
  },

  // ── Step 3b: email and password ──
  async signUpCustomer(input) {
    await delay(300)
    const phone = checkSignUpDetails(input)
    const s = store()
    const account = signUpLogin(input.email, input.password)
    let rider = s.riders.find((item) => item.id === account.riderId)
    if (!rider) {
      if (s.riders.some((item) => normalizePhone(item.phone) === phone)) throw new Error("This phone number is already on another account. Use another number, or write to Flyt support.")
      checkPhoneFree(phone, account.email)
      rider = { ...newRider(phone, input.name.trim()), email: account.email }
      s.riders.push(rider)
      account.riderId = rider.id
    }
    logSignIn("sign_in", account.email, "customer")
    commit(["riders"])
    return { status: "signed_in", account: clone(rider) }
  },
  async signInCustomer(login, password) {
    await delay(300)
    const account = checkPassword(login, password, "customer")
    loginGate(account)
    const rider = store().riders.find((item) => item.id === account.riderId)
    if (!rider) throw new Error("No customer account for this login yet. Sign up first.")
    logSignIn("sign_in", account.email, "customer")
    return clone(rider)
  },
  async signUpDriver(input) {
    await delay(300)
    const phone = checkSignUpDetails(input)
    const s = store()
    const firm = s.firms.find((item) => item.id === input.firmId)
    if (!firm || firm.status !== "active") throw new Error("Pick a firm from the list")
    const address = emailOf(input.email)
    if (s.drivers.some((driver) => driver.email?.toLowerCase() === address && !accounts().some((account) => account.driverId === driver.id)))
      throw new Error('Your firm already added you. Choose "First time or forgot password" on the sign-in page to get a code by email.')
    const account = signUpLogin(address, input.password)
    let driver = s.drivers.find((item) => item.id === account.driverId)
    if (!driver) {
      if (s.drivers.some((item) => normalizePhone(item.phone) === phone)) throw new Error("This phone number is already on another driver account. Ask your firm, or write to Flyt support.")
      checkPhoneFree(phone, account.email)
      const id = `driver-${Date.now()}`
      const documents = buildDocuments(id, "driver", {})
      // Sole drivers also need the car owner's written permission.
      if (firm.type === "flyt_direct") documents.push({ id: `${id}-owner_permission`, type: "owner_permission", review: "missing" })
      driver = { id, firmId: firm.id, name: input.name.trim(), phone, email: account.email, rating: 5, status: "offline", approval: "pending", zone: "city-centre", documents }
      s.drivers.push(driver)
      account.driverId = id
    }
    logSignIn("sign_in", account.email, "driver")
    commit(["drivers"])
    return { status: "signed_in", account: clone(driver) }
  },
  async signInDriverByEmail(login, password) {
    await delay(300)
    const account = checkPassword(login, password, "driver")
    loginGate(account)
    const driver = driverFor(account)
    if (!driver) {
      if (store().drivers.some((item) => item.email?.toLowerCase() === account.email)) throw new Error('First time here? Choose "First time or forgot password" to get a code by email.')
      throw new Error("No driver account for this login yet. Sign up as a driver first.")
    }
    logSignIn("sign_in", account.email, "driver")
    commit(["drivers"])
    return clone(driver)
  },
  async signInStaff(login, password) {
    await delay(300)
    const account = checkPassword(login, password, "staff")
    loginGate(account)
    const rows = staffRowsFor(account)
    if (!rows.length) {
      logSignIn("failed_sign_in", account.email, "staff")
      if (!account.proven && store().admins.some((admin) => admin.email?.toLowerCase() === account.email)) throw new Error('First time here? Choose "First time or forgot password" to get a code by email.')
      throw new Error("This email has no access here. Ask a Flyt platform admin to add you.")
    }
    setSessionAdmin(rows[0].id)
    logSignIn("sign_in", account.email, "staff")
    return staffSplit(rows)
  },
  async getStaffSignIn() {
    const me = store().admins.find((admin) => admin.id === sessionAdmin() && admin.active !== false && !admin.accessOffAt && !admin.mustChangePassword)
    const account = me?.email ? accountFor(me.email.toLowerCase()) : undefined
    return staffSplit(account ? staffRowsFor(account) : me ? [me] : [])
  },
  async getMyAccounts(app) {
    // Local data keeps one sign-in per app in this browser, so customer, driver and Ops can run side by side
    // (the data itself lives in this browser). Each app counts as signed in only with its own sign-in.
    const s = store()
    const stored = (key: string) => {
      try {
        return localStorage.getItem(key) ?? ""
      } catch {
        return ""
      }
    }
    // Step 17: a login whose access is off, or that must still change a temporary password, is not signed in.
    const open = (row?: { accessOffAt?: string; mustChangePassword?: boolean }) => !!row && !row.accessOffAt && !row.mustChangePassword
    const stripQuotes = (value: string) => value.replace(/^"|"$/g, "")
    const customerId = s.riders.find((rider) => rider.id === stripQuotes(stored(CUSTOMER_KEY)) && open(rider))?.id
    const driverId = s.drivers.find((driver) => driver.id === stripQuotes(stored(DRIVER_KEY)) && open(driver))?.id
    const staff = await this.getStaffSignIn()
    const signedIn = app === "customer" ? !!customerId : app === "driver" ? !!driverId : staff.ops.length + staff.company.length > 0
    return { signedIn, customerId, driverId, staff }
  },
  async requestPasswordCode(login, portal) {
    await delay(200)
    const key = loginKey(login)
    if (!key) throw new Error("Enter your phone number or email")
    if (isEmailLogin(key)) emailOf(key)
    else if (!normalizePhone(key)) throw new Error("Enter a valid Rwandan mobile number or an email")
    const wait = lockWait(key)
    if (wait) throw tooManyTries(wait)
    logSignIn("reset_requested", key, portal)
    // The same answer whether or not there is an account (customers need one: they sign up instead).
    const address = codeEmailFor(key)
    if (!address || (portal === "customer" && !accountFor(address))) return { sent: true }
    const code = String(Math.floor(100000 + Math.random() * 900000))
    const s = store()
    s.codes = [{ email: address, code, at: nowIso() }, ...(s.codes ?? []).filter((item) => item.email !== address)].slice(0, 50)
    commit(["audit"])
    // Local data sends no email: the code is shown here instead. With Supabase it goes to the account's email.
    return { sent: true, note: `Local data: no email is sent. Your code is ${code}` }
  },
  async setPasswordWithCode({ login, code, password, portal }) {
    await delay(300)
    const key = loginKey(login)
    if (!/^\d{6}$/.test(code)) throw new Error("Enter the 6-digit code from the email")
    checkLocalPassword(password)
    const wait = lockWait(key)
    if (wait) throw tooManyTries(wait)
    const address = codeEmailFor(key) ?? ""
    const s = store()
    const sent = (s.codes ?? []).find((item) => item.email === address && !item.used)
    if (!sent || sent.code !== code || Date.now() - Date.parse(sent.at) > 3_600_000) {
      failedTry(key, portal)
      throw new Error("That code is wrong or has expired")
    }
    sent.used = true
    deviceOk(key)
    let account = accountFor(address)
    if (!account) {
      account = newAccount(address, password, nowIso())
      accounts().push(account)
    } else {
      const fresh = newAccount(address, password, nowIso())
      account.salt = fresh.salt
      account.hash = fresh.hash
    }
    // The code proves the email: a staff invite or a driver a firm added is linked now.
    account.proven = true
    if (portal === "driver") driverFor(account)
    logSignIn("password_reset", address, portal)
    commit(["admins", "drivers", "riders"])
  },
  async changeMyPhone(app, id, phone) {
    await delay()
    const s = store()
    const normal = normalizePhone(phone)
    if (!normal) throw new Error("Enter a valid Rwandan mobile number")
    const kind = app === "customer" ? "rider" : app === "driver" ? "driver" : "admin"
    const me = kind === "rider" ? s.riders.find((row) => row.id === id) : kind === "driver" ? s.drivers.find((row) => row.id === id) : s.admins.find((row) => row.id === id)
    if (!me) throw new Error("No account to change")
    const login = rowLogin(kind, me)
    checkPhoneFree(normal, login, { kind, id })
    // Every account of this person (customer, driver, team) keeps the same number.
    const mine = <T extends { id: string; email?: string; phone?: string }>(rows: T[], rowKind: "rider" | "driver" | "admin") =>
      rows.filter((row) => (rowKind === kind && row.id === id) || (!!login && rowLogin(rowKind, row) === login))
    for (const row of [...mine(s.riders, "rider"), ...mine(s.drivers, "driver"), ...mine(s.admins, "admin")])
      if (normalizePhone(row.phone ?? "") !== normal) Object.assign(row, { phone: normal, phoneVerified: false, phoneVerifiedAt: undefined })
    commit(["riders", "drivers", "admins", "audit"])
    return normal
  },
  async getSignupFirms() {
    await delay()
    return clone(store().firms.filter((firm) => firm.status === "active").map(({ id, name, type }) => ({ id, name, type })).sort((a, b) => Number(a.type === "flyt_direct") - Number(b.type === "flyt_direct") || a.name.localeCompare(b.name)))
  },
  async getSignInHistory() {
    await delay()
    return clone(store().signInHistory ?? [])
  },

  // ── Step 17: Ops > Accounts ──
  // ── Step 21: driver recruiting (same rules as 20261209000100_driver_recruiting.sql) ──
  async getMyRecord() {
    await delay()
    const s = store()
    if (recruitTick(s)) commit(["drivers", "notifications"])
    const driver = s.drivers.find((row) => row.id === myDriverId())
    if (!driver) throw new Error("Sign in as a driver")
    const settings = recruitConf(s)
    const stats = statsOf(s, driver)
    const move = (s.driverMoves ?? []).find((row) => row.driverId === driver.id && (row.status === "pending" || row.status === "approved"))
    return clone({
      stats,
      score: driverScore(stats, settings),
      settings,
      recruitingOn: featureOn(s, "driverRecruiting"),
      open: { on: !!driver.openToOffers, wants: driver.openWants ?? [], zones: driver.openZones ?? [], since: driver.openSince, blockedUntil: driver.openBlockedUntil },
      offers: (s.recruitOffers ?? [])
        .filter((offer) => offer.driverId === driver.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((offer) => {
          const firm = s.firms.find((row) => row.id === offer.firmId)
          const car = s.cars.find((row) => row.id === offer.carId)
          return { ...offer, firmName: firm?.name ?? "", firmType: firm?.type ?? "taxi", car: car ? `${car.make} ${car.model}` : undefined }
        }),
      move: move ? { id: move.id, status: move.status, toFirm: s.firms.find((row) => row.id === move.toFirm)?.name ?? "", noticeUntil: move.noticeUntil } : undefined,
    })
  },
  async getDriverRecord(driverId) {
    await delay()
    const s = store()
    const driver = s.drivers.find((row) => row.id === driverId)
    if (!driver) throw new Error("No such driver")
    const me = actingAdmin()
    if (isBrowser && !(me?.role === "platform_admin" || (me?.role === "firm_admin" && me.firmId === driver.firmId))) throw new Error("Not your driver")
    const stats = statsOf(s, driver)
    return clone({ stats, score: driverScore(stats, recruitConf(s)), open: !!driver.openToOffers })
  },
  async setOpenToOffers(on, wants, zones) {
    await delay()
    const s = store()
    const driver = s.drivers.find((row) => row.id === myDriverId())
    if (!driver) throw new Error("Sign in as a driver")
    if (!on) {
      Object.assign(driver, { openToOffers: false, openSince: undefined })
      recordAudit("changed", "drivers", driver.id, { openToOffers: false })
      commit(["drivers", "audit"])
      return
    }
    requireRecruiting(s)
    if (driver.approval !== "approved" || driver.archivedAt) throw new Error("Only approved drivers can be open to offers")
    if (driver.openBlockedUntil && Date.parse(driver.openBlockedUntil) > Date.now()) throw new Error(`You moved firm recently. You can be open to offers again from ${kigaliDay(driver.openBlockedUntil)}`)
    if ((s.driverMoves ?? []).some((row) => row.driverId === driver.id && (row.status === "pending" || row.status === "approved"))) throw new Error("You already have a move in progress")
    if (!wants.length || wants.some((want) => want !== "join" && want !== "rent")) throw new Error("Choose what you are open to: join a firm, rent a car, or both")
    if (zones.length > 10 || zones.some((zone) => !s.places.some((place) => place.id === zone))) throw new Error("Choose up to 10 areas")
    const settings = recruitConf(s)
    const stats = statsOf(s, driver)
    if (!driverScore(stats, settings).meetsMinimum) throw new Error(`You can be open to offers after ${settings.minTrips} trips and ${settings.minMonths} months on Flyt`)
    if (!stats.docsOk) throw new Error("Your documents must all be valid first")
    Object.assign(driver, { openToOffers: true, openWants: [...wants], openZones: [...zones], openSince: driver.openSince ?? nowIso() })
    recordAudit("changed", "drivers", driver.id, { openToOffers: true, openWants: wants, openZones: zones })
    commit(["drivers", "audit"])
  },
  async getRecruitList() {
    await delay()
    const s = store()
    const me = actingAdmin()
    const platform = me?.role === "platform_admin"
    if (!platform && me?.role !== "firm_admin") throw new Error("Only firm admins and platform admins")
    requireRecruiting(s)
    if (recruitTick(s)) commit(["drivers", "notifications"])
    const conf = recruitConf(s)
    if (!platform) recruitFirmCheck(s, me!.firmId!)
    const rows: RecruitRow[] = []
    for (const driver of s.drivers) {
      if (!driver.openToOffers || driver.approval !== "approved" || driver.archivedAt || driver.accessOffAt) continue
      if (!platform && driver.firmId === me!.firmId) continue
      if ((s.driverMoves ?? []).some((row) => row.driverId === driver.id && (row.status === "pending" || row.status === "approved"))) continue
      const stats = statsOf(s, driver)
      const score = driverScore(stats, conf)
      if (!platform && !LISTED_BANDS.includes(score.band)) continue
      const mine = (s.recruitOffers ?? []).filter((offer) => offer.firmId === me?.firmId && offer.driverId === driver.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      const declinedLately = mine.some((offer) => offer.status === "declined" && offer.answeredAt && Date.now() - Date.parse(offer.answeredAt) < conf.declineWaitDays * 86_400_000)
      rows.push({
        driverId: driver.id,
        name: platform ? driver.name : maskedName(driver.name),
        firmName: platform ? s.firms.find((firm) => firm.id === driver.firmId)?.name : undefined,
        score: platform ? score.score : undefined,
        band: score.band,
        rating: score.rating,
        ratedTrips: stats.ratedTrips,
        trips: stats.trips,
        months: stats.months,
        completion: score.completion,
        cancelsPer100: score.cancelsPer100,
        wants: driver.openWants ?? [],
        zones: driver.openZones ?? [],
        myOffer: mine[0]?.status,
        canOffer: !platform && !mine.some((offer) => offer.status === "open") && !declinedLately,
        _score: score.score,
      } as RecruitRow & { _score: number })
    }
    commit(["drivers"])
    return clone(
      (rows as (RecruitRow & { _score: number })[])
        .sort((a, b) => b._score - a._score || b.trips - a.trips)
        .map(({ _score, ...row }) => {
          void _score
          return row
        }),
    )
  },
  async makeRecruitOffer(input) {
    await delay()
    const s = store()
    const me = actingAdmin()
    if (me?.role !== "firm_admin" || !me.firmId) throw new Error("Only firm admins send offers")
    requireRecruiting(s)
    recruitTick(s)
    const firm = recruitFirmCheck(s, me.firmId)
    const conf = recruitConf(s)
    const driver = s.drivers.find((row) => row.id === input.driverId)
    if (!driver || !driver.openToOffers || driver.approval !== "approved" || driver.archivedAt) throw new Error("This driver is not open to offers")
    if (driver.firmId === firm.id) throw new Error("This driver already drives for your firm")
    if (!LISTED_BANDS.includes(driverScore(statsOf(s, driver), conf).band)) throw new Error("This driver is not open to offers")
    if (input.kind !== "join" && input.kind !== "rent") throw new Error("Choose Join or Rent")
    if (!(driver.openWants ?? []).includes(input.kind)) throw new Error(`This driver is not looking to ${input.kind === "join" ? "join a firm" : "rent a car"}`)
    if (input.kind === "rent") {
      if (firm.type !== "rental") throw new Error("Only rental firms offer cars to rent")
      if (!input.carId || !s.cars.some((car) => car.id === input.carId && car.firmId === firm.id && !car.archivedAt)) throw new Error("Choose one of your cars")
      if (!input.weeklyRwf || input.weeklyRwf <= 0 || !isWholeRwf(input.weeklyRwf)) throw new Error("Give the weekly price")
      if (!input.startOn || input.startOn < kigaliDay(nowIso())) throw new Error("Give a start date from today")
    }
    if ((input.note ?? "").length > 300) throw new Error("The note is up to 300 characters")
    const offers = (s.recruitOffers ??= [])
    if (offers.some((offer) => offer.firmId === firm.id && offer.driverId === driver.id && offer.status === "open")) throw new Error("Your firm already has an open offer for this driver")
    if (offers.some((offer) => offer.firmId === firm.id && offer.driverId === driver.id && offer.status === "declined" && offer.answeredAt && Date.now() - Date.parse(offer.answeredAt) < conf.declineWaitDays * 86_400_000)) {
      throw new Error(`This driver declined your offer. You can offer again ${conf.declineWaitDays} days after`)
    }
    if (offers.filter((offer) => offer.firmId === firm.id && offer.status === "open").length >= conf.maxOpenOffers) throw new Error(`Your firm has ${conf.maxOpenOffers} open offers. Wait for answers or withdraw one`)
    const rent = input.kind === "rent"
    const offer: RecruitOffer = {
      id: `RO-${Math.random().toString(16).slice(2, 10)}`,
      firmId: firm.id,
      driverId: driver.id,
      kind: input.kind,
      carId: rent ? input.carId : undefined,
      weeklyRwf: rent ? input.weeklyRwf : undefined,
      depositRwf: rent ? (input.depositRwf ?? 0) : undefined,
      startOn: rent ? input.startOn : undefined,
      note: input.note?.trim() || undefined,
      status: "open",
      createdBy: me.id,
      createdAt: nowIso(),
      expiresAt: new Date(Date.now() + conf.offerDays * 86_400_000).toISOString(),
    }
    offers.push(offer)
    recordAudit("added", "recruit_offers", offer.id, { kind: offer.kind, driverId: offer.driverId })
    notify(driverKey(driver.id), "recruit_offer", `New offer from ${firm.name}`, rent ? `An offer to rent a car from ${firm.name}.` : `An offer to join ${firm.name}.`, `recruit-${offer.id}`)
    commit(["drivers", "audit", "notifications"])
  },
  async answerRecruitOffer(offerId, accept) {
    await delay()
    const s = store()
    recruitTick(s)
    const offer = (s.recruitOffers ?? []).find((row) => row.id === offerId)
    const driver = s.drivers.find((row) => row.id === myDriverId())
    if (!offer || !driver || offer.driverId !== driver.id) throw new Error("No such offer")
    if (offer.status !== "open") throw new Error("This offer is no longer open")
    if (!accept) Object.assign(offer, { status: "declined", answeredAt: nowIso() })
    else {
      requireRecruiting(s)
      if ((s.driverMoves ?? []).some((row) => row.driverId === driver.id && (row.status === "pending" || row.status === "approved"))) throw new Error("You already have a move in progress")
      Object.assign(offer, { status: "accepted", answeredAt: nowIso() })
      ;(s.driverMoves ??= []).push({
        id: `MV-${Math.random().toString(16).slice(2, 10)}`,
        driverId: driver.id,
        offerId: offer.id,
        fromFirm: driver.firmId,
        toFirm: offer.firmId,
        kind: offer.kind,
        status: "pending",
        noticeUntil: new Date(Date.now() + recruitConf(s).noticeDays * 86_400_000).toISOString(),
        createdAt: nowIso(),
      })
      Object.assign(driver, { openToOffers: false, openSince: undefined })
    }
    recordAudit("changed", "recruit_offers", offer.id, { status: offer.status })
    for (const admin of s.admins.filter((row) => row.role === "firm_admin" && row.firmId === offer.firmId && row.active !== false)) {
      notify(`admin:${admin.id}`, "recruit_answer", accept ? "Offer accepted" : "Offer declined", accept ? `${driver.name} accepted your offer. Approve the move in Recruit.` : "A driver declined your offer.", `recruit-answer-${offer.id}`)
    }
    commit(["drivers", "audit", "notifications"])
  },
  async withdrawRecruitOffer(offerId, reason) {
    await delay()
    const s = store()
    const why = needReason(reason)
    const me = actingAdmin()
    const offer = (s.recruitOffers ?? []).find((row) => row.id === offerId)
    if (!offer || !(me?.role === "platform_admin" || (me?.role === "firm_admin" && me.firmId === offer.firmId))) throw new Error("No such offer")
    if (offer.status !== "open") throw new Error("This offer is no longer open")
    Object.assign(offer, { status: "withdrawn", answeredAt: nowIso(), withdrawReason: why })
    recordAudit("changed", "recruit_offers", offer.id, { status: "withdrawn" })
    commit(["drivers", "audit"])
  },
  async decideDriverMove(moveId, approve, reason) {
    await delay()
    const s = store()
    const me = actingAdmin()
    const move = (s.driverMoves ?? []).find((row) => row.id === moveId)
    if (!move || !(me?.role === "platform_admin" || (me?.role === "firm_admin" && me.firmId === move.toFirm))) throw new Error("No such move")
    if (move.status !== "pending") throw new Error("This move is already decided")
    if (approve) {
      const driver = s.drivers.find((row) => row.id === move.driverId)
      if ((driver?.documents ?? []).some((doc) => documentBlocks(doc, kigaliDay(nowIso())))) throw new Error("The driver's documents must all be valid before the move is approved")
      Object.assign(move, { status: "approved", decidedBy: me?.id, decidedAt: nowIso() })
    } else Object.assign(move, { status: "refused", decidedBy: me?.id, decidedAt: nowIso(), refuseReason: needReason(reason ?? "") })
    recordAudit("changed", "driver_moves", move.id, { status: move.status })
    recruitTick(s)
    commit(["drivers", "audit"])
  },
  async getRecruitActivity() {
    await delay()
    const s = store()
    const me = actingAdmin()
    const platform = me?.role === "platform_admin"
    if (!platform && me?.role !== "firm_admin") throw new Error("Only firm admins and platform admins")
    if (recruitTick(s)) commit(["drivers", "notifications"])
    const firmName = (id: string) => s.firms.find((firm) => firm.id === id)?.name ?? ""
    const mine = (firmId: string) => platform || firmId === me?.firmId
    const offers = (s.recruitOffers ?? [])
      .filter((offer) => mine(offer.firmId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((offer) => {
        const driver = s.drivers.find((row) => row.id === offer.driverId)
        const shown = platform || offer.status === "accepted"
        return {
          id: offer.id, firmId: offer.firmId, firmName: firmName(offer.firmId), driverId: offer.driverId,
          driverName: shown ? (driver?.name ?? "") : maskedName(driver?.name ?? ""),
          driverPhone: shown ? driver?.phone : undefined, driverEmail: shown ? driver?.email : undefined,
          kind: offer.kind, weeklyRwf: offer.weeklyRwf, startOn: offer.startOn, status: offer.status, createdAt: offer.createdAt, expiresAt: offer.expiresAt, answeredAt: offer.answeredAt,
        }
      })
    const moves = (s.driverMoves ?? [])
      .filter((move) => platform || move.fromFirm === me?.firmId || move.toFirm === me?.firmId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((move) => ({ id: move.id, driverId: move.driverId, driverName: s.drivers.find((row) => row.id === move.driverId)?.name ?? "", fromFirm: firmName(move.fromFirm), toFirm: firmName(move.toFirm), fromFirmId: move.fromFirm, toFirmId: move.toFirm, kind: move.kind, status: move.status, noticeUntil: move.noticeUntil, createdAt: move.createdAt, doneAt: move.doneAt }))
    const firm = me?.firmId ? s.firms.find((row) => row.id === me.firmId) : undefined
    const blockedUntil = firm?.recruitBlockedUntil && Date.parse(firm.recruitBlockedUntil) > Date.now() ? firm.recruitBlockedUntil : undefined
    return clone({ offers, moves, blockedUntil, settings: recruitConf(s) })
  },
  async setRecruitSettings(settings, reason) {
    await delay()
    platformOnly()
    needReason(reason)
    const problem = checkRecruitSettings(settings)
    if (problem) throw new Error(problem)
    const s = store()
    s.recruitSettings = clone(settings)
    recordAudit("changed", "app_settings", "recruit", { recruit: settings })
    commit(["drivers", "audit"])
  },
  async confirmIncident(incidentId, reason) {
    await delay()
    platformOnly()
    needReason(reason)
    const incident = store().incidents.find((row) => row.id === incidentId)
    if (!incident || incident.confirmedAt) throw new Error("No such incident, or it is already confirmed")
    Object.assign(incident, { confirmedAt: nowIso(), confirmedBy: actingAdmin()?.id })
    recordAudit("changed", "incidents", incident.id, { confirmedAt: incident.confirmedAt })
    commit(["incidents", "audit"])
  },
  async getAccounts() {
    await delay()
    platformOnly()
    const s = store()
    const lastSignIn = (email?: string) => (email ? (s.signInHistory ?? []).find((event) => event.email === email && event.event === "sign_in")?.at : undefined)
    const row = (kind: AccountKind, item: Rider | Driver | AdminUser, detail?: string): LoginAccount => {
      const email = rowLogin(kind === "customer" ? "rider" : kind === "driver" ? "driver" : "admin", item)
      const account = email ? accountFor(email) : undefined
      return {
        kind,
        id: item.id,
        name: item.name,
        email: email ?? item.email,
        phone: item.phone,
        detail,
        hasLogin: !!account,
        lastSignInAt: lastSignIn(account?.email),
        accessOffAt: item.accessOffAt,
        accessOffReason: item.accessOffReason,
        mustChangePassword: !!item.mustChangePassword,
        tempPasswordUntil: item.tempPasswordUntil,
        archivedAt: item.archivedAt,
      }
    }
    return clone([
      ...s.riders.map((item) => row("customer", item)),
      ...s.drivers.map((item) => row("driver", item, s.firms.find((firm) => firm.id === item.firmId)?.name)),
      ...s.admins.map((item) => row("staff", item, item.role)),
    ].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)))
  },
  async setAccountAccess(kind, id, on, reason) {
    await delay()
    const target = accountTarget(kind, id, reason)
    for (const item of target.rows) Object.assign(item, on ? { accessOffAt: undefined, accessOffReason: undefined } : { accessOffAt: nowIso(), accessOffReason: accountReason(reason) })
    if (!on) endLocalSessions(target.rows)
    commit(["riders", "drivers", "admins", "audit"])
  },
  async giveTempPassword(kind, id, reason) {
    await delay()
    const target = accountTarget(kind, id, reason)
    if (!target.account) throw new Error("This person has no login yet. Send a reset code instead: it makes their login")
    const password = makeTempPassword()
    const fresh = newAccount(target.account.email, password, nowIso())
    Object.assign(target.account, { salt: fresh.salt, hash: fresh.hash })
    const until = new Date(Date.now() + TEMP_PASSWORD_HOURS * 3_600_000).toISOString()
    for (const item of target.rows) Object.assign(item, { mustChangePassword: true, tempPasswordUntil: until })
    endLocalSessions(target.rows)
    commit(["riders", "drivers", "admins", "audit"])
    return password
  },
  async signOutEverywhere(kind, id, reason) {
    await delay()
    const target = accountTarget(kind, id, reason)
    if (!target.account) throw new Error("This person has no login yet")
    endLocalSessions(target.rows)
    recordAudit("changed", target.entity, id, { _action: "signed_out_everywhere" })
    commit(["audit"])
  },
  async sendResetCode(kind, id, reason) {
    await delay()
    const target = accountTarget(kind, id, reason)
    const email = target.account?.email ?? target.row.email?.toLowerCase()
    if (!email) throw new Error("This person has no email to send a code to")
    recordAudit("changed", target.entity, id, { _action: "reset_code_sent" })
    commit(["audit"])
    return this.requestPasswordCode(email, kind)
  },
  async changeMyPassword({ login, current, password, portal }) {
    await delay(200)
    const account = checkPassword(login, current, portal)
    loginGate(account, false)
    checkLocalPassword(password)
    if (password === current) throw new Error("Choose a password different from the temporary one")
    const fresh = newAccount(account.email, password, nowIso())
    Object.assign(account, { salt: fresh.salt, hash: fresh.hash })
    for (const item of rowsOfLogin(account.email)) Object.assign(item, { mustChangePassword: false, tempPasswordUntil: undefined })
    logSignIn("password_reset", account.email, portal)
    commit(["riders", "drivers", "admins", "audit"])
  },

  async signInRider({ phone, name, consent, joinCode }) {
    await delay(300)
    const normalized = normalizePhone(phone)
    if (!normalized) throw new Error("Enter a valid Rwandan mobile number")
    const s = store()
    const existing = s.riders.find((rider) => normalizePhone(rider.phone) === normalized)
    let company: string | undefined
    if (joinCode) {
      const match = s.companies.find((item) => item.joinCode.toLowerCase() === joinCode.trim().toLowerCase() && item.status === "active")
      if (!match) throw new Error("That company code was not found")
      company = match.id
    }
    if (existing) {
      // Staff added by their company admin accept the Terms on their first sign-in.
      if (!existing.consentAt) {
        if (!consent) throw new Error("Accept the Terms and Privacy Policy to continue")
        existing.consentAt = nowIso()
      }
      if (company) existing.companyId = company
      commit(["riders"])
      return clone(existing)
    }
    if (!name?.trim()) throw new Error("Enter your name to create your account")
    if (!consent) throw new Error("Accept the Terms and Privacy Policy to continue")
    const rider = newRider(normalized, name.trim(), company)
    s.riders.unshift(rider)
    commit(["riders"])
    return clone(rider)
  },

  async updateRider(riderId, update) {
    await delay()
    const rider = store().riders.find((item) => item.id === riderId)
    if (!rider) throw new Error("Customer not found")
    Object.assign(rider, update)
    commit(["riders"])
    return clone(rider)
  },

  async quoteTrip(input) {
    await delay(120)
    return quote(input)
  },

  async getPickupEtas(pickup, types) {
    await delay(120)
    expireOffers()
    const s = store()
    return pickupEtas(typeof pickup === "string" ? pickup : [pickup.lng, pickup.lat], types, s.drivers, s.cars, s.firms, gpsContext(s))
  },

  async getRoadFactor() {
    return store().settings.gpsRoadFactor ?? defaultSettings.gpsRoadFactor
  },

  async createBooking(input) {
    await delay(400)
    const s = store()
    const rider = s.riders.find((item) => item.id === input.riderId)
    if (!rider) throw new Error("Customer not found")
    const points = input.pickupAt && input.dropoffAt ? { pickup: storedPoint(input.pickupAt), dropoff: storedPoint(input.dropoffAt) } : undefined
    if (!points && input.pickup === input.dropoff && input.type !== "hourly" && input.type !== "daily") throw new FareError("Choose different pickup and drop-off places")
    if (input.type !== "shared_commute" && input.paymentMethod === "company_account" && !rider.companyId) throw new Error("Only company staff can book this")
    // Step 9: the same rules as the Postgres booking guard.
    if (rider.archivedAt || rider.suspendedAt) throw new Error("This account cannot book rides. Contact Flyt support")
    if (s.places.some((place) => (place.id === input.pickup || place.id === input.dropoff) && place.archivedAt)) throw new Error("This place is no longer available")
    // The fare is calculated here from the active plan, never taken from the screen.
    const priced = quote(input)
    const firm = findFirm(priced.firmId)
    const now = nowIso()
    // Step 4: a picked point keeps the nearest place too (zones, busy areas, commute routes).
    const pickup = priced.pickupPlace ?? input.pickup
    const dropoff = priced.dropoffPlace ?? input.dropoff
    // Step 10: the rider's company route first, else a public route while public shared rides are on (create_booking_at).
    const publicOn = featureOn(s, "publicSharedRides")
    const route =
      input.type === "shared_commute"
        ? s.commuteRoutes
            .filter((item) => !item.archivedAt && !item.paused && item.stops.includes(pickup) && item.stops.includes(dropoff) && ((rider.companyId && item.companyId === rider.companyId) || (item.isPublic && publicOn)))
            .sort((a, b) => Number(b.companyId === rider.companyId) - Number(a.companyId === rider.companyId) || a.id.localeCompare(b.id))[0]
        : undefined
    if (input.type === "shared_commute" && !route) throw new Error("No shared route between these stops")
    const at = input.scheduledFor ?? now
    if (route && seatsLeft(route, at) <= 0) throw new Error("This departure is full. Pick another time")
    // Step 10: who pays what, fixed now (app.split_fare).
    const split = splitFare({
      fare: priced.fare,
      type: input.type,
      paymentMethod: input.paymentMethod,
      at,
      rider,
      company: s.companies.find((company) => company.id === rider.companyId),
      benefits: s.benefits ?? [],
      trips: s.trips,
      publicRoute: route?.isPublic,
      publicRidesOn: publicOn,
    })
    const paymentMethod = split.paymentMethod
    const trip: Trip = {
      id: `FLT-${Date.now().toString().slice(-6)}`,
      type: input.type,
      riderId: rider.id,
      companyId: split.companyId,
      companyPays: split.companyPays,
      customerPays: split.customerPays,
      firmId: firm.id,
      pickup,
      dropoff,
      ...(points ? { pickupAt: points.pickup, dropoffAt: points.dropoff } : {}),
      distanceKm: priced.distanceKm,
      ...(points ? { distanceSource: priced.distanceSource ?? "estimated" } : {}),
      ...(points && priced.routeMinutes != null ? { routeMinutes: priced.routeMinutes } : {}),
      hireQuantity: input.type === "hourly" || input.type === "daily" ? input.hireQuantity ?? 1 : undefined,
      scheduledFor: input.scheduledFor,
      fare: priced.fare,
      platformFee: fareSplit(priced.fare, firm.feePercent).platformFee,
      planName: priced.planName,
      status: input.scheduledFor ? "scheduled" : "requested",
      paymentMethod,
      paymentStatus: split.paymentStatus,
      commuteRouteId: route?.id,
      createdAt: now,
      updatedAt: now,
    }
    s.trips.unshift(trip)
    s.pins[trip.id] = { pin: newPin(), wrongTries: 0 }
    const booked = clone(trip)
    // A "now" booking gets its first automatic offer straight away (the booking itself is returned as booked).
    if (trip.status === "requested") autoOffer(trip)
    commit(["notifications", "trips", "offers", "drivers", "cars"])
    return booked
  },

  async assignDriver(tripId, driverId, byAdminId) {
    await delay()
    expireOffers()
    const trip = findTrip(tripId)
    const driver = findDriver(driverId)
    checkDispatch(trip, driver, byAdminId)
    assertMove(trip.status, "assigned")
    // A person took the trip over: no more automatic offers for it.
    trip.autoOfferEnded ??= "ops"
    attach(trip, driver)
    move(trip, "assigned")
    commit(["notifications", "trips", "drivers", "cars", "offers"])
    return clone(trip)
  },

  async reassignDriver(tripId, driverId, byAdminId) {
    await delay()
    const trip = findTrip(tripId)
    // Step 9: platform admins may also move a trip whose driver has arrived.
    const platform = (byAdminId ? store().admins.find((item) => item.id === byAdminId) : actingAdmin())?.role !== "firm_admin"
    if (!reassignableStatuses.includes(trip.status) && !(trip.status === "driver_arrived" && platform)) throw new Error("This trip can no longer be reassigned")
    if (trip.driverId === driverId) throw new Error("This driver already has the trip")
    const next = findDriver(driverId)
    checkDispatch(trip, next, byAdminId)
    checkDriverCanTake(trip, next)
    for (const offer of store().offers) if (offer.tripId === trip.id && offer.status === "pending") offer.status = "expired"
    release(trip)
    // Back to assigned for the new driver, who gets a fresh offer.
    trip.status = "assigned"
    trip.acceptedAt = undefined
    trip.arrivedAt = undefined
    trip.autoOfferEnded ??= "ops"
    attach(trip, next)
    trip.updatedAt = nowIso()
    commit(["notifications", "trips", "drivers", "cars", "offers"])
    return clone(trip)
  },

  async stopAutoOffer(tripId) {
    await delay()
    const trip = findTrip(tripId)
    trip.autoOfferEnded ??= "ops"
    commit(["trips"])
    return clone(trip)
  },

  async setFirmAutoOffer(firmId, on) {
    await delay()
    const firm = findFirm(firmId)
    firm.autoOffer = on
    commit(["firms"])
    return clone(firm)
  },

  async respondOffer(offerId, accept) {
    await delay()
    const offer = store().offers.find((item) => item.id === offerId)
    if (!offer) throw new Error("Offer not found")
    if (offer.status !== "pending" || Date.parse(offer.expiresAt) <= Date.now()) {
      expireOffers()
      throw new Error("This offer has expired")
    }
    const trip = findTrip(offer.tripId)
    // Only the driver the trip is waiting for can answer. An accepted trip stays with its driver unless Ops reassigns it.
    if (trip.status !== "assigned" || trip.driverId !== offer.driverId) {
      offer.status = "expired"
      commit(["offers"])
      throw new Error("This trip has gone to another driver")
    }
    if (accept) {
      move(trip, "driver_arriving")
      offer.status = "accepted"
      trip.acceptedAt = nowIso()
    } else {
      offer.status = "declined"
      backToQueue(trip)
      // The next driver gets it (the one who declined never sees it again).
      autoOffer(trip)
    }
    commit(["notifications", "trips", "offers", "drivers", "cars"])
    return clone(trip)
  },

  async driverArrived(tripId) {
    await delay()
    const trip = findTrip(tripId)
    move(trip, "driver_arrived")
    trip.arrivedAt = nowIso()
    commit(["notifications", "trips"])
    return clone(trip)
  },

  async startTrip(tripId, pin) {
    await delay()
    const trip = findTrip(tripId)
    if (!pin || !/^\d{4}$/.test(pin)) throw new Error("Enter the customer's 4-digit trip PIN")
    const s = store()
    const entry = (s.pins[trip.id] ??= { pin: seedPin(trip.id), wrongTries: 0 })
    if (entry.wrongTries >= PIN_MAX_TRIES) throw new Error("Too many wrong PINs. Call Flyt Operations to start this trip")
    if (entry.pin !== pin) {
      entry.wrongTries += 1
      commit(["notifications", "trips"])
      throw new Error("That PIN is not right. Ask the customer for the PIN in their app")
    }
    move(trip, "in_progress")
    trip.startedAt = nowIso()
    commit(["notifications", "trips"])
    return clone(trip)
  },

  async endTrip(tripId) {
    await delay()
    const trip = findTrip(tripId)
    move(trip, "completed")
    trip.completedAt = nowIso()
    // Made-up EBM receipt number for local data. In production the firm's EBM system issues it.
    trip.receiptNo = `EBM-${trip.completedAt.slice(0, 4)}-${String(Math.floor(10000 + Math.random() * 89999))}`
    release(trip)
    commit(["notifications", "trips", "drivers", "cars"])
    return clone(trip)
  },

  async pauseTrip(tripId) {
    await delay()
    const trip = findTrip(tripId)
    if (trip.status !== "in_progress") throw new Error("Only a trip in progress can be paused")
    if (trip.pausedAt) throw new Error("This trip is already paused")
    trip.pausedAt = nowIso()
    trip.updatedAt = trip.pausedAt
    commit(["trips"])
    return clone(trip)
  },

  async resumeTrip(tripId) {
    await delay()
    const trip = findTrip(tripId)
    if (!trip.pausedAt) throw new Error("This trip is not paused")
    trip.pausedSeconds = totalPausedSeconds(trip, Date.now())
    trip.pausedAt = undefined
    trip.updatedAt = nowIso()
    commit(["trips"])
    return clone(trip)
  },

  async cancelTrip(tripId, by, reason) {
    await delay()
    if (!reason.trim()) throw new Error("Choose a reason")
    const trip = findTrip(tripId)
    // Ops cancels on the rider's behalf, so it uses the rider-cancel status; cancelledBy records who did it.
    const status: TripStatus = by === "driver" ? "cancelled_by_driver" : "cancelled_by_rider"
    // Who and why are set first, so the notices can say it (Step 6: Ops cancels tell the customer the reason).
    trip.cancelledBy = by
    trip.cancelReason = reason.trim()
    move(trip, status)
    for (const offer of store().offers) if (offer.tripId === trip.id && offer.status === "pending") offer.status = "expired"
    release(trip)
    trip.cancelledAt = nowIso()
    trip.cancelledBy = by
    trip.cancelReason = reason.trim()
    commit(["notifications", "trips", "drivers", "cars", "offers"])
    return clone(trip)
  },

  async markNoDriverFound(tripId) {
    await delay()
    const trip = findTrip(tripId)
    move(trip, "no_driver_found")
    trip.cancelledAt = nowIso()
    trip.cancelledBy = "system"
    trip.cancelReason = "No driver accepted"
    commit(["notifications", "trips"])
    return clone(trip)
  },

  async riderMarkPaid(tripId) {
    await delay()
    const trip = findTrip(tripId)
    if (trip.status !== "completed") throw new Error("Pay after the trip ends")
    if (trip.paymentMethod === "company_account") throw new Error("This trip is billed to your company")
    if (trip.paymentStatus === "paid") return clone(trip)
    trip.riderPaidAt = nowIso()
    trip.paymentStatus = "pending"
    trip.updatedAt = nowIso()
    commit(["notifications", "trips"])
    return clone(trip)
  },

  async confirmPayment(tripId, received) {
    await delay()
    const trip = findTrip(tripId)
    if (trip.status !== "completed" || trip.paymentMethod === "company_account") throw new Error("Nothing to confirm for this trip")
    trip.paymentStatus = received ? "paid" : "failed"
    trip.paidAt = received ? nowIso() : undefined
    if (received) notify(driverKey(trip.driverId), "payment_confirmed", "Payment confirmed", `Payment for trip ${trip.id} is confirmed.`, `trip:${trip.id}:paid`, trip.id)
    trip.updatedAt = nowIso()
    commit(["notifications", "trips"])
    return clone(trip)
  },

  async rateTrip(tripId, rating, tags, comment) {
    await delay()
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new Error("Rating must be 1 to 5 stars")
    const trip = findTrip(tripId)
    if (trip.status !== "completed") throw new Error("Rate after the trip ends")
    trip.riderRating = rating
    trip.ratingTags = tags?.length ? tags : undefined
    trip.ratingComment = comment?.trim() || undefined
    commit(["notifications", "trips"])
    return clone(trip)
  },

  async rateRider(tripId, rating) {
    await delay()
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new Error("Rating must be 1 to 5 stars")
    const trip = findTrip(tripId)
    if (trip.status !== "completed") throw new Error("Rate after the trip ends")
    trip.driverRating = rating
    commit(["notifications", "trips"])
    return clone(trip)
  },

  async addFirm(input) {
    await delay()
    const s = store()
    const name = input.name.trim()
    if (!name) throw new Error("Enter the firm name")
    if (!input.ruraLicenceNo.trim()) throw new Error("Enter the RURA licence number")
    if (!/^\d{9}$/.test(input.tin.trim())) throw new Error("TIN must be 9 digits")
    if (!input.momoMerchantCode.trim() || !input.airtelMerchantCode.trim()) throw new Error("Enter both merchant codes")
    if (![10, 12, 15].includes(input.feePercent)) throw new Error("Fee must be 10, 12 or 15%")
    for (const rate of [input.hourlyRate, input.dailyRate]) if (rate != null && !isWholeRwf(rate)) throw new Error("Rates must be whole Rwf amounts")
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.licenceExpiry)) throw new Error("Enter the licence expiry date")
    if (s.firms.some((firm) => firm.ruraLicenceNo.toLowerCase() === input.ruraLicenceNo.trim().toLowerCase())) throw new Error("A firm with this licence number already exists")
    const firm: Firm = { ...input, id: `firm-${Date.now()}`, name, ruraLicenceNo: input.ruraLicenceNo.trim(), tin: input.tin.trim(), momoMerchantCode: input.momoMerchantCode.trim(), airtelMerchantCode: input.airtelMerchantCode.trim() }
    s.firms.push(firm)
    commit(["firms"])
    return clone(firm)
  },

  async addDriver(input) {
    await delay()
    const s = store()
    const name = input.name.trim()
    if (!name) throw new Error("Enter the driver's name")
    const phone = normalizePhone(input.phone)
    if (!phone) throw new Error("Enter a valid Rwandan mobile number")
    if (s.drivers.some((driver) => normalizePhone(driver.phone) === phone)) throw new Error("A driver with this phone number already exists")
    const email = input.email?.trim().toLowerCase() || undefined
    if (email && !EMAIL_RE.test(email)) throw new Error("Enter a valid email address")
    if (email && s.drivers.some((driver) => driver.email?.toLowerCase() === email)) throw new Error("A driver with this email already exists")
    findFirm(input.firmId)
    if (input.carId) {
      const car = s.cars.find((item) => item.id === input.carId)
      if (!car || car.firmId !== input.firmId) throw new Error("Pick a car from the same firm")
      if (s.drivers.some((driver) => driver.carId === car.id)) throw new Error("This car already has a driver")
    }
    const id = `driver-${Date.now()}`
    // New drivers start pending until Flyt Operations checks their documents.
    const driver: Driver = { id, firmId: input.firmId, name, phone, email, rating: 5, status: "offline", approval: "pending", zone: input.zone, carId: input.carId, documents: buildDocuments(id, "driver", input.documents) }
    s.drivers.push(driver)
    commit(["drivers"])
    return clone(driver)
  },

  async addCar(input) {
    await delay()
    const s = store()
    const plate = normalizePlate(input.plate)
    if (!plate) throw new Error("Plate must look like RAB 123 C")
    if (s.cars.some((car) => car.plate === plate)) throw new Error("A car with this plate already exists")
    findFirm(input.firmId)
    if (!input.make.trim() || !input.model.trim() || !input.colour.trim()) throw new Error("Enter the make, model and colour")
    const thisYear = new Date().getFullYear()
    if (!Number.isInteger(input.year) || input.year < 2000 || input.year > thisYear + 1) throw new Error(`Year must be between 2000 and ${thisYear + 1}`)
    if (!Number.isInteger(input.seats) || input.seats < 1 || input.seats > 8) throw new Error("Seats must be 1 to 8")
    const id = `car-${Date.now()}`
    const car: Car = { id, firmId: input.firmId, plate, make: input.make.trim(), model: input.model.trim(), colour: input.colour.trim(), year: input.year, seats: input.seats, power: input.power, availability: "available", zone: input.zone, documents: buildDocuments(id, "car", input.documents) }
    s.cars.push(car)
    commit(["cars"])
    return clone(car)
  },

  async setDriverApproval(driverId, approval) {
    await delay()
    const driver = findDriver(driverId)
    // Same rules as Postgres: a firm admin approves or suspends their own firm's drivers; sole drivers (Flyt Ltd)
    // need a platform admin, a car and the car's documents in order.
    const by = isBrowser ? actingAdmin() : undefined
    const sole = store().firms.find((firm) => firm.id === driver.firmId)?.type === "flyt_direct"
    if (by && by.role !== "platform_admin" && (by.role !== "firm_admin" || by.firmId !== driver.firmId || (sole && approval === "approved")))
      throw new Error(sole ? "Only platform admins can do this" : "You can only manage your own firm")
    if (approval === "approved" && sole) {
      const car = store().cars.find((item) => item.id === driver.carId)
      if (!car) throw new Error("Add the driver's car before approval")
      if (driver.documents.some((doc) => documentBlocks(doc))) throw new Error("Expired, missing or rejected documents must be fixed before approval")
      if (car.documents.some((doc) => documentBlocks(doc))) throw new Error("The car's documents must be in order before approval")
    }
    if (approval === "suspended" && driver.status === "on_trip") {
      // Never stop a trip midway: the suspension takes effect when the current trip ends.
      driver.suspendAfterTrip = true
      commit(["drivers"])
      return clone(driver)
    }
    if (approval === "suspended") driver.status = "offline"
    if (approval === "approved" && driver.documents.some((doc) => documentBlocks(doc))) throw new Error("Expired, missing or rejected documents must be fixed before approval")
    if (driver.approval !== approval) {
      if (approval === "approved") notify(`driver:${driver.id}`, "account_approved", "Account approved", "You can go online now.", `approval:${driver.id}:${nowIso()}`)
      else notify(`driver:${driver.id}`, "account_suspended", "Account suspended", "Contact your firm or Flyt Operations.", `approval:${driver.id}:${nowIso()}`)
    }
    driver.approval = approval
    commit(["drivers", "notifications"])
    return clone(driver)
  },

  async reviewDocument({ adminId, owner, ownerId, type, decision, reason }) {
    await delay()
    const s = store()
    const admin = s.admins.find((item) => item.id === adminId)
    if (admin?.role !== "platform_admin") throw new Error("Only platform admins can approve or reject documents")
    const holder = owner === "driver" ? s.drivers.find((item) => item.id === ownerId) : s.cars.find((item) => item.id === ownerId)
    if (!holder) throw new Error(owner === "driver" ? "Driver not found" : "Car not found")
    const doc = holder.documents.find((item) => item.type === type)
    if (!doc) throw new Error("Unknown document")
    if (doc.review !== "pending_review") throw new Error("This document is not waiting for review")
    if (decision === "reject") {
      if (!reason?.trim()) throw new Error("Give a reason the driver can act on")
      doc.review = "rejected"
      doc.rejectReason = reason.trim().slice(0, 200)
    } else {
      if (type !== "national_id" && doc.expiryDate && doc.expiryDate < kigaliDay()) throw new Error("This document has already expired")
      doc.review = "on_file"
      doc.rejectReason = undefined
    }
    const who = owner === "driver" ? ownerId : s.drivers.find((item) => item.carId === ownerId)?.id
    const label = type.replace(/_/g, " ")
    if (decision === "reject") notify(driverKey(who), "document_rejected", "Document rejected", doc.rejectReason ?? "Send a new one.", `doc:${doc.id}:${nowIso()}`)
    else notify(driverKey(who), "document_approved", "Document approved", `${label} was approved.`, `doc:${doc.id}:${nowIso()}`)
    // A driver who was online with a document that is now rejected goes offline.
    if (owner === "driver" && decision === "reject") {
      const driver = holder as Driver
      if (driver.status === "online") driver.status = "offline"
    }
    commit([owner === "driver" ? "drivers" : "cars"])
    return clone(doc)
  },

  async addCompany(input) {
    await delay()
    const s = store()
    const name = input.name.trim()
    if (!name) throw new Error("Enter the company name")
    if (!input.contactName.trim()) throw new Error("Enter the contact person")
    const phone = normalizePhone(input.phone)
    if (!phone) throw new Error("Enter a valid Rwandan mobile number")
    if (!Number.isInteger(input.staffCount) || input.staffCount < 1) throw new Error("Staff count must be a whole number")
    if (s.companies.some((item) => item.name.toLowerCase() === name.toLowerCase())) throw new Error("A company with this name already exists")
    const taken = s.companies.map((item) => item.joinCode)
    const joinCode = input.joinCode?.trim().toUpperCase() || makeJoinCode(name, taken)
    if (!/^[A-Z0-9-]{4,20}$/.test(joinCode)) throw new Error("Join code: 4 to 20 letters, digits or dashes")
    if (taken.some((code) => code.toLowerCase() === joinCode.toLowerCase())) throw new Error("This join code is already used")
    const company: Company = { id: `co-${Date.now()}`, name, contactName: input.contactName.trim(), phone, staffCount: input.staffCount, status: input.status, joinCode }
    s.companies.push(company)
    commit(["companies"])
    return clone(company)
  },

  async addStaff() {
    await delay()
    // Step 10: staff are invited by email and accept themselves (add_staff in Postgres refuses the same way).
    throw new Error("Invite staff by email. They accept the invite in the Flyt App")
  },

  async removeStaff(companyId, riderId) {
    await delay()
    const s = store()
    const rider = s.riders.find((item) => item.id === riderId)
    if (!rider || rider.companyId !== companyId) throw new Error("This person is not on your staff list")
    rider.companyId = undefined
    for (const route of s.commuteRoutes) if (route.companyId === companyId) route.riderIds = route.riderIds.filter((id) => id !== riderId)
    commit(["riders", "routes"])
    return clone(rider)
  },

  async generateInvoices(period) {
    await delay(300)
    if (!canInvoicePeriod(period)) throw new Error("Pick this month or an earlier month")
    const s = store()
    const result = generateInvoices(period, s.firms, s.companies, s.trips, s.feeInvoices, s.companyInvoices, s.invoiceCredits ?? [])
    s.feeInvoices = result.feeInvoices
    s.companyInvoices = result.companyInvoices
    commit(["invoices"])
    return { period, created: result.created, refreshed: result.refreshed }
  },

  async setInvoiceStatus(kind, invoiceId, status) {
    await delay()
    const s = store()
    const invoice = kind === "fee" ? s.feeInvoices.find((item) => item.id === invoiceId) : s.companyInvoices.find((item) => item.id === invoiceId)
    if (!invoice) throw new Error("Invoice not found")
    if (nextInvoiceStatus[invoice.status] !== status) throw new Error("Invoices move from draft to sent to paid")
    if (status === "sent") {
      const owners = s.admins.filter((admin) => ("firmId" in invoice ? admin.firmId === invoice.firmId : admin.companyId === invoice.companyId))
      for (const admin of owners) notify(`admin:${admin.id}`, "invoice_sent", "Invoice sent", `Invoice ${invoice.id} for ${invoice.period} is ready.`, `invoice:${invoice.id}`)
    }
    invoice.status = status
    commit(["invoices", "notifications"])
    return clone(invoice)
  },

  async correctTripFare({ adminId, tripId, fare, reason }) {
    await delay()
    const s = store()
    const admin = s.admins.find((item) => item.id === adminId)
    if (admin?.role !== "platform_admin") throw new Error("Only platform admins can correct a fare")
    const trip = findTrip(tripId)
    if (trip.voidedAt) throw new Error("This trip is void. Its fare cannot change")
    if (trip.status !== "completed") throw new Error("Only a completed trip's fare can be corrected")
    if (!Number.isInteger(fare) || fare < 0) throw new Error("The fare must be a whole Rwf amount (0 voids the trip)")
    if (fare === trip.fare) throw new Error("The fare is already this amount")
    if (!reason.trim()) throw new Error("Give a reason for the correction")
    // The fee rate stays the one the trip was booked at.
    const percent = trip.corrections?.[0]?.feePercent ?? feePercentOf(trip)
    trip.corrections = [...(trip.corrections ?? []), { at: nowIso(), byAdminId: adminId, fromFare: trip.fare, toFare: fare, reason: reason.trim().slice(0, 200), feePercent: percent }]
    Object.assign(trip, keepSplit(trip, fare))
    trip.fare = fare
    trip.platformFee = fareSplit(fare, percent).platformFee
    trip.updatedAt = nowIso()
    commit(["notifications", "trips"])
    return clone(trip)
  },

  async addAdmin(input) {
    await delay()
    const s = store()
    const name = input.name.trim()
    if (!name) throw new Error("Enter the person's name")
    const phone = normalizePhone(input.phone)
    if (!phone) throw new Error("Enter a valid Rwandan mobile number")
    if (s.admins.some((admin) => !!admin.phone && normalizePhone(admin.phone) === phone && admin.role === input.role)) throw new Error("This person already has this role")
    if (input.role === "firm_admin" && !s.firms.some((firm) => firm.id === input.firmId)) throw new Error("Pick the firm")
    if (input.role === "company_admin" && !s.companies.some((company) => company.id === input.companyId)) throw new Error("Pick the company")
    const admin: AdminUser = { id: `admin-${Date.now()}`, name, phone, active: true, role: input.role, firmId: input.role === "firm_admin" ? input.firmId : undefined, companyId: input.role === "company_admin" ? input.companyId : undefined }
    s.admins.push(admin)
    commit(["admins"])
    return clone(admin)
  },

  async removeAdmin(adminId, byAdminId) {
    await delay()
    const s = store()
    const by = s.admins.find((item) => item.id === byAdminId)
    if (by?.role !== "platform_admin") throw new Error("Only platform admins can change the team")
    if (adminId === byAdminId) throw new Error("You cannot remove yourself")
    const admin = s.admins.find((item) => item.id === adminId)
    if (!admin) throw new Error("Team member not found")
    if (admin.role === "platform_admin" && admin.active !== false && s.admins.filter((item) => item.role === "platform_admin" && item.active !== false).length <= 1) throw new Error("Keep at least one active platform admin")
    s.admins = s.admins.filter((item) => item.id !== adminId)
    commit(["admins"])
  },

  async signInDriver({ phone }) {
    await delay(300)
    const normalized = normalizePhone(phone)
    if (!normalized) throw new Error("Enter a valid Rwandan mobile number")
    const driver = store().drivers.find((item) => normalizePhone(item.phone) === normalized)
    if (!driver) throw new Error("This number is not registered with a Flyt partner firm")
    return clone(driver)
  },

  async getDriverTrips(driverId) {
    await delay()
    expireOffers()
    return clone(store().trips.filter((trip) => trip.driverId === driverId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)))
  },

  async getDriverJob(tripId, driverId) {
    await delay()
    expireOffers()
    const s = store()
    const trip = s.trips.find((item) => item.id === tripId)
    // A driver sees a trip only while it is theirs, or once they drove it.
    if (!trip || trip.driverId !== driverId) return undefined
    const rider = s.riders.find((item) => item.id === trip.riderId)
    const forDriver = { ...riderForDriver(trip, rider, s.trips.filter((item) => item.riderId === trip.riderId)), verified: isVerifiedRider(rider, s.companies) }
    return clone({ trip, rider: forDriver, car: s.cars.find((item) => item.id === trip.carId), firm: s.firms.find((item) => item.id === trip.firmId) })
  },

  async submitDocument(driverId, type, expiryDate) {
    await delay()
    const driver = findDriver(driverId)
    const doc = driver.documents.find((item) => item.type === type)
    if (!doc) throw new Error("Unknown document")
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate) && type !== "national_id") throw new Error("Enter the expiry date")
    if (type !== "national_id" && expiryDate < kigaliDay()) throw new Error("This document has already expired")
    doc.review = "pending_review"
    doc.rejectReason = undefined
    if (type !== "national_id") doc.expiryDate = expiryDate
    commit(["drivers"])
    return clone(driver)
  },

  async setDriverPresence(driverId, presence) {
    await delay()
    const driver = findDriver(driverId)
    if (driver.status === "on_trip") throw new Error("Finish the current trip first")
    if (presence === "online" && driver.archivedAt) throw new Error("This driver is archived")
    if (presence === "online" && driver.approval !== "approved") throw new Error("Your account is not approved yet")
    if (presence === "online" && driver.documents.some((doc) => documentBlocks(doc))) throw new Error("A document is expired, missing or rejected. Send a new one before going online")
    driver.status = presence
    if (presence === "online") driver.lastSeenAt = nowIso()
    // Going offline forgets the last position at once (as the Postgres trigger does).
    const s = store()
    if (presence === "offline") s.positions = (s.positions ?? []).filter((item) => item.driverId !== driverId)
    commit(["drivers", "positions"])
    return clone(driver)
  },

  async reportPosition(driverId, position) {
    const s = store()
    const driver = findDriver(driverId)
    if (driver.status === "offline") throw new Error("Go online to share your location")
    const { lat, lng } = position
    if (!inRwanda([lng, lat])) throw new Error("This location is outside Rwanda")
    const positions = (s.positions ??= [])
    const last = positions.find((item) => item.driverId === driverId)
    const now = Date.now()
    if (last && now - Date.parse(last.at) < GPS_MIN_GAP_MS) return
    const row: DriverPosition = { driverId, lat, lng, accuracyM: position.accuracy, heading: position.heading, speedMps: position.speed, at: new Date(now).toISOString() }
    s.positions = [...positions.filter((item) => item.driverId !== driverId), row]
    driver.lastSeenAt = row.at
    if (driver.status === "on_trip") {
      const trip = s.trips.find((item) => item.driverId === driverId && ["driver_arriving", "driver_arrived", "in_progress"].includes(item.status))
      if (trip) s.routePoints = [...keepRecent(s.routePoints ?? [], now), { tripId: trip.id, lat, lng, at: row.at }]
    }
    commit(["positions"])
  },

  async driverSeen(driverId) {
    const driver = store().drivers.find((item) => item.id === driverId)
    if (!driver) return
    driver.lastSeenAt = nowIso()
    // Saved for the other tabs, without waking every screen: nothing on screen changes.
    commit([])
  },

  async getOfferEndsAt(tripId) {
    expireOffers()
    return store().offers.find((offer) => offer.tripId === tripId && offer.status === "pending")?.expiresAt
  },

  async getDriverPositions() {
    const s = store()
    // No RLS in the local store: screens pick what they may show (Ops by scope, riders only their trip's driver).
    const online = new Set(s.drivers.filter((driver) => driver.status !== "offline").map((driver) => driver.id))
    return clone((s.positions ?? []).filter((item) => online.has(item.driverId)))
  },

  async getTripRoute(tripId) {
    const s = store()
    return clone(keepRecent(s.routePoints ?? [], Date.now()).filter((point) => point.tripId === tripId))
  },

  // Phase 13: events. No RLS in the local store: Ops shows a firm admin only their firm's rows.
  async getEvents(tripId) {
    await delay()
    const s = store()
    const keepFrom = Date.now() - (s.settings.eventsKeepDays ?? defaultSettings.eventsKeepDays) * 86_400_000
    s.events = (s.events ??= seedEvents(s)).filter((event) => Date.parse(event.at) >= keepFrom)
    return clone(s.events.filter((event) => !tripId || event.tripId === tripId).slice(0, 1000))
  },

  async exportEvents(fromDay, toDay) {
    await delay()
    requirePlatform(actingAdmin()?.id)
    if (!fromDay || !toDay || toDay < fromDay) throw new Error("Pick a start and an end day")
    const s = store()
    return (s.events ??= seedEvents(s))
      .filter((event) => {
        const day = kigaliDay(new Date(event.at))
        return day >= fromDay && day <= toDay
      })
      .sort((a, b) => a.at.localeCompare(b.at))
      .slice(0, 50_000)
      .map((event) => ({ at: event.at.slice(0, 16) + ":00.000Z", kind: event.kind, trip: pseudonym("trip", event.tripId), firm: event.firmId, driver: pseudonym("driver", event.driverId), rider: pseudonym("rider", event.riderId), data: { ...event.data } }))
  },

  async setActivePlan(name) {
    await delay()
    const pricing = store().pricing
    if (!pricing.plans.some((plan) => plan.name === name)) throw new Error("Unknown plan")
    for (const plan of pricing.plans) plan.isActive = plan.name === name
    commit(["pricing"])
    return clone(pricing)
  },

  async updatePlan(name, values) {
    await delay()
    const plan = store().pricing.plans.find((item) => item.name === name)
    if (!plan) throw new Error("Unknown plan")
    for (const [key, value] of Object.entries(values)) if (value != null && (!Number.isInteger(value) || value < 0)) throw new Error(`${key} must be a whole number`)
    Object.assign(plan, values)
    commit(["pricing"])
    return clone(store().pricing)
  },

  async updateAirportZones(zones) {
    await delay()
    for (const zone of zones) if (zone.price != null && (!Number.isInteger(zone.price) || zone.price <= 0)) throw new Error("Zone prices must be whole Rwf amounts")
    store().pricing.airportZones = zones
    commit(["pricing"])
    return clone(store().pricing)
  },

  async setTariff(tariff) {
    await delay()
    requirePlatform()
    const s = store()
    pricingOf(s).tariff = checkTariff(tariff, kigaliDay(new Date()))
    commit(["pricing"])
    return clone(pricingOf(s))
  },

  async setFirmFee(firmId, feePercent) {
    await delay()
    if (![10, 12, 15].includes(feePercent)) throw new Error("Fee must be 10, 12 or 15%")
    const firm = findFirm(firmId)
    firm.feePercent = feePercent
    commit(["firms"])
    return clone(firm)
  },

  async setFirmRates(firmId, rates) {
    await delay()
    for (const rate of [rates.hourlyRate, rates.dailyRate]) if (rate != null && !isWholeRwf(rate)) throw new Error("Rates must be whole Rwf amounts")
    const firm = findFirm(firmId)
    // Fares already booked stay fixed; new hire bookings use the new rates.
    firm.hourlyRate = rates.hourlyRate ?? undefined
    firm.dailyRate = rates.dailyRate ?? undefined
    commit(["firms"])
    return clone(firm)
  },

  async reportIncident(input) {
    await delay()
    const incident = { id: `INC-${Date.now().toString().slice(-5)}`, status: "open" as const, notes: [], createdAt: nowIso(), ...input }
    store().incidents.unshift(incident)
    const trip = store().trips.find((item) => item.id === incident.tripId)
    for (const key of adminKeysFor(trip)) notify(key, "incident_opened", "Incident opened", incident.description.slice(0, 120), `incident:${incident.id}`, incident.tripId)
    commit(["incidents", "notifications"])
    return clone(incident)
  },

  async updateIncident(incidentId, update) {
    await delay()
    const incident = store().incidents.find((item) => item.id === incidentId)
    if (!incident) throw new Error("Incident not found")
    const note = update.note?.trim()
    if (!note && !update.status) throw new Error("Add a note or change the status")
    if (note) incident.notes.push(note.slice(0, 500))
    if (update.status) incident.status = update.status
    commit(["incidents"])
    return clone(incident)
  },


  // ── Phase 6B additions ─────────────────────────────────────────────────────────────────

  async getNotifications(viewer) {
    await delay(60)
    runReminders()
    const key = viewerKey(viewer)
    return clone(store().notifications.filter((item) => item.to === key).map((item): AppNotification => ({ id: item.id, type: item.type, title: item.title, body: item.body, link: item.link, tripId: item.tripId, createdAt: item.createdAt, readAt: item.readAt })))
  },
  async markNotificationsRead(viewer, ids) {
    const key = viewerKey(viewer)
    const at = nowIso()
    for (const item of store().notifications) if (item.to === key && !item.readAt && (!ids || ids.includes(item.id))) item.readAt = at
    commit(["notifications"])
  },
  async getNotificationMutes(viewer) {
    return clone(store().mutes[viewerKey(viewer)] ?? [])
  },
  async setNotificationMute(viewer, type, muted) {
    const s = store()
    const key = viewerKey(viewer)
    const current = new Set(s.mutes[key] ?? [])
    if (muted) current.add(type)
    else current.delete(type)
    s.mutes[key] = [...current]
    commit(["notifications"])
  },
  async savePushSubscription(viewer, subscription) {
    const s = store()
    s.pushSubscriptions = s.pushSubscriptions.filter((item) => item.endpoint !== subscription.endpoint)
    s.pushSubscriptions.push({ ...subscription, to: viewerKey(viewer) })
    commit(["notifications"])
  },
  async deletePushSubscription(endpoint) {
    const s = store()
    s.pushSubscriptions = s.pushSubscriptions.filter((item) => item.endpoint !== endpoint)
    commit(["notifications"])
  },

  async getTripPin(tripId) {
    const s = store()
    const trip = s.trips.find((item) => item.id === tripId)
    // Step 5: only once a driver has accepted, until the trip starts (the trip_pins policy in Postgres).
    if (!trip || !PIN_VISIBLE.includes(trip.status)) return undefined
    return tripPinOf(trip.id)
  },

  async getChat(tripId, channel) {
    await delay(60)
    return clone(store().chat.filter((item) => item.tripId === tripId && item.channel === channel).sort((a, b) => a.createdAt.localeCompare(b.createdAt)))
  },
  async sendChat({ tripId, channel, body, quickReply, from }) {
    await delay(80)
    const s = store()
    const trip = findTrip(tripId)
    const text = body.trim()
    const admin = from.sender === "company" ? s.admins.find((item) => item.id === from.senderId) : undefined
    const role = chatRole(trip, channel, from.sender === "rider" ? { riderId: from.senderId } : from.sender === "driver" ? { driverId: from.senderId } : { companyId: admin?.companyId })
    if (!role) throw new Error("This is not your trip")
    if (!chatOpen(trip, s.lostItems)) throw new Error("Chat is closed for this trip")
    if (!text) throw new Error("Write a message")
    if (hasPhoneNumber(text)) throw new Error("Phone numbers cannot be sent in chat")
    const message = { id: `msg-${Date.now()}-${Math.floor(Math.random() * 1000)}`, tripId, channel, sender: role, senderId: from.senderId, body: text.slice(0, 500), quickReply: !!quickReply, createdAt: nowIso() }
    s.chat.push(message)
    if (role !== "driver") notify(driverKey(trip.driverId), "chat_message", "New message", text.slice(0, 120), `chat:${message.id}`, trip.id)
    else if (channel === "rider_driver") notify(riderKey(trip), "chat_message", "New message from your driver", text.slice(0, 120), `chat:${message.id}`, trip.id)
    else for (const item of s.admins.filter((a) => a.role === "company_admin" && a.companyId === trip.companyId)) notify(`admin:${item.id}`, "chat_message", "New message from the driver", text.slice(0, 120), `chat:${message.id}`, trip.id)
    commit(["chat", "notifications"])
    return clone(message)
  },

  async getFavouriteDrivers(riderId) {
    return clone(store().favourites.filter((item) => !riderId || item.riderId === riderId))
  },
  async setFavouriteDriver(riderId, driverId, favourite) {
    await delay()
    const s = store()
    if (favourite) {
      if (!s.trips.some((trip) => trip.riderId === riderId && trip.driverId === driverId && trip.status === "completed")) throw new Error("You can favourite a driver after a trip with them")
      if (!s.favourites.some((item) => item.riderId === riderId && item.driverId === driverId)) s.favourites.push({ riderId, driverId, createdAt: nowIso() })
    } else {
      s.favourites = s.favourites.filter((item) => !(item.riderId === riderId && item.driverId === driverId))
    }
    commit(["extras"])
  },

  async getDriverPreferences() {
    return clone(store().preferences)
  },
  async setDriverPreferences(driverId, preferences) {
    await delay()
    const s = store()
    findDriver(driverId)
    if (!preferences.rideTypes.length) throw new Error("Pick at least one ride type")
    if (preferences.headingHomeZone) {
      const until = preferences.headingHomeUntil ? Date.parse(preferences.headingHomeUntil) : NaN
      if (!(until > Date.now()) || until > Date.now() + HEADING_HOME_MAX_HOURS * 3_600_000) throw new Error("Heading home lasts up to 12 hours")
    }
    const row = { driverId, rideTypes: [...preferences.rideTypes], headingHomeZone: preferences.headingHomeZone || undefined, headingHomeUntil: preferences.headingHomeZone ? preferences.headingHomeUntil : undefined }
    s.preferences = [...s.preferences.filter((item) => item.driverId !== driverId), row]
    commit(["extras", "drivers"])
    return clone(row)
  },

  async getBusyAreas(driverId) {
    await delay(60)
    const s = store()
    const driver = driverId ? s.drivers.find((item) => item.id === driverId) : undefined
    if (!driver) return busyAreas(s.trips)
    return busyAreas(s.trips, Date.now(), {
      driver,
      firmAutoOffer: s.firms.find((firm) => firm.id === driver.firmId)?.autoOffer !== false,
      prefs: preferencesOf(driver.id, s.preferences),
      offeredTripIds: new Set(s.offers.filter((offer) => offer.driverId === driver.id).map((offer) => offer.tripId)),
      autoOfferEnabled: settingsNow().autoOfferEnabled,
    })
  },

  async getFreeCars() {
    await delay(60)
    const s = store()
    const activeFirms = new Set(s.firms.filter((firm) => firm.status === "active").map((firm) => firm.id))
    return s.drivers
      .filter((driver) => driver.approval === "approved" && driver.status === "online" && activeFirms.has(driver.firmId) && s.cars.some((car) => car.id === driver.carId && car.availability === "available"))
      .map((driver) => ({ key: `car-${hashOf(driver.id).toString(36)}`, zone: driver.zone }))
  },

  async createTripShare(tripId) {
    await delay()
    const trip = findTrip(tripId)
    if (endedStatuses.includes(trip.status)) throw new Error("This trip has ended")
    const bytes = new Uint8Array(24)
    crypto.getRandomValues(bytes)
    const token = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")
    store().shares.push({ token, tripId })
    commit(["extras"])
    return token
  },
  async revokeTripShares(tripId) {
    for (const share of store().shares) if (share.tripId === tripId && !share.revokedAt) share.revokedAt = nowIso()
    commit(["extras"])
  },
  async getSharedTrip(token) {
    await delay(60)
    const s = store()
    const share = s.shares.find((item) => item.token === token && !item.revokedAt)
    const trip = share && s.trips.find((item) => item.id === share.tripId)
    if (!trip || endedStatuses.includes(trip.status)) return undefined
    const driver = s.drivers.find((item) => item.id === trip.driverId)
    const car = s.cars.find((item) => item.id === trip.carId)
    const eta = driver && trip.status === "driver_arriving" ? pickupMinutes(driverKmToPickup(driver, trip, gpsContext(s)).km) : undefined
    const position = (s.positions ?? []).find((item) => item.driverId === trip.driverId && Date.now() - Date.parse(item.at) < LAST_POSITION_MS)
    return clone({
      status: trip.status,
      type: trip.type,
      pickup: trip.pickup,
      dropoff: trip.dropoff,
      pickupAt: trip.pickupAt,
      dropoffAt: trip.dropoffAt,
      acceptedAt: trip.acceptedAt,
      arrivedAt: trip.arrivedAt,
      startedAt: trip.startedAt,
      pickupEtaMinutes: eta,
      distanceKm: trip.distanceKm,
      driverFirstName: driver?.name.split(/\s+/)[0],
      car: car ? { plate: car.plate, make: car.make, model: car.model, colour: car.colour } : undefined,
      pausedAt: trip.pausedAt,
      pausedSeconds: trip.pausedSeconds ?? 0,
      position: position && ["driver_arriving", "driver_arrived", "in_progress"].includes(trip.status) ? { lat: position.lat, lng: position.lng, speedMps: position.speedMps, at: position.at } : undefined,
    })
  },

  async getLostItems() {
    await delay(60)
    return clone(store().lostItems)
  },
  async reportLostItem(tripId, description) {
    await delay()
    const s = store()
    const trip = findTrip(tripId)
    if (trip.status !== "completed" || !trip.driverId) throw new Error("Report a lost item after a completed trip")
    if (trip.completedAt && Date.parse(trip.completedAt) < Date.now() - LOST_ITEM_DAYS * 86_400_000) throw new Error("Lost items can be reported up to 30 days after the trip")
    const text = description.trim()
    if (!text) throw new Error("Describe the item")
    const incident = { id: `INC-${Date.now().toString().slice(-5)}`, tripId, type: "lost_item" as const, description: `Lost item: ${text.slice(0, 480)}`, status: "open" as const, notes: [], reportedBy: "rider", createdAt: nowIso() }
    s.incidents.unshift(incident)
    for (const key of adminKeysFor(trip)) notify(key, "incident_opened", "Incident opened", incident.description.slice(0, 120), `incident:${incident.id}`, tripId)
    const item = { id: `LOST-${Date.now().toString(36).slice(-6)}`, tripId, riderId: trip.riderId, incidentId: incident.id, description: text.slice(0, 500), status: "open" as const, chatOpenUntil: new Date(Date.now() + LOST_ITEM_CHAT_HOURS * 3_600_000).toISOString(), createdAt: nowIso() }
    s.lostItems.unshift(item)
    commit(["extras", "incidents", "chat", "notifications"])
    return clone(item)
  },
  async updateLostItem(itemId, status) {
    await delay()
    const item = store().lostItems.find((row) => row.id === itemId)
    if (!item) throw new Error("Not found")
    item.status = status
    commit(["extras"])
    return clone(item)
  },

  async getSettings() {
    return clone({ ...defaultSettings, ...store().settings })
  },
  async setSetting(key, value) {
    await delay()
    const s = store()
    if (key === "gpsRoadFactor" && (typeof value !== "number" || !(value >= 1 && value <= 2))) throw new Error("The road factor must be between 1.0 and 2.0")
    if (key === "eventsKeepDays" && (typeof value !== "number" || !Number.isInteger(value) || value < 30 || value > 730)) throw new Error("Keep events between 30 and 730 days")
    if (key === "offerSeconds" && (typeof value !== "number" || !Number.isInteger(value) || value < 20 || value > 600)) throw new Error("Offer time is 20 to 600 seconds")
    if (key === "autoOfferMaxTries" && (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 20)) throw new Error("Tries are 1 to 20")
    if (key === "autoOfferEnabled" && typeof value !== "boolean") throw new Error("Automatic offers are on or off")
    if (key === "offlineWhenUnseen" && typeof value !== "boolean") throw new Error("This switch is on or off")
    if (key === "vatRate" && (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 50)) throw new Error("The VAT rate is a whole number from 0 to 50%")
    if (key === "vatIncluded" && typeof value !== "boolean") throw new Error("VAT included is on or off")
    s.settings = { ...defaultSettings, ...s.settings, [key]: value }
    commit(["extras"])
    return clone(s.settings)
  },
  async getBonusTargets() {
    return clone(store().bonusTargets)
  },
  async saveBonusTarget(input) {
    await delay()
    const s = store()
    const name = input.name.trim()
    if (!name) throw new Error("Give the target a name")
    if (!Number.isInteger(input.target) || input.target < 1) throw new Error("The target is a whole number of trips, 1 or more")
    const existing = input.id ? s.bonusTargets.find((item) => item.id === input.id) : undefined
    const row = { id: existing?.id ?? `bonus-${Date.now().toString(36)}`, name, metric: "completed_trips" as const, period: input.period, target: input.target, firmId: input.firmId || undefined, active: input.active, createdAt: existing?.createdAt ?? nowIso() }
    s.bonusTargets = existing ? s.bonusTargets.map((item) => (item.id === row.id ? row : item)) : [...s.bonusTargets, row]
    commit(["extras"])
    return clone(row)
  },
  async getBonusProgress(driverId) {
    const s = store()
    const driver = findDriver(driverId)
    return bonusProgress(driver, s.bonusTargets, s.trips, { ...defaultSettings, ...s.settings })
  },

  async getRewardPoints(riderId) {
    const s = store()
    return rewardPoints(riderId, s.trips, { ...defaultSettings, ...s.settings })
  },

  async getTipDetails(tripId) {
    await delay(60)
    const s = store()
    const trip = s.trips.find((item) => item.id === tripId)
    if (!trip) return undefined
    const driver = s.drivers.find((item) => item.id === trip.driverId)
    const firm = s.firms.find((item) => item.id === driver?.firmId)
    if (!tipOpen(trip, driver, firm)) return undefined
    return { driverFirstName: driver!.name.split(/\s+/)[0], momoNumber: driver!.tipMomoNumber!, until: new Date(Date.parse(trip.completedAt!) + 24 * 3_600_000).toISOString(), alreadyTipped: s.tips.some((tip) => tip.tripId === trip.id) }
  },
  async recordTip(tripId, amount) {
    await delay()
    const s = store()
    if (!(await this.getTipDetails(tripId))) throw new Error("Tips are not available for this trip")
    checkTipAmount(amount)
    if (s.tips.some((tip) => tip.tripId === tripId)) throw new Error("You already tipped on this trip")
    const trip = findTrip(tripId)
    // The rider says they sent it by MoMo; Flyt does not see or move the money.
    const tip = { id: `tip-${Date.now()}`, tripId, riderId: trip.riderId, driverId: trip.driverId!, amount, riderSentAt: nowIso() }
    s.tips.push(tip)
    commit(["extras"])
    return clone(tip)
  },
  async getTips() {
    return clone(store().tips)
  },
  async markTipReceived(tipId) {
    await delay()
    const tip = store().tips.find((item) => item.id === tipId)
    if (!tip) throw new Error("Tip not found")
    tip.driverReceivedAt ??= nowIso()
    commit(["extras"])
    return clone(tip)
  },
  async setFirmTips(firmId, enabled) {
    await delay()
    const firm = findFirm(firmId)
    firm.tipsEnabled = enabled
    commit(["firms"])
    return clone(firm)
  },
  async setTipSettings(driverId, { optIn, momoNumber }) {
    await delay()
    const driver = findDriver(driverId)
    const phone = momoNumber?.trim() ? normalizePhone(momoNumber) : undefined
    if (momoNumber?.trim() && !phone) throw new Error("Enter a valid Rwandan mobile number")
    if (optIn && !(phone ?? driver.tipMomoNumber)) throw new Error("Add the MoMo number tips should go to")
    driver.tipsOptIn = optIn
    if (phone) driver.tipMomoNumber = phone
    commit(["drivers"])
    return clone(driver)
  },

  // ── Phase 9: team, sign-in (none in the mock), Ops management, audit log, health ──
  async inviteAdmin(input, byAdminId) {
    await delay()
    const s = store()
    requirePlatform(byAdminId)
    const name = input.name.trim()
    const email = input.email.trim().toLowerCase()
    if (!name) throw new Error("Enter the person's name")
    if (!EMAIL.test(email)) throw new Error("Enter a valid email address")
    checkAdminScope(input.role, input.firmId, input.companyId)
    if (s.admins.some((admin) => admin.email?.toLowerCase() === email && admin.role === input.role)) throw new Error("This person already has this role")
    const phone = input.phone?.trim() ? normalizePhone(input.phone) : undefined
    if (input.phone?.trim() && !phone) throw new Error("Enter a valid Rwandan mobile number")
    if (phone) checkPhoneFree(phone, email)
    const admin: AdminUser = { id: `admin-${Date.now()}`, name, email, ...(phone ? { phone, phoneVerified: false } : {}), role: input.role, firmId: input.role === "firm_admin" ? input.firmId : undefined, companyId: input.role === "company_admin" ? input.companyId : undefined, active: true }
    s.admins.push(admin)
    commit(["admins", "audit"])
    return clone(admin)
  },

  async updateAdmin(adminId, update, byAdminId) {
    await delay()
    const s = store()
    requirePlatform(byAdminId)
    const admin = s.admins.find((item) => item.id === adminId)
    if (!admin) throw new Error("Team member not found")
    if (!update.name.trim()) throw new Error("Enter the person's name")
    checkAdminScope(update.role, update.firmId, update.companyId)
    if (admin.role === "platform_admin" && update.role !== "platform_admin") {
      if (adminId === byAdminId) throw new Error("You cannot change your own role")
      if (s.admins.filter((item) => item.role === "platform_admin" && item.active !== false).length <= 1) throw new Error("Keep at least one active platform admin")
    }
    if (admin.email && s.admins.some((item) => item.id !== adminId && item.email?.toLowerCase() === admin.email?.toLowerCase() && item.role === update.role)) throw new Error("This person already has this role")
    if (update.phone !== undefined) {
      const phone = update.phone.trim() ? normalizePhone(update.phone) : undefined
      if (update.phone.trim() && !phone) throw new Error("Enter a valid Rwandan mobile number")
      if (phone && phone !== (admin.phone && normalizePhone(admin.phone))) {
        checkPhoneFree(phone, admin.email?.toLowerCase(), { kind: "admin", id: adminId })
        Object.assign(admin, { phone, phoneVerified: false, phoneVerifiedAt: undefined })
      }
      if (!phone && admin.phone) Object.assign(admin, { phone: undefined, phoneVerified: false, phoneVerifiedAt: undefined })
    }
    Object.assign(admin, { name: update.name.trim(), role: update.role, firmId: update.role === "firm_admin" ? update.firmId : undefined, companyId: update.role === "company_admin" ? update.companyId : undefined })
    commit(["admins", "audit"])
    return clone(admin)
  },

  async setAdminActive(adminId, active, byAdminId) {
    await delay()
    const s = store()
    requirePlatform(byAdminId)
    const admin = s.admins.find((item) => item.id === adminId)
    if (!admin) throw new Error("Team member not found")
    if (!active) {
      if (adminId === byAdminId) throw new Error("You cannot turn off your own access")
      if (admin.role === "platform_admin" && admin.active !== false && s.admins.filter((item) => item.role === "platform_admin" && item.active !== false).length <= 1) throw new Error("Keep at least one active platform admin")
    }
    admin.active = active
    admin.deactivatedAt = active ? undefined : nowIso()
    commit(["admins", "audit"])
    return clone(admin)
  },

  async requestAdminCode(email) {
    await delay(200)
    if (!EMAIL.test(email.trim())) throw new Error("Enter a valid email address")
    // Local data: no email is sent.
    return { sent: true }
  },
  async verifyAdminCode({ email, code, portal }) {
    await delay(300)
    if (!/^\d{6}$/.test(code)) throw new Error("Enter the 6-digit code from the email")
    const address = email.trim().toLowerCase()
    const found = store().admins.filter((admin) => admin.email?.toLowerCase() === address && portalRoles(portal).includes(admin.role) && admin.active !== false)
    if (!found.length) throw new Error("This email has no access here")
    setSessionAdmin(found[0].id)
    return { admins: clone(found), needsMfa: false, hasAuthenticator: false }
  },
  async getAdminSession(portal) {
    return { admins: await this.getSignedInAdmins(portal), needsMfa: false, hasAuthenticator: false }
  },
  async enrolAuthenticator() {
    throw new Error("The authenticator app works only with Supabase.")
  },
  async verifyAuthenticator() {
    throw new Error("The authenticator app works only with Supabase.")
  },

  async updateFirm(firmId, update) {
    await delay()
    const s = store()
    const firm = findFirm(firmId)
    if (update.name !== undefined && !update.name.trim()) throw new Error("Enter the firm name")
    if (update.ruraLicenceNo !== undefined) {
      if (!update.ruraLicenceNo.trim()) throw new Error("Enter the RURA licence number")
      if (s.firms.some((item) => item.id !== firmId && item.ruraLicenceNo.toLowerCase() === update.ruraLicenceNo!.trim().toLowerCase())) throw new Error("A firm with this licence number already exists")
    }
    if (update.tin !== undefined && !/^\d{9}$/.test(update.tin.trim())) throw new Error("TIN must be 9 digits")
    if ((update.momoMerchantCode !== undefined && !update.momoMerchantCode.trim()) || (update.airtelMerchantCode !== undefined && !update.airtelMerchantCode.trim())) throw new Error("Enter both merchant codes")
    if (update.feePercent !== undefined && ![10, 12, 15].includes(update.feePercent)) throw new Error("Fee must be 10, 12 or 15%")
    for (const rate of [update.hourlyRate, update.dailyRate]) if (rate != null && (!isWholeRwf(rate) || rate <= 0)) throw new Error("Rates must be whole Rwf amounts above 0")
    if (update.licenceExpiry !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(update.licenceExpiry)) throw new Error("Enter the licence expiry date")
    const trimmed = Object.fromEntries(Object.entries(update).map(([key, value]) => [key, typeof value === "string" ? value.trim() : value]))
    Object.assign(firm, trimmed)
    for (const key of ["hourlyRate", "dailyRate"] as const) if (key in update && update[key] == null) delete firm[key]
    commit(["firms", "audit"])
    return clone(firm)
  },

  async updateDriver(driverId, update) {
    await delay()
    const s = store()
    const driver = findDriver(driverId)
    if (update.name !== undefined && !update.name.trim()) throw new Error("Enter the driver's name")
    let phone: string | undefined
    if (update.phone !== undefined) {
      phone = normalizePhone(update.phone) ?? undefined
      if (!phone) throw new Error("Enter a valid Rwandan mobile number")
      if (s.drivers.some((item) => item.id !== driverId && normalizePhone(item.phone) === phone)) throw new Error("A driver with this phone number already exists")
      checkPhoneFree(phone, rowLogin("driver", driver), { kind: "driver", id: driverId })
    }
    const email = update.email !== undefined ? update.email.trim().toLowerCase() || undefined : driver.email
    if (update.email !== undefined) {
      if (accounts().some((account) => account.driverId === driverId) && email !== driver.email?.toLowerCase()) throw new Error("The driver changes their own sign-in email")
      if (email && !EMAIL_RE.test(email)) throw new Error("Enter a valid email address")
      if (email && s.drivers.some((item) => item.id !== driverId && item.email?.toLowerCase() === email)) throw new Error("A driver with this email already exists")
    }
    if (update.zone !== undefined && !s.places.some((place) => place.id === update.zone)) throw new Error("Pick a place")
    if (update.carId) {
      const car = s.cars.find((item) => item.id === update.carId)
      if (!car || car.firmId !== driver.firmId) throw new Error("Pick a car from the same firm")
      if (s.drivers.some((item) => item.carId === car.id && item.id !== driverId)) throw new Error("This car already has a driver")
    }
    if ("carId" in update && driver.status === "on_trip" && (update.carId ?? undefined) !== driver.carId) throw new Error("Change the car after the current trip")
    if (update.name !== undefined) driver.name = update.name.trim()
    if (phone && phone !== normalizePhone(driver.phone)) Object.assign(driver, { phone, phoneVerified: false, phoneVerifiedAt: undefined })
    driver.email = email
    if (update.zone !== undefined) driver.zone = update.zone
    if ("carId" in update) driver.carId = update.carId ?? undefined
    commit(["drivers", "cars", "audit"])
    return clone(driver)
  },

  async updateCar(carId, update) {
    await delay()
    const s = store()
    const car = s.cars.find((item) => item.id === carId)
    if (!car) throw new Error("Car not found")
    if (update.plate !== undefined) {
      const plate = normalizePlate(update.plate)
      if (!plate) throw new Error("Plate must look like RAB 123 C")
      if (s.cars.some((item) => item.id !== carId && item.plate === plate)) throw new Error("A car with this plate already exists")
      update = { ...update, plate }
    }
    if ((update.make !== undefined && !update.make.trim()) || (update.model !== undefined && !update.model.trim()) || (update.colour !== undefined && !update.colour.trim())) throw new Error("Enter the make, model and colour")
    const thisYear = new Date().getFullYear()
    if (update.year !== undefined && (!Number.isInteger(update.year) || update.year < 2000 || update.year > thisYear + 1)) throw new Error(`Year must be between 2000 and ${thisYear + 1}`)
    if (update.seats !== undefined && (!Number.isInteger(update.seats) || update.seats < 1 || update.seats > 8)) throw new Error("Seats must be 1 to 8")
    if (update.zone !== undefined && !s.places.some((place) => place.id === update.zone)) throw new Error("Pick a place")
    if (update.availability !== undefined && update.availability !== car.availability) {
      if (car.availability === "in_use") throw new Error("This car is on a trip. Change it after the trip")
      if (update.availability === "in_use") throw new Error("A car is set in use by a trip, not by hand")
    }
    Object.assign(car, Object.fromEntries(Object.entries(update).map(([key, value]) => [key, typeof value === "string" && key !== "power" && key !== "zone" && key !== "availability" ? value.trim() : value])))
    commit(["cars", "audit"])
    return clone(car)
  },

  async updateCompany(companyId, update) {
    await delay()
    const s = store()
    const company = s.companies.find((item) => item.id === companyId)
    if (!company) throw new Error("Company not found")
    if (update.name !== undefined) {
      if (!update.name.trim()) throw new Error("Enter the company name")
      if (s.companies.some((item) => item.id !== companyId && item.name.toLowerCase() === update.name!.trim().toLowerCase())) throw new Error("A company with this name already exists")
    }
    if (update.contactName !== undefined && !update.contactName.trim()) throw new Error("Enter the contact person")
    if (update.staffCount !== undefined && (!Number.isInteger(update.staffCount) || update.staffCount < 1)) throw new Error("Staff count must be a whole number")
    let phone: string | undefined
    if (update.phone !== undefined) {
      phone = normalizePhone(update.phone) ?? undefined
      if (!phone) throw new Error("Enter a valid Rwandan mobile number")
    }
    let joinCode: string | undefined
    if (update.joinCode !== undefined) {
      joinCode = update.joinCode.trim().toUpperCase()
      if (!/^[A-Z0-9-]{4,20}$/.test(joinCode)) throw new Error("Join code: 4 to 20 letters, digits or dashes")
      if (s.companies.some((item) => item.id !== companyId && item.joinCode.toLowerCase() === joinCode!.toLowerCase())) throw new Error("This join code is already used")
    }
    if (update.name !== undefined) company.name = update.name.trim()
    if (update.contactName !== undefined) company.contactName = update.contactName.trim()
    if (phone) company.phone = phone
    if (update.staffCount !== undefined) company.staffCount = update.staffCount
    if (update.status !== undefined) company.status = update.status
    if (joinCode) company.joinCode = joinCode
    commit(["companies", "audit"])
    return clone(company)
  },

  async saveCommuteRoute(input) {
    await delay()
    const s = store()
    platformOnly()
    const isPublic = !!input.isPublic
    if (!isPublic && !s.companies.some((item) => item.id === input.companyId)) throw new Error("Pick the company")
    if (!input.name.trim()) throw new Error("Enter the route name")
    if (input.stops.length < 2) throw new Error("A route needs at least two stops")
    for (const stop of input.stops) if (!s.places.some((place) => place.id === stop)) throw new Error(`Unknown stop: ${stop}`)
    if (!input.departureTimes.length) throw new Error("Add at least one departure time")
    for (const time of input.departureTimes) if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error("Times must look like 07:30")
    if (!Number.isInteger(input.seatsPerCar) || input.seatsPerCar < 1 || input.seatsPerCar > 8) throw new Error("Seats per car must be 1 to 8")
    const riderIds = isPublic ? [] : input.riderIds
    if (riderIds.some((id) => !s.riders.some((rider) => rider.id === id && rider.companyId === input.companyId))) throw new Error("Customers on a route must be staff of that company")
    const route: CommuteRoute = { ...input, riderIds, isPublic, companyId: isPublic ? undefined : input.companyId, name: input.name.trim(), id: input.id || `route-${Date.now()}` }
    const index = s.commuteRoutes.findIndex((item) => item.id === route.id)
    if (input.id && index < 0) throw new Error("Route not found")
    if (index >= 0) s.commuteRoutes[index] = route
    else s.commuteRoutes.push(route)
    commit(["routes", "audit"])
    return clone(route)
  },

  async getPlaces() {
    const s = store()
    return clone({ places: s.places, distances: s.distances })
  },

  async savePlace(input) {
    await delay()
    const s = store()
    const name = input.name.trim()
    if (!name) throw new Error("Enter the place name")
    if (!Number.isFinite(input.lat) || !Number.isFinite(input.lng) || input.lat < -2.2 || input.lat > -1.7 || input.lng < 29.9 || input.lng > 30.4) throw new Error("The map position must be in Kigali")
    if (s.places.some((place) => place.name.toLowerCase() === name.toLowerCase() && place.id !== input.id)) throw new Error("A place with this name already exists")
    let place = s.places.find((item) => item.id === input.id)
    if (input.id && !place) throw new Error("Place not found")
    if (place) Object.assign(place, { name, lat: input.lat, lng: input.lng })
    else {
      let id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
      if (!id || s.places.some((item) => item.id === id)) id = `place-${Date.now()}`
      place = { id, name, lat: input.lat, lng: input.lng }
      s.places.push(place)
    }
    setPlaceData({ places: s.places, distances: s.distances })
    commit(["places", "audit"])
    return clone(place)
  },

  async setDistance(from, to, km) {
    await delay()
    const s = store()
    if (from === to) throw new Error("Pick two different places")
    if (!s.places.some((place) => place.id === from) || !s.places.some((place) => place.id === to)) throw new Error("Unknown place")
    if (!Number.isFinite(km) || km <= 0 || km > 100 || Math.abs(Math.round(km * 10) - km * 10) > 1e-9) throw new Error("Distance must be above 0 and at most 100 km, with one decimal")
    const row = s.distances.find((item) => (item.from === from && item.to === to) || (item.from === to && item.to === from))
    if (row) row.km = km
    else s.distances.push({ from: from < to ? from : to, to: from < to ? to : from, km })
    setPlaceData({ places: s.places, distances: s.distances })
    commit(["places", "audit"])
  },

  async getPushSettings() {
    const s = store()
    return { functionUrl: s.pushSettings?.functionUrl, secretSet: !!s.pushSettings?.secretSet, subscriptions: s.pushSubscriptions.length }
  },

  async setPushSettings(functionUrl, secret) {
    await delay()
    const s = store()
    const url = functionUrl.trim()
    if (!url) s.pushSettings = undefined
    else {
      if (!/^https?:\/\/\S+\/functions\/v1\/push$/.test(url)) throw new Error("The address must end in /functions/v1/push")
      if (secret !== undefined && secret.length < 16) throw new Error("The secret must be at least 16 characters")
      if (!s.pushSettings && secret === undefined) throw new Error("Enter the secret too")
      s.pushSettings = { functionUrl: url, secretSet: true }
    }
    recordAudit("changed", "push_settings", "push", { function_url: url, secret_changed: secret !== undefined })
    commit(["extras", "audit"])
    return this.getPushSettings()
  },

  async getAuditLog() {
    await delay()
    return clone(store().audit)
  },
  async logCompanyView(companyId, byAdminId) {
    const s = store()
    const admin = actingAdmin(byAdminId)
    if (admin?.role !== "platform_admin" || admin.active === false) throw new Error("Only platform admins can do this")
    const company = s.companies.find((item) => item.id === companyId)
    if (!company) throw new Error("Company not found")
    recordAudit("viewed", "companies", companyId, { name: company.name, readOnly: true }, admin.name, admin.role)
    commit(["audit"])
  },

  async getSystemHealth() {
    await delay()
    const s = store()
    return {
      database: true,
      checkedAt: nowIso(),
      migration: `local data, version ${s.version}`,
      cronJobs: [{ name: "flyt-reminders", schedule: "* * * * *", active: true, lastRun: nowIso(), lastStatus: "succeeded", lastMessage: "Runs in this browser while Flyt is open" }],
      push: { configured: !!s.pushSettings, subscriptions: s.pushSubscriptions.length },
      errors: [],
    }
  },

  // ── Step 9: platform-admin controls (the same rules as 20261208000300_admin_controls.sql) ──
  async setChangeReason(reason) {
    changeReason = reason.trim() ? { text: reason.trim().slice(0, 300), at: Date.now() } : undefined
  },

  async archiveRecord(kind, id, reason) {
    await delay()
    platformOnly()
    const s = store()
    const why = needReason(reason)
    const busy = (trip: Trip) => ["assigned", "driver_arriving", "driver_arrived", "in_progress"].includes(trip.status)
    const record = archiveTarget(kind, id)
    if (record.archivedAt) throw new Error("Not found, or already archived")
    if (kind === "trip") {
      const trip = record as Trip
      if (trip.status === "completed" || trip.voidedAt || trip.receiptNo || onAnyInvoice(trip.id)) throw new Error("A completed trip, or a trip on a receipt or invoice, is never archived")
      if (!["cancelled_by_rider", "cancelled_by_driver", "no_driver_found"].includes(trip.status)) throw new Error("Only a cancelled trip can be archived")
    } else if (kind === "driver") {
      if (s.trips.some((trip) => trip.driverId === id && busy(trip))) throw new Error("This driver has a trip going on. Archive them after it ends")
      ;(record as Driver).status = "offline"
    } else if (kind === "car") {
      if (s.trips.some((trip) => trip.carId === id && busy(trip))) throw new Error("This car is on a trip. Archive it after the trip ends")
      for (const driver of s.drivers) if (driver.carId === id) driver.carId = undefined
      ;(record as Car).availability = "out_of_service"
    } else if (kind === "firm") {
      if (s.drivers.some((driver) => driver.firmId === id && !driver.archivedAt) || s.cars.some((car) => car.firmId === id && !car.archivedAt)) throw new Error("Archive or move this firm's drivers and cars first")
      if ((record as Firm).type === "flyt_direct") throw new Error("Flyt Ltd cannot be archived")
      ;(record as Firm).status = "suspended"
    } else if (kind === "customer") {
      if (s.trips.some((trip) => trip.riderId === id && (busy(trip) || trip.status === "requested" || trip.status === "scheduled"))) throw new Error("This customer has a trip booked or going on")
    } else if (kind === "incident") {
      if ((record as { status: string }).status !== "closed") throw new Error("Close the incident first")
    } else if (kind === "admin") {
      if (actingAdmin()?.id === id) throw new Error("You cannot archive yourself")
      const admin = record as AdminUser
      admin.active = false
      admin.deactivatedAt ??= nowIso()
    }
    record.archivedAt = nowIso()
    record.archiveReason = why
    commit([...archiveTopicsLocal[kind], "audit"])
  },

  async restoreRecord(kind, id, reason) {
    await delay()
    platformOnly()
    needReason(reason)
    const record = archiveTarget(kind, id)
    if (!record.archivedAt) throw new Error("Not found, or not archived")
    record.archivedAt = undefined
    record.archiveReason = undefined
    commit([...archiveTopicsLocal[kind], "audit"])
  },

  async opsUpdateCustomer(riderId, update, reason) {
    await delay()
    platformOnly()
    if (reason?.trim()) needReason(reason)
    const rider = findRider(riderId)
    if (!update.name.trim()) throw new Error("Enter a name")
    const phone = normalizePhone(update.phone)
    if (!phone) throw new Error("Enter a valid Rwandan mobile number")
    if (phone !== normalizePhone(rider.phone)) {
      checkPhoneFree(phone, rowLogin("rider", rider), { kind: "rider", id: riderId })
      Object.assign(rider, { phone, phoneVerified: false, phoneVerifiedAt: undefined })
    }
    rider.name = update.name.trim().slice(0, 120)
    rider.language = update.language
    commit(["riders", "audit"])
    return clone(rider)
  },

  async setCustomerSuspended(riderId, suspended, reason) {
    await delay()
    platformOnly()
    const why = needReason(reason)
    const rider = findRider(riderId)
    rider.suspendedAt = suspended ? (rider.suspendedAt ?? nowIso()) : undefined
    rider.suspendReason = suspended ? why : undefined
    commit(["riders", "audit"])
    return clone(rider)
  },

  async unlinkCustomerCompany(riderId, reason) {
    await delay()
    platformOnly()
    needReason(reason)
    const rider = findRider(riderId)
    if (!rider.companyId) throw new Error("This customer is not linked to a company")
    rider.companyId = undefined
    commit(["riders", "companies", "audit"])
    return clone(rider)
  },

  async opsEditTrip(tripId, edit, reason) {
    await delay()
    platformOnly()
    needReason(reason)
    const s = store()
    const trip = findTrip(tripId)
    const what: string[] = []
    const place = (id: string) => {
      const found = s.places.find((item) => item.id === id && !item.archivedAt)
      if (!found) throw new Error("Choose a place from the list")
      return found
    }
    if (edit.scheduledFor !== undefined) {
      if (trip.status !== "scheduled") throw new Error("Only a scheduled ride's time can change")
      if (Date.parse(edit.scheduledFor) < Date.now()) throw new Error("Pick a time in the future")
      trip.scheduledFor = new Date(edit.scheduledFor).toISOString()
      what.push("time")
    }
    if (edit.pickup !== undefined) {
      if (!["requested", "scheduled", "assigned", "driver_arriving"].includes(trip.status)) throw new Error("The pickup can change only until the driver arrives")
      const pl = place(edit.pickup)
      if (pl.id === trip.dropoff && !trip.dropoffAt) throw new Error("Choose different pickup and drop-off places")
      trip.pickup = pl.id
      trip.pickupAt = pl.lat != null && pl.lng != null ? { lat: pl.lat, lng: pl.lng } : undefined
      what.push("pickup")
    }
    if (edit.dropoff !== undefined) {
      if (!["requested", "scheduled", "assigned", "driver_arriving", "driver_arrived", "in_progress"].includes(trip.status)) throw new Error("The drop-off can change only until the trip ends")
      const pl = place(edit.dropoff)
      trip.dropoff = pl.id
      trip.dropoffAt = pl.lat != null && pl.lng != null ? { lat: pl.lat, lng: pl.lng } : undefined
      what.push("drop-off")
    }
    if (edit.opsNote !== undefined) trip.opsNote = edit.opsNote.trim().slice(0, 500) || undefined
    trip.updatedAt = nowIso()
    const live = ["requested", "scheduled", "assigned", "driver_arriving", "driver_arrived", "in_progress"].includes(trip.status)
    if (live && what.length) {
      const stamp = Date.now()
      notify(riderKey(trip), "trip_changed", "Trip changed", `Flyt changed your trip ${trip.id} (${what.join(", ")}).`, `trip:${trip.id}:changed:${stamp}`, trip.id)
      notify(driverKey(trip.driverId), "trip_changed", "Trip changed", `Flyt changed trip ${trip.id} (${what.join(", ")}).`, `trip:${trip.id}:changed:${stamp}`, trip.id)
    }
    commit(["notifications", "trips", "audit"])
    return clone(trip)
  },

  async opsEndTrip(tripId, reason) {
    await delay()
    platformOnly()
    const why = needReason(reason)
    const trip = findTrip(tripId)
    if (trip.status !== "in_progress") throw new Error("Only a trip in progress can be ended")
    move(trip, "completed")
    trip.completedAt = nowIso()
    trip.receiptNo = `EBM-${trip.completedAt.slice(0, 4)}-${String(Math.floor(10000 + Math.random() * 89999))}`
    trip.opsNote = [trip.opsNote, `Ended by Ops: ${why}`].filter(Boolean).join(" · ").slice(0, 500)
    release(trip)
    commit(["notifications", "trips", "drivers", "cars", "audit"])
    return clone(trip)
  },

  async opsSetPayment(tripId, status, reason) {
    await delay()
    platformOnly()
    needReason(reason)
    const trip = findTrip(tripId)
    if (trip.status !== "completed") throw new Error("Only a completed trip's payment can be marked")
    if (trip.paymentMethod === "company_account") throw new Error("Company trips are paid on the company invoice")
    if (trip.paymentStatus === status) throw new Error("The payment is already marked this way")
    trip.paymentStatus = status
    trip.updatedAt = nowIso()
    commit(["trips", "audit"])
    return clone(trip)
  },

  async opsBookAgain(tripId, reason) {
    await delay()
    platformOnly()
    needReason(reason)
    const s = store()
    const old = findTrip(tripId)
    if (!["cancelled_by_rider", "cancelled_by_driver", "no_driver_found"].includes(old.status)) throw new Error("Only a cancelled trip can be booked again")
    const now = nowIso()
    const trip: Trip = {
      id: `FLT-${Date.now().toString().slice(-6)}`,
      type: old.type,
      riderId: old.riderId,
      companyId: old.companyId,
      firmId: old.firmId,
      pickup: old.pickup,
      dropoff: old.dropoff,
      pickupAt: old.pickupAt,
      dropoffAt: old.dropoffAt,
      distanceKm: old.distanceKm,
      hireQuantity: old.hireQuantity,
      fare: old.fare,
      platformFee: old.platformFee,
      planName: old.planName,
      status: "requested",
      paymentMethod: old.paymentMethod,
      paymentStatus: old.paymentMethod === "company_account" ? "billed_to_company" : "pending",
      commuteRouteId: old.commuteRouteId,
      opsNote: `Booked again by Ops from ${old.id}`,
      createdAt: now,
      updatedAt: now,
    }
    s.trips.unshift(trip)
    s.pins[trip.id] = { pin: String(Math.floor(Math.random() * 10_000)).padStart(4, "0"), wrongTries: 0 }
    autoOffer(trip)
    commit(["notifications", "trips", "offers", "drivers"])
    return clone(trip)
  },

  async voidTrip(tripId, reason) {
    await delay()
    platformOnly()
    const why = needReason(reason)
    const trip = findTrip(tripId)
    if (trip.voidedAt) throw new Error("This trip is already void")
    if (trip.status !== "completed") throw new Error("Only a completed trip can be voided. Cancel a trip that has not ended")
    const percent = trip.corrections?.[0]?.feePercent ?? feePercentOf(trip)
    trip.corrections = [...(trip.corrections ?? []), { at: nowIso(), byAdminId: actingAdmin()?.id ?? "", fromFare: trip.fare, toFare: 0, reason: `Void: ${why}`.slice(0, 200), feePercent: percent, void: true }]
    Object.assign(trip, keepSplit(trip, 0))
    trip.fare = 0
    trip.platformFee = 0
    trip.voidedAt = nowIso()
    trip.voidReason = why
    trip.ebmCreditNoteNeeded = !!trip.receiptNo
    trip.updatedAt = nowIso()
    commit(["trips", "invoices", "audit"])
    return clone(trip)
  },

  async markCreditNoteIssued(tripId) {
    await delay()
    platformOnly()
    const trip = findTrip(tripId)
    if (!trip.ebmCreditNoteNeeded) throw new Error("No EBM credit note is waiting for this trip")
    trip.ebmCreditNoteNeeded = false
    trip.ebmCreditNoteAt = nowIso()
    commit(["trips", "audit"])
    return clone(trip)
  },

  async getInvoiceCredits() {
    return clone(store().invoiceCredits ?? [])
  },

  async addInvoiceCredit(kind, targetId, fare, fee, reason) {
    await delay()
    platformOnly()
    const why = needReason(reason)
    const s = store()
    if (!Number.isInteger(fare) || fare === 0) throw new Error("Enter an amount in whole Rwf")
    if (!Number.isInteger(fee)) throw new Error("Enter an amount in whole Rwf")
    if (kind === "fee" && !s.firms.some((firm) => firm.id === targetId)) throw new Error("Firm not found")
    if (kind === "company" && !s.companies.some((company) => company.id === targetId)) throw new Error("Company not found")
    let period = kigaliMonth(new Date())
    const sent = kind === "fee" ? s.feeInvoices.some((invoice) => invoice.firmId === targetId && invoice.period === period && invoice.status !== "draft") : s.companyInvoices.some((invoice) => invoice.companyId === targetId && invoice.period === period && invoice.status !== "draft")
    if (sent) period = nextMonth(period)
    const credit: InvoiceCredit = { id: `credit-${Date.now()}`, kind, targetId, period, fare, fee: kind === "fee" ? fee : 0, reason: why.slice(0, 200), createdAt: nowIso(), createdBy: actingAdmin()?.id }
    ;(s.invoiceCredits ??= []).push(credit)
    commit(["invoices", "audit"])
    return clone(credit)
  },

  async getPricingChanges() {
    applyPricingChanges()
    return clone([...(store().pricingChanges ?? [])].sort((a, b) => b.startsAt.localeCompare(a.startsAt)))
  },

  async schedulePlanChange(name, values, startsAt, reason) {
    await delay()
    platformOnly()
    const why = needReason(reason)
    const s = store()
    if (!s.pricing.plans.some((plan) => plan.name === name)) throw new Error("Unknown plan")
    if (![values.firstKm, values.perKm].every((value) => Number.isInteger(value) && value > 0)) throw new Error("Prices must be whole Rwf amounts above 0")
    if (!Number.isInteger(values.sharedSeatPercent) || values.sharedSeatPercent < 1 || values.sharedSeatPercent > 100) throw new Error("The shared seat share must be 1 to 100%")
    const starts = Date.parse(startsAt)
    if (!Number.isFinite(starts) || starts < Date.now() - 60_000) throw new Error("Pick a start time from now on")
    const change: PricingChange = { id: `price-${Date.now()}`, planName: name, ...values, startsAt: new Date(Math.max(starts, Date.now())).toISOString(), reason: why, createdAt: nowIso(), createdBy: actingAdmin()?.id }
    ;(s.pricingChanges ??= []).push(change)
    applyPricingChanges()
    commit(["pricing", "audit"])
    return clone(s.pricingChanges.find((item) => item.id === change.id)!)
  },

  async cancelPlanChange(id, reason) {
    await delay()
    platformOnly()
    needReason(reason)
    const change = store().pricingChanges?.find((item) => item.id === id && !item.appliedAt && !item.cancelledAt)
    if (!change) throw new Error("This change has already started or was cancelled")
    change.cancelledAt = nowIso()
    commit(["pricing", "audit"])
  },

  async setRoutePaused(routeId, paused, reason) {
    await delay()
    platformOnly()
    needReason(reason)
    const route = store().commuteRoutes.find((item) => item.id === routeId)
    if (!route) throw new Error("Route not found")
    route.paused = paused
    commit(["routes", "audit"])
  },

  async moveToFirm(kind, id, firmId, reason) {
    await delay()
    platformOnly()
    needReason(reason)
    const s = store()
    if (!s.firms.some((firm) => firm.id === firmId && !firm.archivedAt)) throw new Error("Firm not found")
    const busy = (match: (trip: Trip) => boolean) => s.trips.some((trip) => match(trip) && ["assigned", "driver_arriving", "driver_arrived", "in_progress"].includes(trip.status))
    if (kind === "driver") {
      const driver = s.drivers.find((item) => item.id === id)
      if (!driver || driver.firmId === firmId) throw new Error("Not found, or already in that firm")
      if (busy((trip) => trip.driverId === id)) throw new Error("This driver has a trip going on. Move them after it ends")
      driver.firmId = firmId
      if (driver.carId && s.cars.find((car) => car.id === driver.carId)?.firmId !== firmId) driver.carId = undefined
    } else {
      const car = s.cars.find((item) => item.id === id)
      if (!car || car.firmId === firmId) throw new Error("Not found, or already in that firm")
      if (busy((trip) => trip.carId === id)) throw new Error("This car is on a trip. Move it after the trip ends")
      for (const driver of s.drivers) if (driver.carId === id && driver.firmId !== firmId) driver.carId = undefined
      car.firmId = firmId
    }
    commit(["drivers", "cars", "audit"])
  },

  // ── Step 10: companies, staff groups, invites, seats, VAT (the same rules as Postgres) ──
  async applyCompany(input) {
    await delay()
    const s = store()
    const mail = input.contactEmail.trim().toLowerCase()
    const tin = input.tin.replace(/\s/g, "")
    if (!input.consent) throw new Error("Accept the Terms and Privacy notice")
    if (!input.name.trim() || input.name.trim().length > 120) throw new Error("Enter the company name")
    if (!/^\d{9}$/.test(tin)) throw new Error("The TIN has 9 digits")
    if (!input.contactName.trim() || input.contactName.trim().length > 120) throw new Error("Enter the contact person")
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) throw new Error("Enter a valid work email")
    const phone = normalizePhone(input.phone)
    if (!phone) throw new Error("Enter a valid Rwandan phone number")
    if (!Number.isInteger(input.staffCount) || input.staffCount < 1 || input.staffCount > 100_000) throw new Error("Staff count must be a whole number")
    if (s.companies.some((company) => company.name.toLowerCase() === input.name.trim().toLowerCase())) throw new Error("A company with this name has already applied or is on Flyt")
    if (s.companies.some((company) => company.contactEmail?.toLowerCase() === mail && company.status === "applied")) throw new Error("An application from this email is already waiting")
    const id = `co-${Date.now().toString(36)}`
    const at = nowIso()
    s.companies.push({ id, name: input.name.trim(), contactName: input.contactName.trim(), phone, staffCount: input.staffCount, status: "applied", joinCode: `APP-${id.slice(-6).toUpperCase()}`, tin, contactEmail: mail, consentAt: at, appliedAt: at })
    commit(["companies"])
    return id
  },
  async decideCompany(companyId, approve, reason) {
    await delay()
    platformOnly()
    const s = store()
    const company = s.companies.find((item) => item.id === companyId)
    if (!company) throw new Error("Company not found")
    if (company.status !== "applied") throw new Error("This company is not waiting for a decision")
    if (!approve) needReason(reason ?? "")
    else if (reason?.trim()) needReason(reason)
    const before = company.status
    company.status = approve ? "active" : "rejected"
    company.decidedAt = nowIso()
    company.decisionReason = reason?.trim().slice(0, 300) || undefined
    recordAudit("changed", "companies", company.id, { status: { from: before, to: company.status } })
    if (approve && company.contactEmail && !s.admins.some((admin) => admin.email?.toLowerCase() === company.contactEmail && admin.role === "company_admin")) {
      s.admins.push({ id: `admin-${Date.now().toString(36)}`, name: company.contactName, email: company.contactEmail, phone: company.phone, role: "company_admin", companyId: company.id, active: true })
    }
    commit(["companies", "admins", "audit"])
    return clone(company)
  },
  async setCompanySuspended(companyId, suspended, reason) {
    await delay()
    platformOnly()
    needReason(reason)
    const company = store().companies.find((item) => item.id === companyId)
    if (!company) throw new Error("Company not found")
    if (suspended && company.status !== "active") throw new Error("Only an active company can be suspended")
    if (!suspended && company.status !== "suspended") throw new Error("This company is not suspended")
    const before = company.status
    company.status = suspended ? "suspended" : "active"
    recordAudit("changed", "companies", company.id, { status: { from: before, to: company.status } })
    commit(["companies", "audit"])
    return clone(company)
  },
  async getBenefits() {
    return clone(store().benefits ?? [])
  },
  async saveBenefit(input) {
    await delay()
    const s = store()
    s.benefits ??= []
    const existing = input.id ? s.benefits.find((item) => item.id === input.id) : undefined
    if (input.id && !existing) throw new Error("Group not found")
    const companyId = existing?.companyId ?? input.companyId
    requireActiveCompany(companyId)
    const name = input.name.trim()
    if (!name || name.length > 60) throw new Error("Give the group a name")
    if (!["full", "percent", "amount"].includes(input.kind)) throw new Error("Pick what the company pays")
    if (input.kind === "percent" && !(Number.isInteger(input.value) && input.value >= 1 && input.value <= 100)) throw new Error("The share is 1 to 100%")
    if (input.kind === "amount" && !(Number.isInteger(input.value) && input.value >= 1)) throw new Error("Enter an amount in whole Rwf")
    if (input.hoursFrom != null && input.hoursTo != null && input.hoursFrom >= input.hoursTo) throw new Error("The hours must end after they start")
    const row: CompanyBenefit = {
      id: existing?.id ?? `benefit-${Date.now().toString(36)}`,
      companyId,
      name,
      kind: input.kind,
      value: input.kind === "full" ? 0 : input.value,
      monthlyLimitRwf: input.monthlyLimitRwf || undefined,
      monthlyLimitTrips: input.monthlyLimitTrips || undefined,
      rideTypes: input.rideTypes?.length ? input.rideTypes : undefined,
      hoursFrom: input.hoursFrom ?? undefined,
      hoursTo: input.hoursTo ?? undefined,
      days: input.days?.length ? input.days : undefined,
      active: input.active ?? existing?.active ?? true,
      createdAt: existing?.createdAt ?? nowIso(),
    }
    if (existing) Object.assign(existing, row)
    else s.benefits.push(row)
    recordAudit(existing ? "changed" : "added", "company_benefits", row.id, { name: row.name, kind: row.kind, value: row.value })
    commit(["companies", "audit"])
    return clone(row)
  },
  async setStaffBenefit(riderId, benefitId) {
    await delay()
    const s = store()
    const rider = s.riders.find((item) => item.id === riderId)
    if (!rider) throw new Error("Customer not found")
    if (benefitId && !(s.benefits ?? []).some((item) => item.id === benefitId && item.companyId === rider.companyId)) throw new Error("Pick one of your company's groups")
    rider.benefitId = benefitId || undefined
    commit(["riders", "audit"])
    return clone(rider)
  },
  async inviteStaff(companyId, emails, benefitId) {
    await delay()
    const s = store()
    requireActiveCompany(companyId)
    if (benefitId && !(s.benefits ?? []).some((item) => item.id === benefitId && item.companyId === companyId)) throw new Error("Pick one of your company's groups")
    if (!emails.length || emails.length > 200) throw new Error("Enter 1 to 200 email addresses")
    s.invites ??= []
    let added = 0
    for (const raw of emails) {
      const mail = raw.trim().toLowerCase()
      if (!mail) continue
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) throw new Error(`Not an email address: ${mail}`)
      if (s.riders.some((rider) => rider.email?.toLowerCase() === mail && rider.companyId === companyId)) continue
      if (s.invites.some((invite) => invite.companyId === companyId && invite.email === mail && isOpenInvite(invite))) continue
      s.invites.unshift({ id: `invite-${Date.now().toString(36)}-${added}`, companyId, email: mail, benefitId: benefitId || undefined, invitedBy: actingAdmin()?.id, createdAt: nowIso() })
      added++
    }
    commit(["companies", "audit"])
    return added
  },
  async getInvites() {
    return clone(store().invites ?? [])
  },
  async revokeInvite(inviteId) {
    await delay()
    const invite = (store().invites ?? []).find((item) => item.id === inviteId)
    if (!invite) throw new Error("Invite not found")
    if (!isOpenInvite(invite)) throw new Error("This invite is no longer open")
    invite.revokedAt = nowIso()
    commit(["companies", "audit"])
  },
  async acceptInvite(inviteId) {
    await delay()
    const s = store()
    const rider = signedInCustomer()
    const invite = (s.invites ?? []).find((item) => item.id === inviteId && item.email === rider.email?.toLowerCase())
    if (!invite) throw new Error("Invite not found")
    if (!isOpenInvite(invite)) throw new Error("This invite is no longer open")
    if (rider.companyId && rider.companyId !== invite.companyId) throw new Error("Leave your current company first")
    if (!s.companies.some((company) => company.id === invite.companyId && company.status === "active" && !company.archivedAt)) throw new Error("This company is not active on Flyt")
    invite.acceptedAt = nowIso()
    invite.riderId = rider.id
    rider.companyId = invite.companyId
    rider.benefitId = invite.benefitId
    commit(["companies", "riders", "routes"])
    return clone(rider)
  },
  async declineInvite(inviteId) {
    await delay()
    const rider = signedInCustomer()
    const invite = (store().invites ?? []).find((item) => item.id === inviteId && item.email === rider.email?.toLowerCase())
    if (!invite || !isOpenInvite(invite)) throw new Error("This invite is no longer open")
    invite.declinedAt = nowIso()
    commit(["companies"])
  },
  async leaveCompany() {
    await delay()
    const rider = signedInCustomer()
    if (!rider.companyId) throw new Error("You are not linked to a company")
    rider.companyId = undefined
    rider.benefitId = undefined
    for (const route of store().commuteRoutes) route.riderIds = route.riderIds.filter((id) => id !== rider.id)
    commit(["companies", "riders", "routes"])
    return clone(rider)
  },
  async getSeatsLeft(routeId, at) {
    const route = store().commuteRoutes.find((item) => item.id === routeId)
    if (!route) throw new Error("Route not found")
    return seatsLeft(route, at)
  },
  async setFirmVat(firmId, registered) {
    await delay()
    platformOnly()
    const firm = findFirm(firmId)
    const before = !!firm.vatRegistered
    firm.vatRegistered = registered
    recordAudit("changed", "firms", firm.id, { vatRegistered: { from: before, to: registered } })
    commit(["firms", "audit"])
    return clone(firm)
  },

  // ── Step 20: compliance (the same rules as 20261208000800_compliance.sql) ──
  async getComplianceItems() {
    platformOnly()
    return clone(complianceOf(store()).items)
  },
  async updateComplianceItem(id, input) {
    await delay()
    platformOnly()
    checkComplianceInput(input)
    const s = store()
    const { items, switches } = complianceOf(s)
    const item = items.find((row) => row.id === id)
    if (!item) throw new Error("Question not found")
    Object.assign(item, { status: input.status, askedOn: input.askedOn || undefined, reference: input.reference?.trim() || undefined, note: input.note?.trim() || undefined, updatedAt: nowIso() })
    // No longer Approved: every feature waiting on it goes off.
    if (item.status !== "approved") for (const row of switches) if (row.itemId === id && row.enabled) Object.assign(row, { enabled: false, changedAt: nowIso() })
    commit(["compliance", "audit"])
    return clone(item)
  },
  async uploadComplianceLetter(id, file) {
    await delay()
    platformOnly()
    if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new Error("Upload a PDF or a photo (JPG, PNG or WebP)")
    if (file.size > 5 * 1024 * 1024) throw new Error("The file is over 5 MB")
    const item = complianceOf(store()).items.find((row) => row.id === id)
    if (!item) throw new Error("Question not found")
    // Local data keeps no files: only the name is kept (with Supabase the file goes to private storage).
    Object.assign(item, { letterName: file.name.slice(0, 200), letterPath: `${id}/${Date.now()}`, updatedAt: nowIso() })
    commit(["compliance", "audit"])
    return clone(item)
  },
  async getComplianceLetterUrl() {
    return undefined
  },
  async getFeatureSwitchRows() {
    platformOnly()
    return clone(complianceOf(store()).switches)
  },
  async getFeatureSwitches() {
    const { items, switches } = complianceOf(store())
    return effectiveSwitches(switches, items)
  },
  async setFeatureSwitch(feature, on) {
    await delay()
    platformOnly()
    const { items, switches } = complianceOf(store())
    const row = switches.find((item) => item.feature === feature)
    if (!row) throw new Error("Unknown feature")
    if (on) {
      const blocked = switchOnBlocked(feature, items)
      if (blocked) throw new Error(blocked)
    }
    Object.assign(row, { enabled: on, changedAt: nowIso() })
    commit(["compliance", "audit"])
    return clone(switches)
  },

  async resetLocalData() {
    await delay()
    db = buildSeed(new Date())
    setPlaceData({ places: db.places, distances: db.distances })
    commit(["firms", "companies", "riders", "drivers", "cars", "trips", "offers", "routes", "invoices", "incidents", "pricing", "admins", "notifications", "chat", "extras", "places", "audit", "compliance"])
  },
}

/** Live positions and the road factor, for pickup estimates (lib/gps.ts). */
const gpsContext = (s: MockDb): GpsContext => ({ positions: s.positions ?? [], roadFactor: s.settings.gpsRoadFactor ?? defaultSettings.gpsRoadFactor })

/** Positions sent again within 5 seconds are ignored, and route points are kept 30 days (as in Postgres). */
const GPS_MIN_GAP_MS = 5_000
const ROUTE_KEEP_MS = 30 * 86_400_000
const keepRecent = (points: RoutePoint[], now: number) => points.filter((point) => now - Date.parse(point.at) <= ROUTE_KEEP_MS)

// ── Audit log for the local store (Postgres writes it with triggers; see supabase/migrations/20261120000500) ──
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

/** Team roles each staff portal accepts. */
function portalRoles(portal: AdminPortal): string[] {
  return portal === "ops" ? ["platform_admin", "firm_admin"] : ["company_admin"]
}

/** Local data: the signed-in team member is kept in this browser only. */
const SESSION_ADMIN_KEY = "flyt-local-staff"
function sessionAdmin(): string | undefined {
  try {
    return localStorage.getItem(SESSION_ADMIN_KEY) ?? undefined
  } catch {
    return undefined
  }
}
function setSessionAdmin(id: string | undefined) {
  try {
    if (id) localStorage.setItem(SESSION_ADMIN_KEY, id)
    else localStorage.removeItem(SESSION_ADMIN_KEY)
  } catch {
    // Private window: nothing stored.
  }
}

/** The team member signed in to Ops or the company portal in this browser, for the audit log. */
function actingAdmin(byAdminId?: string) {
  const id = byAdminId ?? (isBrowser ? sessionAdmin() : testAdminId)
  return id ? store().admins.find((admin) => admin.id === id) : undefined
}

function requirePlatform(byAdminId?: string) {
  const admin = byAdminId ? store().admins.find((item) => item.id === byAdminId) : undefined
  if (byAdminId && admin?.role !== "platform_admin") throw new Error("Only platform admins can do this")
}

function checkAdminScope(role: AdminUser["role"], firmId?: string, companyId?: string) {
  const s = store()
  if (role === "firm_admin" && !s.firms.some((firm) => firm.id === firmId)) throw new Error("Pick the firm")
  if (role === "company_admin" && !s.companies.some((company) => company.id === companyId)) throw new Error("Pick the company")
}

/** Step 9: the reason for the change being made (kept 2 minutes, like change_reasons in Postgres). */
let changeReason: { text: string; at: number } | undefined
function currentReason() {
  return changeReason && Date.now() - changeReason.at < 120_000 ? changeReason.text : undefined
}
function needReason(reason: string) {
  const text = reason.trim().slice(0, 300)
  if (!text) throw new Error("Give a reason")
  changeReason = { text, at: Date.now() }
  return text
}

/** Step 20: the compliance rows, made from the start rows the first time (older local data has none). */
function complianceOf(s: MockDb) {
  s.compliance ??= startComplianceItems()
  s.featureSwitches ??= startFeatureSwitches()
  // Questions added later (like 20261208000900_compliance_shared_seats.sql): added as "Not asked", in their place.
  const start = startComplianceItems()
  if (start.some((row) => !s.compliance!.some((item) => item.id === row.id))) {
    s.compliance = start.map((row) => ({ ...row, ...s.compliance!.find((item) => item.id === row.id), sort: row.sort }))
  }
  // A feature moved to another question goes off until that question is Approved and it is switched on again.
  for (const link of REGULATED_FEATURES) {
    const row = s.featureSwitches.find((item) => item.feature === link.feature)
    if (row && row.itemId !== link.itemId) Object.assign(row, { itemId: link.itemId, enabled: false })
  }
  return { items: s.compliance, switches: s.featureSwitches }
}

// ── Step 21: driver recruiting helpers ──
function recruitConf(s: MockDb): RecruitSettings {
  return s.recruitSettings ?? DEFAULT_RECRUIT_SETTINGS
}
function myDriverId() {
  if (!isBrowser) return testDriverId
  try {
    return (localStorage.getItem(DRIVER_KEY) ?? "").replace(/^"|"$/g, "") || undefined
  } catch {
    return undefined
  }
}
function statsOf(s: MockDb, driver: Driver) {
  return driverStats(driver, { trips: s.trips, offers: s.offers, incidents: s.incidents, riders: s.riders }, new Date(), recruitConf(s))
}
function requireRecruiting(s: MockDb) {
  if (!featureOn(s, "driverRecruiting")) throw new Error("Recruiting is switched off until RURA answers the Compliance question")
}
function recruitFirmCheck(s: MockDb, firmId: string) {
  const firm = s.firms.find((row) => row.id === firmId)
  if (!firm || firm.status !== "active") throw new Error("Only active firms can recruit")
  if (firm.recruitBlockedUntil && Date.parse(firm.recruitBlockedUntil) > Date.now()) throw new Error(`Recruiting is paused for your firm until ${kigaliDay(firm.recruitBlockedUntil)}`)
  return firm
}
/** Expires old offers, applies moves after their notice, pauses firms with too many declines. True when it changed anything. */
function recruitTick(s: MockDb) {
  const now = Date.now()
  let changed = false
  const conf = recruitConf(s)
  for (const offer of s.recruitOffers ?? []) if (offer.status === "open" && Date.parse(offer.expiresAt) <= now) {
      Object.assign(offer, { status: "expired", answeredAt: nowIso() })
      changed = true
    }
  for (const move of s.driverMoves ?? []) {
    if (move.status !== "approved" || Date.parse(move.noticeUntil) > now) continue
    const driver = s.drivers.find((row) => row.id === move.driverId)
    if (driver) Object.assign(driver, { firmId: move.toFirm, carId: undefined, openToOffers: false, openSince: undefined, openBlockedUntil: new Date(now + conf.coolOffDays * 86_400_000).toISOString() })
    Object.assign(move, { status: "done", doneAt: nowIso() })
    notify(driverKey(move.driverId), "recruit_move_done", "You have moved", `You now drive with ${s.firms.find((row) => row.id === move.toFirm)?.name ?? ""}.`, `recruit-done-${move.id}`)
    changed = true
  }
  for (const firm of s.firms) {
    if (firm.recruitBlockedUntil && Date.parse(firm.recruitBlockedUntil) > now) continue
    const declines = (s.recruitOffers ?? []).filter((offer) => offer.firmId === firm.id && offer.status === "declined" && offer.answeredAt && now - Date.parse(offer.answeredAt) < 30 * 86_400_000).length
    if (declines > conf.declineCap) {
      firm.recruitBlockedUntil = new Date(now + 30 * 86_400_000).toISOString()
      changed = true
    }
  }
  return changed
}

/** Step 20: a regulated feature is on (switched on and its question Approved). */
function featureOn(s: MockDb, feature: RegulatedFeature) {
  const { items, switches } = complianceOf(s)
  return effectiveSwitches(switches, items)[feature]
}

function recordAudit(action: AuditEntry["action"], entity: string, entityId: string, changes: Record<string, unknown>, actorName?: string, actorRole?: string) {
  const s = store()
  const admin = actingAdmin()
  const why = currentReason()
  if (why) changes = { ...changes, _reason: why }
  s.audit.unshift({ id: `audit-${Date.now()}-${s.audit.length}`, at: nowIso(), actorName: actorName ?? admin?.name ?? "Someone", actorRole: actorRole ?? admin?.role ?? "system", action, entity, entityId, changes })
  if (s.audit.length > 1000) s.audit.length = 1000
}

type Rows = Record<string, Record<string, unknown>>
const pick = (row: object, fields?: string[]) => (fields ? Object.fromEntries(fields.filter((field) => field in row).map((field) => [field, (row as Record<string, unknown>)[field]])) : { ...row })
const byKey = <T extends object>(rows: T[], key: (row: T) => string, fields?: string[]): Rows => Object.fromEntries(rows.map((row) => [key(row), pick(row, fields)]))

/** What the audit log watches, the same as the Postgres triggers: money, pricing, roles, approvals, suspensions, settings. */
function auditSnapshot(): Record<string, Rows> {
  const s = store()
  const documents = [...s.drivers.flatMap((driver) => driver.documents.map((doc) => ({ ...doc, owner: driver.id }))), ...s.cars.flatMap((car) => car.documents.map((doc) => ({ ...doc, owner: car.id })))]
  return {
    firms: byKey(s.firms, (row) => row.id),
    drivers: byKey(s.drivers, (row) => row.id, ["name", "phone", "phoneVerified", "firmId", "approval", "suspendAfterTrip", "zone", "carId", "tipMomoNumber", "email", "archivedAt", "accessOffAt", "accessOffReason", "mustChangePassword", "tempPasswordUntil"]),
    cars: byKey(s.cars, (row) => row.id, ["firmId", "plate", "make", "model", "colour", "year", "seats", "power", "zone", "archivedAt"]),
    riders: byKey(s.riders, (row) => row.id, ["name", "phone", "phoneVerified", "email", "language", "companyId", "archivedAt", "suspendedAt", "accessOffAt", "accessOffReason", "mustChangePassword", "tempPasswordUntil"]),
    incidents: byKey(s.incidents, (row) => row.id, ["type", "status", "notes", "archivedAt"]),
    invoice_credits: byKey(s.invoiceCredits ?? [], (row) => row.id),
    pricing_changes: byKey(s.pricingChanges ?? [], (row) => row.id),
    documents: byKey(documents, (row) => `${row.owner}:${row.type}`, ["expiryDate", "review", "rejectReason"]),
    admins: byKey(s.admins, (row) => row.id),
    companies: byKey(s.companies, (row) => row.id),
    commute_routes: byKey(s.commuteRoutes, (row) => row.id),
    places: byKey(s.places, (row) => row.id),
    place_distances: byKey(s.distances, (row) => [row.from, row.to].sort().join(" ↔ "), ["km"]),
    fee_invoices: byKey(s.feeInvoices, (row) => row.id),
    company_invoices: byKey(s.companyInvoices, (row) => row.id),
    compliance_items: byKey(complianceOf(s).items, (row) => row.id, ["status", "askedOn", "reference", "note", "letterName", "letterPath"]),
    feature_switches: byKey(complianceOf(s).switches, (row) => row.feature, ["enabled"]),
    app_settings: Object.fromEntries(Object.entries(s.settings).map(([key, value]) => [key, { value }])),
    bonus_targets: byKey(s.bonusTargets, (row) => row.id),
    pricing_plans: byKey(s.pricing.plans, (row) => row.name),
    airport_zones: byKey(s.pricing.airportZones, (row) => row.placeId),
    pricing_tariff: { "1": { ...pricingOf(s).tariff } },
    trips: byKey(s.trips, (row) => row.id, ["fare", "platformFee", "paymentStatus", "paymentMethod", "corrections", "archivedAt", "voidedAt", "voidReason", "ebmCreditNoteAt", "scheduledFor", "pickup", "dropoff", "pickupAt", "dropoffAt", "opsNote"]),
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function auditDiff(before: Record<string, Rows>, after: Record<string, Rows>) {
  for (const entity of Object.keys(after)) {
    const was = before[entity] ?? {}
    const now = after[entity]
    for (const [id, row] of Object.entries(now)) {
      if (!(id in was)) {
        // New trips are bookings, not admin changes: only money changes on trips are logged.
        if (entity !== "trips" && entity !== "riders" && entity !== "incidents") recordAudit("added", entity, id, row)
        continue
      }
      const changes: Record<string, { from: unknown; to: unknown }> = {}
      for (const field of new Set([...Object.keys(was[id]), ...Object.keys(row)])) if (!same(was[id][field], row[field])) changes[field] = { from: was[id][field] ?? null, to: row[field] ?? null }
      if (Object.keys(changes).length) recordAudit("changed", entity, id, changes)
    }
    for (const [id, row] of Object.entries(was)) if (!(id in now)) recordAudit("removed", entity, id, row)
  }
}

// ── Events for the local store (Phase 13; Postgres writes them with triggers, see 20261120000800_events_ai_ready.sql) ──
// The same kinds and fields: no names, phone numbers, free text or GPS.
type EventSnapshot = {
  trips: Record<string, Trip>
  offers: Record<string, JobOffer>
  incidents: Set<string>
  documents: Record<string, { review?: string; firmId: string; driverId?: string; type: string; owner: "driver" | "car" }>
  approvals: Record<string, string>
}

function eventSnapshot(): EventSnapshot {
  const s = store()
  const documents: EventSnapshot["documents"] = {}
  for (const driver of s.drivers) for (const doc of driver.documents) documents[`${driver.id}:${doc.type}`] = { review: doc.review, firmId: driver.firmId, driverId: driver.id, type: doc.type, owner: "driver" }
  for (const car of s.cars) for (const doc of car.documents) documents[`${car.id}:${doc.type}`] = { review: doc.review, firmId: car.firmId, type: doc.type, owner: "car" }
  return {
    trips: Object.fromEntries(s.trips.map((trip) => [trip.id, { ...trip }])),
    offers: Object.fromEntries(s.offers.map((offer) => [offer.id, { ...offer }])),
    incidents: new Set(s.incidents.map((incident) => incident.id)),
    documents,
    approvals: Object.fromEntries(s.drivers.map((driver) => [driver.id, driver.approval])),
  }
}

let eventCount = 0
function addEvent(event: Omit<FlytEvent, "id" | "at">) {
  const s = store()
  const events = (s.events ??= seedEvents(s))
  events.unshift({ id: `event-${Date.now()}-${(eventCount += 1)}`, at: nowIso(), ...event })
  if (events.length > 2000) events.length = 2000
}

const tripData = (trip: Trip, from?: string): FlytEvent["data"] => ({
  status: trip.status,
  from: from ?? null,
  type: trip.type,
  pickup: trip.pickup,
  dropoff: trip.dropoff,
  km: trip.distanceKm,
  fare: trip.fare,
  company: !!trip.companyId,
  scheduled: !!trip.scheduledFor,
})

/** The local store's first events: one booking per seeded trip, at its booking time (like the trips inserted by seed.sql). */
function seedEvents(s: MockDb): FlytEvent[] {
  return s.trips
    .map((trip, index) => ({ id: `event-seed-${index}`, at: trip.createdAt, kind: "trip_status" as const, tripId: trip.id, firmId: trip.firmId, driverId: trip.driverId, riderId: trip.riderId, data: tripData(trip) }))
    .sort((a, b) => b.at.localeCompare(a.at))
}

function logEventChanges(before: EventSnapshot, after: EventSnapshot) {
  for (const trip of Object.values(after.trips)) {
    const was = before.trips[trip.id]
    if (!was || was.status !== trip.status) addEvent({ kind: "trip_status", tripId: trip.id, firmId: trip.firmId, driverId: trip.driverId, riderId: trip.riderId, data: tripData(trip, was?.status) })
    // Step 7: pauses and resumes (also a pause ended by the trip ending), as the Postgres functions log them.
    const ids = { tripId: trip.id, firmId: trip.firmId, driverId: trip.driverId, riderId: trip.riderId }
    if (was && !was.pausedAt && trip.pausedAt) addEvent({ kind: "trip_paused", ...ids, data: { pausedSeconds: trip.pausedSeconds ?? 0 } })
    if (was?.pausedAt && !trip.pausedAt) {
      const seconds = (trip.pausedSeconds ?? 0) - (was.pausedSeconds ?? 0)
      addEvent({ kind: "trip_resumed", ...ids, data: { seconds, pausedSeconds: trip.pausedSeconds ?? 0, ...(trip.status !== "in_progress" ? { endedWith: trip.status } : {}) } })
    }
  }
  for (const offer of Object.values(after.offers)) {
    if (offer.status === "expired" && before.offers[offer.id]?.status === "pending") addEvent({ kind: "offer_expired", tripId: offer.tripId, firmId: after.trips[offer.tripId]?.firmId, driverId: offer.driverId, data: {} })
  }
  for (const incident of store().incidents) {
    if (before.incidents.has(incident.id)) continue
    const trip = incident.tripId ? after.trips[incident.tripId] : undefined
    addEvent({ kind: "incident_reported", tripId: incident.tripId, firmId: trip?.firmId, driverId: trip?.driverId, riderId: trip?.riderId, data: { type: incident.type } })
  }
  for (const [key, doc] of Object.entries(after.documents)) {
    const was = before.documents[key]?.review
    if (was === "pending_review" && (doc.review === "on_file" || doc.review === "rejected")) {
      addEvent({ kind: "document_reviewed", firmId: doc.firmId, driverId: doc.driverId, data: { document: doc.type, review: doc.review === "on_file" ? "approved" : "rejected", owner: doc.owner } })
    }
  }
  for (const [driverId, approval] of Object.entries(after.approvals)) {
    const was = before.approvals[driverId]
    if (was && was !== approval) addEvent({ kind: "driver_approval", firmId: store().drivers.find((driver) => driver.id === driverId)?.firmId, driverId, data: { approval, from: was } })
  }
}

/** A short code for a person or trip in the anonymised export: the same id gives the same code in this browser. */
function pseudonym(kind: string, id: string | undefined) {
  if (!id) return undefined
  const s = store()
  const key = (s.exportKey ??= Math.random().toString(36).slice(2))
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (const char of key + ":" + id) {
    const code = char.charCodeAt(0)
    h1 = Math.imul(h1 ^ code, 2654435761)
    h2 = Math.imul(h2 ^ code, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return `${kind}-${((h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0")).slice(0, 12)}`
}

// Wrap every write so its changes are logged, like the Postgres triggers. Reads and sign-in are not wrapped.
const notAudited = new Set(["subscribe", "resetLocalData", "setPushSettings", "requestSignInCode", "requestAdminCode", "verifyAdminCode", "enrolAuthenticator", "verifyAuthenticator", "signOut", "reportPosition", "driverSeen", "signInCustomer", "signInDriverByEmail", "signInStaff", "requestPasswordCode", "setPasswordWithCode"])
for (const name of Object.keys(mockSource) as (keyof DataSource)[]) {
  const original = mockSource[name]
  if (typeof original !== "function" || name.startsWith("get") || notAudited.has(name)) continue
  ;(mockSource as unknown as Record<string, unknown>)[name] = async function (this: DataSource, ...args: unknown[]) {
    const before = auditSnapshot()
    const eventsBefore = eventSnapshot()
    const result = await (original as (...input: unknown[]) => Promise<unknown>).apply(this, args)
    const count = store().audit.length
    const eventTotal = store().events?.length
    auditDiff(before, auditSnapshot())
    logEventChanges(eventsBefore, eventSnapshot())
    const topics: Topic[] = []
    if (store().audit.length !== count) topics.push("audit")
    if (store().events?.length !== eventTotal) topics.push("events")
    if (topics.length) commit(topics)
    return result
  }
}

/** Test helper: start from a fresh seed. */
export function __resetMockStore(seed?: MockDb) {
  db = seed ?? buildSeed()
  setPlaceData({ places: db.places, distances: db.distances })
}


/** Tests: what a page refresh or app restart does, reading the store back from the JSON it saved. */
export function __reloadMockStore() {
  db = JSON.parse(JSON.stringify(store())) as MockDb
  setPlaceData({ places: db.places, distances: db.distances })
}

/** For tests: a trip's PIN whatever its status (the PIN the driver must enter). */
export function __peekTripPin(tripId: string) {
  return tripPinOf(tripId)
}

// ── Step 10 helpers ──
const isOpenInvite = (invite: CompanyInvite) => !invite.acceptedAt && !invite.declinedAt && !invite.revokedAt
/** The customer signed in on this browser (tests: the one set with setTestCustomer). */
let testCustomerId: string | undefined
export function setTestCustomer(id: string | undefined) {
  testCustomerId = id
}
/** Tests (Node has no browser session): who is signed in as driver and as Ops for the Step 21 functions. */
let testDriverId: string | undefined
let testAdminId: string | undefined
export function setTestDriver(id: string | undefined) {
  testDriverId = id
}
export function setTestAdmin(id: string | undefined) {
  testAdminId = id
}
function signedInCustomer() {
  let id = testCustomerId
  if (!id && isBrowser) {
    try {
      id = localStorage.getItem(CUSTOMER_KEY) ?? undefined
    } catch {
      id = undefined
    }
  }
  const rider = id ? store().riders.find((item) => item.id === id) : undefined
  if (!rider) throw new Error("Sign in first")
  return rider
}
/** Company admins of their own company, or platform admins; the company must be approved and active. */
function requireActiveCompany(companyId: string) {
  const admin = isBrowser ? actingAdmin() : undefined
  if (isBrowser && !(admin?.role === "platform_admin" || (admin?.role === "company_admin" && admin.companyId === companyId))) throw new Error("Not allowed")
  const company = store().companies.find((item) => item.id === companyId)
  if (!company || company.status !== "active" || company.archivedAt) throw new Error("Only an approved, active company can do this")
}
/** Seats left on a route for the departure nearest to a time (app.seats_left). */
function seatsLeft(route: CommuteRoute, at: string) {
  const day = kigaliDay(at)
  const departure = departureFor(route, { scheduledFor: at, createdAt: at })
  const taken = store().trips.filter(
    (trip) =>
      trip.type === "shared_commute" &&
      trip.commuteRouteId === route.id &&
      !["cancelled_by_rider", "cancelled_by_driver", "no_driver_found"].includes(trip.status) &&
      kigaliDay(trip.scheduledFor ?? trip.createdAt) === day &&
      departureFor(route, trip) === departure,
  ).length
  return route.seatsPerCar - taken
}

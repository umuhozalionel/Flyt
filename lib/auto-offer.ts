import type { DriverSuggestion } from "./ops"
import type { AppSettings, Driver, JobOffer, Trip } from "./types"

// Automatic offers (approved 2026-11-20, timing from Step 6). The same rules run in
// supabase/migrations/20261120000900_auto_offers_tips.sql and 20261207000500_offer_timing.sql.

/** A driver whose app was not seen for this long gets no automatic offers (Step 6). */
export const SEEN_WINDOW_MS = 2 * 60_000

/** The driver's app was seen in the last 2 minutes (heartbeat, GPS or going online). */
export function seenRecently(driver: Pick<Driver, "lastSeenAt">, now: number = Date.now()) {
  return !!driver.lastSeenAt && now - Date.parse(driver.lastSeenAt) < SEEN_WINDOW_MS
}

/** Whole minutes since an online driver's app was last seen, when that is 2 minutes or more (Infinity: never seen); otherwise undefined. */
export function minutesUnseen(driver: Pick<Driver, "status" | "lastSeenAt">, now: number = Date.now()): number | undefined {
  if (driver.status !== "online" || seenRecently(driver, now)) return undefined
  return driver.lastSeenAt ? Math.floor((now - Date.parse(driver.lastSeenAt)) / 60_000) : Number.POSITIVE_INFINITY
}

/** A countdown as m:ss, for example 160 seconds = "2:40". */
export function countdownText(seconds: number) {
  const s = Math.max(0, Math.ceil(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

/** Seconds left on an offer, from the end time the server holds. */
export function secondsUntil(endsAt: string | undefined, now: number = Date.now()) {
  return endsAt ? Math.max(0, Math.ceil((Date.parse(endsAt) - now) / 1000)) : 0
}

/** The last 30 seconds of an offer show in orange. */
export const OFFER_WARNING_SECONDS = 30
/** A rider's favourite driver goes first when no more than this many km farther than the nearest driver. */
export const FAVOURITE_EXTRA_KM = 2

/** A "now" trip waiting for a driver that the system may still offer. Scheduled rides go through Dispatch. */
export function autoOfferApplies(trip: Trip, settings: Pick<AppSettings, "autoOfferEnabled">) {
  return settings.autoOfferEnabled && trip.status === "requested" && !trip.scheduledFor && !trip.driverId && !trip.autoOfferEnded
}

/**
 * The best driver for an automatic offer, from Dispatch's suggestions (which already check approval, online, free car,
 * active firm, hire firm, ride types and heading home, with GPS or zone km). Leaves out firms with automatic offers off
 * drivers already offered this trip, and drivers whose app was not seen in the last 2 minutes (Step 6). A favourite within 2 km of the nearest goes first, then nearest, then heading home,
 * then best rated.
 */
export function pickAutoDriver(rows: DriverSuggestion[], offers: JobOffer[], tripId: string, now: number = Date.now()): DriverSuggestion | undefined {
  const tried = new Set(offers.filter((offer) => offer.tripId === tripId).map((offer) => offer.driverId))
  const open = rows.filter((row) => row.firm.autoOffer !== false && !tried.has(row.driver.id) && seenRecently(row.driver, now))
  if (!open.length) return undefined
  const nearest = Math.min(...open.map((row) => row.km))
  const favouriteFirst = (row: DriverSuggestion) => Number(!!row.favourite && row.km <= nearest + FAVOURITE_EXTRA_KM)
  return [...open].sort(
    (a, b) => favouriteFirst(b) - favouriteFirst(a) || a.km - b.km || Number(!!b.headingHome) - Number(!!a.headingHome) || b.driver.rating - a.driver.rating || a.driver.id.localeCompare(b.driver.id),
  )[0]
}

/** What Dispatch shows about a trip's automatic offers. */
export type AutoOfferState = { kind: "trying"; tries: number } | { kind: "no_takers" } | { kind: "ops" } | { kind: "waiting" } | { kind: "none" }

export function autoOfferState(trip: Trip, settings: Pick<AppSettings, "autoOfferEnabled">): AutoOfferState {
  if (trip.autoOfferEnded === "tries") return { kind: "no_takers" }
  if (trip.autoOfferEnded === "ops") return (trip.autoOfferTries ?? 0) > 0 ? { kind: "ops" } : { kind: "none" }
  if (trip.status === "assigned" && (trip.autoOfferTries ?? 0) > 0) return { kind: "trying", tries: trip.autoOfferTries! }
  if (autoOfferApplies(trip, settings)) return { kind: "waiting" }
  return { kind: "none" }
}

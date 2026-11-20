import type { DriverSuggestion } from "./ops"
import type { AppSettings, JobOffer, Trip } from "./types"

// Automatic offers (approved 2026-11-20). The same rules run in supabase/migrations/20261120000900_auto_offers_tips.sql.

/** Drivers the system tries before the trip waits in the Ops queue. */
export const AUTO_OFFER_TRIES = 3
/** A rider's favourite driver goes first when no more than this many km farther than the nearest driver. */
export const FAVOURITE_EXTRA_KM = 2

/** A "now" trip waiting for a driver that the system may still offer. Scheduled rides go through Dispatch. */
export function autoOfferApplies(trip: Trip, settings: Pick<AppSettings, "autoOfferEnabled">) {
  return settings.autoOfferEnabled && trip.status === "requested" && !trip.scheduledFor && !trip.driverId && !trip.autoOfferEnded
}

/**
 * The best driver for an automatic offer, from Dispatch's suggestions (which already check approval, online, free car,
 * active firm, hire firm, ride types and heading home, with GPS or zone km). Leaves out firms with automatic offers off
 * and drivers already offered this trip. A favourite within 2 km of the nearest goes first, then nearest, then heading home,
 * then best rated.
 */
export function pickAutoDriver(rows: DriverSuggestion[], offers: JobOffer[], tripId: string): DriverSuggestion | undefined {
  const tried = new Set(offers.filter((offer) => offer.tripId === tripId).map((offer) => offer.driverId))
  const open = rows.filter((row) => row.firm.autoOffer !== false && !tried.has(row.driver.id))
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

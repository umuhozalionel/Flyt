import { DEFAULT_ROAD_FACTOR, straightKm } from "./gps"
import { MINUTES_PER_KM } from "./eta"
import type { LngLat } from "./map"
import type { FlytEvent, Trip, TripStatus } from "./types"

// Step 7: the live trip screen (customer, driver and the share link). Straight line from the car to the next stop
// (pilot decision 7: no road routing) and an ETA from the driver's live speed.

/** Where the car is heading now: the pickup until the trip starts, then the drop-off. */
export function nextStop(status: TripStatus): "pickup" | "dropoff" | undefined {
  if (status === "assigned" || status === "driver_arriving" || status === "driver_arrived") return "pickup"
  if (status === "in_progress") return "dropoff"
  return undefined
}

/** City average when the car is stopped or its speed is unknown: 2.5 minutes per km, about 24 km/h. */
export const CITY_KMH = 60 / MINUTES_PER_KM
/** A live speed counts only when the car is moving (over about 7 km/h), and is kept between 10 and 60 km/h. */
export const MOVING_MPS = 2
export const MIN_KMH = 10
export const MAX_KMH = 60

/** Speed for the ETA: the live GPS speed while moving, else the city average. */
export function etaSpeedKmh(speedMps?: number) {
  if (speedMps == null || !Number.isFinite(speedMps) || speedMps < MOVING_MPS) return CITY_KMH
  return Math.min(MAX_KMH, Math.max(MIN_KMH, speedMps * 3.6))
}

/** Road km (straight km x road factor, 0.1 km) and whole minutes (at least 1) from the car to the stop. */
export function liveEta(from: LngLat, to: LngLat, speedMps?: number, roadFactor = DEFAULT_ROAD_FACTOR) {
  const km = Math.round(straightKm(from, to) * roadFactor * 10) / 10
  const minutes = Math.max(1, Math.ceil((km / etaSpeedKmh(speedMps)) * 60))
  return { km, minutes }
}

/**
 * Step 19: "Live" only while the driver's GPS is this fresh (the driver app sends a position about every 10 seconds).
 * Older than this, the customer sees "Estimated position" and the reason.
 */
export const LIVE_FRESH_MS = 30_000
/** A last position older than this is not drawn at all; the car's place is then estimated from the trip's timeline. */
export const LAST_POSITION_MS = 10 * 60_000

/** How the car's place on the map is known: from fresh GPS, or estimated (old GPS or the trip's timeline). */
export type CarSource = "live" | "estimated"

/** "Live" or "estimated", and how many seconds ago the last GPS position came (undefined when none). */
export function carSource(position: { at: string } | undefined, now: number): { source: CarSource; ageSeconds?: number } {
  if (!position) return { source: "estimated" }
  const age = Math.max(0, now - Date.parse(position.at))
  return { source: age <= LIVE_FRESH_MS ? "live" : "estimated", ageSeconds: Math.floor(age / 1000) }
}

/** Ops is alerted once a pause passes this many minutes (pilot decision 6). */
export const PAUSE_ALERT_MINUTES = 15

/** Seconds of the current pause (0 when not paused). */
export function currentPauseSeconds(trip: Pick<Trip, "pausedAt">, now: number) {
  return trip.pausedAt ? Math.max(0, Math.floor((now - Date.parse(trip.pausedAt)) / 1000)) : 0
}

/** All paused time on the trip so far, including the pause going on now. */
export function totalPausedSeconds(trip: Pick<Trip, "pausedAt" | "pausedSeconds">, now: number) {
  return (trip.pausedSeconds ?? 0) + currentPauseSeconds(trip, now)
}

/** "4:12", or "1:04:12" past an hour. */
export function pauseText(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rest = String(s % 60).padStart(2, "0")
  return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`
}

/** A pause long enough to alert Ops. */
export function pauseAlertDue(trip: Pick<Trip, "status" | "pausedAt">, now: number, minutes = PAUSE_ALERT_MINUTES) {
  return trip.status === "in_progress" && !!trip.pausedAt && now - Date.parse(trip.pausedAt) > minutes * 60_000
}

/** Pause and resume rows for the Ops trip timeline, oldest first. A resume row carries how long that pause lasted. */
export function pauseTimeline(events: FlytEvent[]): { key: string; step: "paused" | "resumed"; at: string; seconds?: number }[] {
  return events
    .filter((event) => event.kind === "trip_paused" || event.kind === "trip_resumed")
    .map((event) =>
      event.kind === "trip_paused"
        ? { key: `p-${event.id}`, step: "paused" as const, at: event.at }
        : { key: `r-${event.id}`, step: "resumed" as const, at: event.at, seconds: Number(event.data.seconds ?? 0) },
    )
    .sort((a, b) => a.at.localeCompare(b.at))
}

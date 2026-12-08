"use client"

import { lngLatOf } from "./gps"
import { carSource, LAST_POSITION_MS, liveEta, nextStop, type CarSource } from "./live-trip"
import { tripCarPosition, tripEnd, type LngLat } from "./map"
import type { DriverPosition, PlaceId, Trip } from "./types"
import { useDriverPositions } from "./use-driver-position"

/** What the live view needs from a trip: the customer's and driver's Trip, or the share link's view. */
export type LiveTripInput = Pick<Trip, "status" | "pickup" | "dropoff" | "pickupAt" | "dropoffAt" | "acceptedAt" | "startedAt" | "distanceKm">

export interface LiveTrip {
  /** Where to draw the car. */
  car?: LngLat
  /** The stop the car is heading to now (pickup, then drop-off). */
  toward?: LngLat
  stop?: "pickup" | "dropoff"
  /** Road km and minutes from the car to that stop (none once the car is at the pickup). */
  eta?: { km: number; minutes: number }
  /** Step 19: "live" while the driver's GPS is fresh (30 s), else "estimated". */
  source: CarSource
  /** Seconds since the last GPS position, when there is one. */
  ageSeconds?: number
  /** Kept for older callers: true while live. */
  live: boolean
}

/**
 * Steps 7 and 19: one live trip for the customer, the driver and the share link. The car is drawn at its GPS position;
 * when that is older than 30 seconds it is "estimated": the last position (up to 10 minutes old), else a place worked
 * out from the trip's timeline. The ETA and km left always come from where the car is drawn.
 */
export function liveTripFrom(trip: LiveTripInput | undefined, driverZone: PlaceId | undefined, position: Pick<DriverPosition, "lat" | "lng" | "speedMps" | "at"> | undefined, now: number, roadFactor?: number): LiveTrip {
  const stop = trip ? nextStop(trip.status) : undefined
  if (!trip || !stop) return { source: "estimated", live: false }
  const toward = tripEnd(trip, stop)
  const { source, ageSeconds } = carSource(position, now)
  const usable = position && now - Date.parse(position.at) <= LAST_POSITION_MS ? position : undefined
  const car: LngLat | undefined = usable ? lngLatOf(usable) : tripCarPosition(trip, driverZone, now)
  // A car already at the pickup needs no ETA there.
  const eta = car && trip.status !== "driver_arrived" ? liveEta(car, toward, source === "live" ? usable?.speedMps : undefined, roadFactor) : undefined
  return { car, toward, stop, eta, source, ageSeconds, live: source === "live" }
}

export function useLiveTrip(trip: Trip | undefined, driver: { id: string; zone: PlaceId } | undefined, now: number): LiveTrip {
  const watching = !!(trip && nextStop(trip.status) && driver)
  const { positions, roadFactor } = useDriverPositions(watching)
  const position = watching ? positions.find((item) => item.driverId === driver!.id) : undefined
  return liveTripFrom(trip, driver?.zone, position, now, roadFactor)
}

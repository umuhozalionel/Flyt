"use client"

import { lngLatOf } from "./gps"
import { liveEta, nextStop } from "./live-trip"
import { tripCarPosition, tripEnd, type LngLat } from "./map"
import type { PlaceId, Trip } from "./types"
import { useDriverPosition } from "./use-driver-position"

/**
 * Step 7: one live trip for the customer and the driver. The car's live GPS position (an estimate from the
 * timeline when there is none), the stop it is heading to, and the ETA from distance and live speed.
 */
export function useLiveTrip(trip: Trip | undefined, driver: { id: string; zone: PlaceId } | undefined, now: number) {
  const stop = trip ? nextStop(trip.status) : undefined
  const live = useDriverPosition(trip && stop && driver ? driver.id : undefined, now)
  if (!trip || !stop) return { car: undefined, toward: undefined, eta: undefined, live: false }
  const toward = tripEnd(trip, stop)
  const car: LngLat | undefined = live.position ? lngLatOf(live.position) : tripCarPosition(trip, driver?.zone, now)
  // A car already at the pickup needs no ETA there.
  const eta = live.position && trip.status !== "driver_arrived" ? liveEta(lngLatOf(live.position), toward, live.position.speedMps, live.roadFactor) : undefined
  return { car, toward, eta, live: !!live.position, stop }
}

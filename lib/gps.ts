import { kmBetween } from "./eta"
import { placeLngLat, type LngLat } from "./map"
import { places } from "./places"
import type { DriverPosition, PlaceId } from "./types"

// Live driver GPS (Phase 10). Pure functions, the same rules as app.driver_km_to() in Postgres.
// GPS gives a straight line; roads are longer, so straight km x the road factor (an Ops setting, 1.3 to start).
// Without a recent position, a driver counts as being at their zone (the version 1 rule). Fares never use GPS.

/** How often the driver app sends its position. */
export const GPS_INTERVAL_MS = 10_000
/** A position older than this is not used for distances or drawn as live. */
export const POSITION_FRESH_MS = 120_000
export const DEFAULT_ROAD_FACTOR = 1.3

/** Straight-line km between two [lng, lat] points (haversine). */
export function straightKm([lng1, lat1]: LngLat, [lng2, lat2]: LngLat) {
  const rad = Math.PI / 180
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2
  return 6371 * 2 * Math.asin(Math.sqrt(a))
}

export interface GpsContext { positions?: DriverPosition[]; roadFactor?: number; now?: number }

/** The driver's position when it is recent enough to use. */
export function freshPosition(driverId: string, context: GpsContext = {}): DriverPosition | undefined {
  const now = context.now ?? Date.now()
  const position = context.positions?.find((item) => item.driverId === driverId)
  return position && now - Date.parse(position.at) <= POSITION_FRESH_MS ? position : undefined
}

export const lngLatOf = (position: Pick<DriverPosition, "lat" | "lng">): LngLat => [position.lng, position.lat]

/** Road km from a driver to a place, and whether it came from live GPS. Rounded to 0.1 km as in Postgres. */
export function driverKmTo(driver: { id: string; zone: PlaceId }, place: PlaceId, context: GpsContext = {}): { km: number; live: boolean } {
  const position = freshPosition(driver.id, context)
  const target = places.find((item) => item.id === place)
  if (position && target?.lat != null && target.lng != null) {
    const km = straightKm(lngLatOf(position), placeLngLat(place)) * (context.roadFactor ?? DEFAULT_ROAD_FACTOR)
    return { km: Math.round(km * 10) / 10, live: true }
  }
  return { km: kmBetween(driver.zone, place), live: false }
}

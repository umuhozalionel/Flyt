import { kmBetween } from "./eta"
import { placeLngLat, type LngLat } from "./map"
import { places } from "./places"
import type { DriverPosition, GeoPoint, PlaceId, Trip } from "./types"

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

/** Road km between two points: straight km x the road factor, to one decimal (app.point_km in Postgres). */
export function pointKm(from: LngLat, to: LngLat, roadFactor: number = DEFAULT_ROAD_FACTOR) {
  return Math.round(straightKm(from, to) * roadFactor * 10) / 10
}

export const lngLatOfPoint = (point: Pick<GeoPoint, "lat" | "lng">): LngLat => [point.lng, point.lat]

/**
 * Road km from a driver to a point (Step 4, app.driver_km_to_point): from their recent GPS position, otherwise from
 * their zone's place. live: the km came from GPS.
 */
export function driverKmToPoint(driver: { id: string; zone: PlaceId }, point: LngLat, context: GpsContext = {}): { km: number; live: boolean } {
  const factor = context.roadFactor ?? DEFAULT_ROAD_FACTOR
  const position = freshPosition(driver.id, context)
  if (position) return { km: pointKm(lngLatOf(position), point, factor), live: true }
  const zone = places.find((item) => item.id === driver.zone)
  if (zone?.lat == null || zone.lng == null) return { km: 0, live: false }
  return { km: pointKm([zone.lng, zone.lat], point, factor), live: false }
}

/** Road km from a driver to a trip's pickup: the picked point, or the place for trips booked before Step 4. */
export function driverKmToPickup(driver: { id: string; zone: PlaceId }, trip: Pick<Trip, "pickup" | "pickupAt">, context: GpsContext = {}) {
  return trip.pickupAt ? driverKmToPoint(driver, lngLatOfPoint(trip.pickupAt), context) : driverKmTo(driver, trip.pickup, context)
}

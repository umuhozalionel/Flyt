import { DEFAULT_ROAD_FACTOR, pointKm, straightKm } from "./gps"
import { nearestPlace, placeLngLat, type LngLat } from "./map"
import { distanceBetween, places } from "./places"
import { inRwanda } from "./rwanda-border"
import type { DistanceSource, Firm, Tariff, PlaceId, PlanName, PricingConfig, PricingPlan, TripType } from "./types"

// Fare engine used for price previews. The same rules run in Postgres (supabase/migrations),
// and tests/pricing-parity.test.ts proves both give the same results.
// Every amount is a whole number of Rwf. Rounding is Math.round (half up), which matches
// Postgres round() for positive amounts.

export function activePlan(config: PricingConfig): PricingPlan {
  const plan = config.plans.find((item) => item.isActive)
  if (!plan) throw new Error("No active price plan")
  return plan
}

/** Private-ride fare for a distance: first km, then the per-km price. Trips under 1 km pay the first-km price. */
export function distanceFare(distanceKm: number, plan: Pick<PricingPlan, "firstKm" | "perKm">) {
  const distance = Math.max(1, distanceKm)
  // Distances to one decimal (all of them since Step 4) are worked in tenths of a km, in whole numbers, so a fare
  // that ends in exactly .5 rounds up like Postgres numeric does (4.7 x 650 in floating point is 3054.9999...).
  const tenths = Math.round(distance * 10)
  if (Math.abs(distance * 10 - tenths) < 1e-9) return Math.round(plan.firstKm + ((tenths - 10) * plan.perKm) / 10)
  return Math.round(plan.firstKm + (distance - 1) * plan.perKm)
}

/** One seat on a shared commute: a share of the private fare for the same distance. */
export function sharedSeatFare(distanceKm: number, plan: Pick<PricingPlan, "firstKm" | "perKm" | "sharedSeatPercent">) {
  return Math.round((distanceFare(distanceKm, plan) * plan.sharedSeatPercent) / 100)
}

export type FareRule = "distance" | "shared_seat" | "airport_zone" | "airport_fallback" | "hourly" | "daily"

export interface FareInput {
  type: TripType
  pickup: PlaceId
  dropoff: PlaceId
  /** Hours for hourly hire, days for daily hire. */
  hireQuantity?: number
  /** The firm running the trip. Needed for hourly and daily hire, which use the firm's own rates. */
  firm?: Pick<Firm, "hourlyRate" | "dailyRate">
}

export interface FareQuote { fare: number; distanceKm: number; planName: PlanName; rule: FareRule }

export class FareError extends Error {}

export function tripDistance(type: TripType, pickup: PlaceId, dropoff: PlaceId) {
  if ((type === "hourly" || type === "daily") && pickup === dropoff) return 0
  return distanceBetween(pickup, dropoff)
}

export function quoteFare(input: FareInput, config: PricingConfig): FareQuote {
  const plan = activePlan(config)
  const distanceKm = tripDistance(input.type, input.pickup, input.dropoff)
  const base = { distanceKm, planName: plan.name }

  switch (input.type) {
    case "private":
      return { ...base, fare: distanceFare(distanceKm, plan), rule: "distance" }
    case "shared_commute":
      return { ...base, fare: sharedSeatFare(distanceKm, plan), rule: "shared_seat" }
    case "airport": {
      const other = input.pickup === "airport" ? input.dropoff : input.dropoff === "airport" ? input.pickup : undefined
      if (!other) throw new FareError("Airport transfers must start or end at Kigali International Airport")
      const zone = config.airportZones.find((item) => item.placeId === other)
      if (zone?.price != null) return { ...base, fare: zone.price, rule: "airport_zone" }
      return { ...base, fare: distanceFare(distanceKm, plan), rule: "airport_fallback" }
    }
    case "hourly":
    case "daily": {
      const quantity = input.hireQuantity ?? 1
      if (!Number.isInteger(quantity) || quantity < 1) throw new FareError("Hire length must be a whole number of hours or days")
      const rate = input.type === "hourly" ? input.firm?.hourlyRate : input.firm?.dailyRate
      if (rate == null) throw new FareError(`This firm has no ${input.type} rate`)
      return { ...base, fare: rate * quantity, rule: input.type }
    }
  }
}

// ── Step 4: fares between two picked points ─────────────────────────────────────────────────────

/** An airport end: within this many straight km of the airport (app.near_airport). */
export const AIRPORT_RADIUS_KM = 1.5
/** An airport zone price applies only when the other end is within this many straight km of the zone's place. */
export const AIRPORT_ZONE_RADIUS_KM = 3
/** Shorter than this (road km) is not a ride, except for hire. */
export const MIN_RIDE_KM = 0.2

export interface PointFareInput {
  type: TripType
  pickup: LngLat
  dropoff: LngLat
  hireQuantity?: number
  firm?: Pick<Firm, "hourlyRate" | "dailyRate">
  /** The Ops road factor (gps_road_factor). */
  roadFactor?: number
  /** Step 13: road km from openrouteservice for these two points. Missing: straight km x the road factor ("estimated"). */
  roadKm?: number
}

export interface PointFareQuote extends FareQuote { pickupPlace: PlaceId; dropoffPlace: PlaceId; distanceSource: DistanceSource }

export const OUTSIDE_RWANDA = "Flyt works only inside Rwanda"

function nearAirport(point: LngLat) {
  const airport = places.find((place) => place.id === "airport")
  return airport?.lat != null && airport.lng != null && straightKm([airport.lng, airport.lat], point) <= AIRPORT_RADIUS_KM
}

/** True when an airport transfer is possible between these points (one end at the airport). */
export function touchesAirport(pickup: LngLat, dropoff: LngLat) {
  return nearAirport(pickup) || nearAirport(dropoff)
}

/**
 * Fare between two points with the active plan (Step 4). Same rules as public.fare_quote_at() in Postgres:
 * straight km x the road factor, to one decimal, then the plan's prices. Fixed at booking.
 */
export function quoteFareAt(input: PointFareInput, config: PricingConfig): PointFareQuote {
  if (!inRwanda(input.pickup) || !inRwanda(input.dropoff)) throw new FareError(OUTSIDE_RWANDA)
  const plan = activePlan(config)
  const hire = input.type === "hourly" || input.type === "daily"
  const road = input.roadKm != null && Number.isFinite(input.roadKm) && input.roadKm > 0
  const distanceKm = road ? Math.round(input.roadKm! * 10) / 10 : pointKm(input.pickup, input.dropoff, input.roadFactor ?? DEFAULT_ROAD_FACTOR)
  if (distanceKm < MIN_RIDE_KM && !hire) throw new FareError("Choose different pickup and drop-off places")
  const base = { distanceKm, planName: plan.name, pickupPlace: nearestPlace(input.pickup), dropoffPlace: nearestPlace(input.dropoff), distanceSource: (road ? "road" : "estimated") as DistanceSource }
  switch (input.type) {
    case "private":
      return { ...base, fare: distanceFare(distanceKm, plan), rule: "distance" }
    case "shared_commute":
      return { ...base, fare: sharedSeatFare(distanceKm, plan), rule: "shared_seat" }
    case "airport": {
      const other = nearAirport(input.pickup) ? input.dropoff : nearAirport(input.dropoff) ? input.pickup : undefined
      if (!other) throw new FareError("Airport transfers must start or end at Kigali International Airport")
      const zonePlace = nearestPlace(other)
      const zone = config.airportZones.find((item) => item.placeId === zonePlace)
      if (zone?.price != null && straightKm(placeLngLat(zonePlace), other) <= AIRPORT_ZONE_RADIUS_KM) return { ...base, fare: zone.price, rule: "airport_zone" }
      return { ...base, fare: distanceFare(distanceKm, airportRates(plan, config)), rule: "airport_fallback" }
    }
    case "hourly":
    case "daily": {
      const quantity = input.hireQuantity ?? 1
      if (!Number.isInteger(quantity) || quantity < 1) throw new FareError("Hire length must be a whole number of hours or days")
      const rate = input.type === "hourly" ? input.firm?.hourlyRate : input.firm?.dailyRate
      if (rate == null) throw new FareError(`This firm has no ${input.type} rate`)
      return { ...base, fare: rate * quantity, rule: input.type }
    }
  }
}

/** Step 13: the tariff before anyone sets it (the database row starts the same). */
export const EMPTY_TARIFF: Tariff = { name: "", waitingFreeMinutes: 15, waitingBlockMinutes: 15, waitingBlockRwf: 0 }

/** Step 13: the same checks as public.set_tariff. Returns the tariff as stored. */
export function checkTariff(input: Tariff, today: string): Tariff {
  const name = (input.name ?? "").trim().slice(0, 160)
  if (name.length < 3) throw new Error("Give the tariff its name as RURA wrote it")
  if ((input.airportFirstKm == null) !== (input.airportPerKm == null)) throw new Error("Set both airport prices, or neither")
  if (input.decidedOn && !/^\d{4}-\d{2}-\d{2}$/.test(input.decidedOn)) throw new Error("Enter the tariff date")
  if (input.decidedOn && input.decidedOn > today) throw new Error("The tariff date can't be in the future")
  const whole = (value: number | undefined, min: number, max: number) => value == null || (Number.isInteger(value) && value >= min && value <= max)
  if (!whole(input.airportFirstKm, 0, 1_000_000) || !whole(input.airportPerKm, 0, 1_000_000) || !whole(input.waitingBlockRwf, 0, 1_000_000)) throw new Error("Prices are whole Rwf amounts")
  if (!whole(input.waitingFreeMinutes, 0, 120)) throw new Error("Free waiting is 0 to 120 minutes")
  if (!whole(input.waitingBlockMinutes, 1, 60)) throw new Error("A waiting block is 1 to 60 minutes")
  return {
    name,
    ...(input.decidedOn ? { decidedOn: input.decidedOn } : {}),
    ...(input.airportFirstKm != null ? { airportFirstKm: input.airportFirstKm, airportPerKm: input.airportPerKm } : {}),
    waitingFreeMinutes: input.waitingFreeMinutes,
    waitingBlockMinutes: input.waitingBlockMinutes,
    waitingBlockRwf: input.waitingBlockRwf,
  }
}

/** Step 13: the tariff's airport prices when both are set, else the plan's (public.fare_quote_at). */
export function airportRates(plan: Pick<PricingPlan, "firstKm" | "perKm">, config: Pick<PricingConfig, "tariff">) {
  const tariff = config.tariff
  if (tariff?.airportFirstKm != null && tariff.airportPerKm != null) return { firstKm: tariff.airportFirstKm, perKm: tariff.airportPerKm }
  return plan
}

/** Step 13: the waiting charge in the tariff's rule: free minutes, then a price for each started block. */
export function waitingCharge(minutes: number, tariff: Pick<Tariff, "waitingFreeMinutes" | "waitingBlockMinutes" | "waitingBlockRwf">) {
  const over = Math.max(0, Math.ceil(minutes) - tariff.waitingFreeMinutes)
  if (over === 0 || tariff.waitingBlockMinutes <= 0) return 0
  return Math.ceil(over / tariff.waitingBlockMinutes) * tariff.waitingBlockRwf
}

/** How a fare is split between the firm and Flyt Ltd's platform fee. */
export function fareSplit(fare: number, feePercent: number) {
  const platformFee = Math.round((fare * feePercent) / 100)
  return { fare, platformFee, firmKeeps: fare - platformFee }
}

/** Firms that can run a ride type: active firms, and for hire only firms that set that rate. */
export function firmsOffering<T extends Pick<Firm, "status" | "hourlyRate" | "dailyRate">>(type: TripType, firms: T[]) {
  return firms.filter((firm) => {
    if (firm.status !== "active") return false
    if (type === "hourly") return firm.hourlyRate != null
    if (type === "daily") return firm.dailyRate != null
    return true
  })
}

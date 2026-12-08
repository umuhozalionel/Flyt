import { readFileSync } from "node:fs"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { __resetMockStore, mockSource as api } from "@/lib/data/mock"
import { pickupEtas } from "@/lib/eta"
import { addressText, nearName, resetGeocodeCache, reverseGeocode } from "@/lib/geocode"
import { driverKmToPickup, driverKmToPoint, pointKm } from "@/lib/gps"
import { tripCarPosition, tripEnd, type LngLat } from "@/lib/map"
import { tripPlaceLabel } from "@/lib/places"
import { distanceFare, quoteFareAt, touchesAirport } from "@/lib/pricing"
import { buildTestData } from "./fixtures/test-data"
import { inRwanda, RWANDA_RINGS } from "@/lib/rwanda-border"
import type { DriverPosition } from "@/lib/types"

// Step 4: pickup and drop-off anywhere in Rwanda, at the exact point picked.

const seed = buildTestData()
const plan = seed.pricing.plans.find((item) => item.isActive)!
const kimihurura: LngLat = [30.092, -1.953]
const gisozi: LngLat = [30.07, -1.92]
const airportGate: LngLat = [30.1385, -1.9672]

beforeEach(() => {
  __resetMockStore(buildTestData())
  resetGeocodeCache()
})

describe("Rwanda border", () => {
  const inside: Record<string, LngLat> = {
    Kigali: [30.0619, -1.9441], Musanze: [29.6344, -1.4996], Rubavu: [29.2564, -1.702], Rusizi: [28.9075, -2.4846],
    Huye: [29.7394, -2.5967], Nyagatare: [30.3269, -1.2978], "Rusumo (Rwanda side)": [30.78, -2.38], "Nkombo island": [28.98, -2.43],
  }
  const outside: Record<string, LngLat> = {
    "Goma (DRC)": [29.2228, -1.6792], "Bukavu (DRC)": [28.8608, -2.5083], "Kisoro (Uganda)": [29.685, -1.2856], "Kabale (Uganda)": [29.9833, -1.25],
    "Kirundo (Burundi)": [30.0959, -2.5847], Bujumbura: [29.36, -3.38], "Ngara (Tanzania)": [30.65, -2.47], Paris: [2.35, 48.85],
  }
  test.each(Object.entries(inside))("%s is inside", (_name, point) => expect(inRwanda(point)).toBe(true))
  test.each(Object.entries(outside))("%s is outside", (_name, point) => expect(inRwanda(point)).toBe(false))
  test("not a number is outside", () => expect(inRwanda([Number.NaN, -1.9])).toBe(false))

  test("the database has the same points as the app", () => {
    const sql = readFileSync("supabase/migrations/20261207000300_points_in_rwanda.sql", "utf8")
    const pts = sql.match(/pts constant double precision\[\] := '\{([^}]*)\}'/)![1].split(",").map(Number)
    const lens = sql.match(/lens constant integer\[\] := '\{([^}]*)\}'/)![1].split(",").map(Number)
    expect(lens).toEqual(RWANDA_RINGS.map((ring) => ring.length))
    expect(pts).toEqual(RWANDA_RINGS.flat().flat())
  })
})

describe("fares between points", () => {
  test("straight km x road factor, to one decimal, then the plan's prices", () => {
    const km = pointKm(kimihurura, gisozi, 1.3)
    expect(km).toBe(5.7)
    const quote = quoteFareAt({ type: "private", pickup: kimihurura, dropoff: gisozi, roadFactor: 1.3 }, seed.pricing)
    expect(quote).toMatchObject({ distanceKm: 5.7, rule: "distance", pickupPlace: "kimihurura", dropoffPlace: "gisozi" })
    // First km, then 4.7 km at the per-km price (worked by hand).
    expect(quote.fare).toBe(Math.round(plan.firstKm + 4.7 * plan.perKm))
    expect(quoteFareAt({ type: "private", pickup: kimihurura, dropoff: gisozi, roadFactor: 1.5 }, seed.pricing).distanceKm).toBe(pointKm(kimihurura, gisozi, 1.5))
  })

  test("a fare ending in exactly .5 rounds up, as in Postgres", () => {
    expect(distanceFare(1.1, { firstKm: 1000, perKm: 405 })).toBe(1041)
    expect(distanceFare(5.7, { firstKm: 1200, perKm: 650 })).toBe(1200 + 3055)
  })

  test("outside Rwanda, or the same point, is refused", () => {
    expect(() => quoteFareAt({ type: "private", pickup: [29.2228, -1.6792], dropoff: gisozi }, seed.pricing)).toThrow("Flyt works only inside Rwanda")
    expect(() => quoteFareAt({ type: "private", pickup: gisozi, dropoff: [gisozi[0] + 0.0005, gisozi[1]] }, seed.pricing)).toThrow("different pickup")
    // Hire can start and end at the same spot.
    const firm = seed.firms.find((item) => item.hourlyRate != null)!
    expect(quoteFareAt({ type: "hourly", pickup: gisozi, dropoff: gisozi, hireQuantity: 2, firm }, seed.pricing).fare).toBe(firm.hourlyRate! * 2)
  })

  test("airport: one end within 1.5 km of the airport; zone price only within 3 km of the zone", () => {
    expect(touchesAirport(airportGate, kimihurura)).toBe(true)
    expect(touchesAirport([30.16, -1.97], kimihurura)).toBe(false)
    expect(() => quoteFareAt({ type: "airport", pickup: gisozi, dropoff: kimihurura }, seed.pricing)).toThrow("Airport transfers")
    const kicukiroZone = seed.pricing.airportZones.find((zone) => zone.placeId === "kicukiro")!.price
    expect(quoteFareAt({ type: "airport", pickup: airportGate, dropoff: [30.105, -1.972] }, seed.pricing)).toMatchObject({ rule: "airport_zone", fare: kicukiroZone })
    expect(quoteFareAt({ type: "airport", pickup: airportGate, dropoff: [30.1044, -1.999] }, seed.pricing).rule).toBe("airport_fallback")
  })

  test("a long trip across Rwanda", () => {
    const quote = quoteFareAt({ type: "private", pickup: [29.6344, -1.4996], dropoff: [30.0619, -1.9441] }, seed.pricing)
    expect(quote.distanceKm).toBe(89.1)
    expect(quote.dropoffPlace).toBe("city-centre")
  })
})

describe("drivers and picked points", () => {
  const now = Date.parse("2026-12-07T10:00:00Z")
  test("from GPS when fresh, else from the zone's place", () => {
    const driver = { id: "d1", zone: "remera" }
    const positions: DriverPosition[] = [{ driverId: "d1", lat: -1.953, lng: 30.092, at: new Date(now - 5000).toISOString() }]
    expect(driverKmToPoint(driver, gisozi, { positions, now })).toEqual({ km: 5.7, live: true })
    expect(driverKmToPoint(driver, gisozi, { now })).toEqual({ km: pointKm([30.1127, -1.9578], gisozi), live: false })
    // Trips booked before Step 4 still use the place table.
    expect(driverKmToPickup(driver, { pickup: "kcc" }, { now })).toEqual({ km: 3, live: false })
    expect(driverKmToPickup(driver, { pickup: "kcc", pickupAt: { lat: gisozi[1], lng: gisozi[0] } }, { positions, now }).km).toBe(5.7)
  })

  test("pickup times for a point; none outside Rwanda", async () => {
    const [drivers, cars, firms] = await Promise.all([api.getDrivers(), api.getCars(), api.getFirms()])
    const etas = pickupEtas(kimihurura, ["private"], drivers, cars, firms)
    expect(Object.keys(etas)).toEqual(drivers.some((driver) => driver.status === "online") ? ["private"] : [])
    expect(pickupEtas([29.2228, -1.6792], ["private"], drivers, cars, firms)).toEqual({})
  })
})

describe("booking a picked point (local data)", () => {
  test("the trip keeps the points, their addresses, the nearest places and the fare from the server rules", async () => {
    const trip = await api.createBooking({
      riderId: "rider-20", pickup: "kcc", dropoff: "kcc", type: "private", paymentMethod: "momo",
      pickupAt: { lat: kimihurura[1], lng: kimihurura[0], address: "  KG 7 Ave, Kimihurura  " }, dropoffAt: { lat: gisozi[1], lng: gisozi[0], address: "Near Gisozi" },
    })
    expect(trip).toMatchObject({ pickup: "kimihurura", dropoff: "gisozi", distanceKm: 5.7, pickupAt: { address: "KG 7 Ave, Kimihurura" }, dropoffAt: { address: "Near Gisozi" } })
    expect(trip.fare).toBe(quoteFareAt({ type: "private", pickup: kimihurura, dropoff: gisozi, roadFactor: 1.3 }, (await api.getPricing())).fare)
    expect(tripPlaceLabel(trip, "pickup")).toBe("KG 7 Ave, Kimihurura")
    expect(tripEnd(trip, "dropoff")).toEqual(gisozi)
  })

  test("a point outside Rwanda is refused", async () => {
    await expect(api.createBooking({ riderId: "rider-20", pickup: "kcc", dropoff: "remera", type: "private", paymentMethod: "momo", pickupAt: { lat: -1.6792, lng: 29.2228 }, dropoffAt: { lat: gisozi[1], lng: gisozi[0] } })).rejects.toThrow("only inside Rwanda")
  })

  test("older trips without points still show and draw their places", () => {
    const old = { pickup: "remera", dropoff: "kcc", status: "driver_arrived" as const, distanceKm: 3 }
    expect(tripPlaceLabel(old, "pickup")).toBe("Remera")
    expect(tripCarPosition(old, "kicukiro", 0)).toEqual([30.1127, -1.9578])
  })

  test("driver GPS uses the border: Goma is refused", async () => {
    const online = (await api.getDrivers()).find((driver) => driver.status === "online")!
    await expect(api.reportPosition(online.id, { lat: -1.6792, lng: 29.2228 })).rejects.toThrow("outside Rwanda")
    await api.reportPosition(online.id, { lat: -1.702, lng: 29.2564 })
  })
})

describe("address lookup", () => {
  test("short text from an OpenStreetMap reply", () => {
    expect(addressText({ address: { road: "KG 7 Avenue", house_number: "12", suburb: "Kimihurura", city: "Kigali" } })).toBe("KG 7 Avenue 12, Kimihurura, Kigali")
    expect(addressText({ name: "Kigali Heights", address: { road: "KG 7 Avenue", suburb: "Kimihurura", city: "Kigali" } })).toBe("Kigali Heights, KG 7 Avenue, Kimihurura")
    expect(addressText({ address: {} })).toBeUndefined()
  })

  test("a fallback name nearby, or the nearest town far from Kigali", () => {
    expect(nearName([30.0872, -1.9383])).toBe("Kacyiru")
    expect(nearName([29.63, -1.5])).toBe("Musanze")
  })

  test("one request a second, cached, and undefined when it fails", async () => {
    vi.useFakeTimers()
    try {
      const fetcher = vi.fn(async () => new Response(JSON.stringify({ address: { road: "KN 3 Rd", suburb: "Nyarugenge", city: "Kigali" } })))
      const first = reverseGeocode([30.06, -1.95], fetcher as unknown as typeof fetch)
      const second = reverseGeocode([30.07, -1.95], fetcher as unknown as typeof fetch)
      await vi.advanceTimersByTimeAsync(0)
      expect(fetcher).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1200)
      expect(await first).toBe("KN 3 Rd, Nyarugenge, Kigali")
      expect(await second).toBe("KN 3 Rd, Nyarugenge, Kigali")
      expect(fetcher).toHaveBeenCalledTimes(2)
      expect(await reverseGeocode([30.06, -1.95], fetcher as unknown as typeof fetch)).toBe("KN 3 Rd, Nyarugenge, Kigali")
      expect(fetcher).toHaveBeenCalledTimes(2)
      const failing = vi.fn(async () => new Response("busy", { status: 503 }))
      const failed = reverseGeocode([30.1, -1.96], failing as unknown as typeof fetch)
      await vi.advanceTimersByTimeAsync(1200)
      expect(await failed).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })
})

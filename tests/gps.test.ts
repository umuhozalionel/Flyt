import { beforeEach, describe, expect, test } from "vitest"
import { buildTestData } from "./fixtures/test-data"
import { __resetMockStore, mockSource as api } from "@/lib/data/mock"
import { pickupEtas } from "@/lib/eta"
import { driverKmTo, freshPosition, straightKm } from "@/lib/gps"
import { suggestDrivers } from "@/lib/ops"
import type { DriverPosition } from "@/lib/types"

// Phase 10: live driver GPS. Distances worked out by hand: city centre (-1.9441, 30.0619) to Remera
// (-1.9578, 30.1127) is 5.85 km in a straight line; x 1.3 = 7.6 km, x 1.5 = 8.8 km.

const now = Date.parse("2026-11-20T10:00:00Z")
const at = (secondsAgo: number) => new Date(now - secondsAgo * 1000).toISOString()
const cityCentre = (driverId: string, secondsAgo = 5): DriverPosition => ({ driverId, lat: -1.9441, lng: 30.0619, at: at(secondsAgo) })

beforeEach(() => __resetMockStore(buildTestData()))

describe("GPS distance", () => {
  test("straight line, then times the road factor, to one decimal", () => {
    expect(straightKm([30.0619, -1.9441], [30.1127, -1.9578])).toBeCloseTo(5.85, 2)
    const driver = { id: "d1", zone: "gisozi" }
    expect(driverKmTo(driver, "remera", { positions: [cityCentre("d1")], now })).toEqual({ km: 7.6, live: true })
    expect(driverKmTo(driver, "remera", { positions: [cityCentre("d1")], roadFactor: 1.5, now })).toEqual({ km: 8.8, live: true })
  })

  test("no GPS, or GPS older than 2 minutes: the zone table, as before", () => {
    const driver = { id: "d1", zone: "remera" }
    expect(driverKmTo(driver, "remera", { now })).toEqual({ km: 0, live: false })
    expect(freshPosition("d1", { positions: [cityCentre("d1", 121)], now })).toBeUndefined()
    expect(driverKmTo(driver, "remera", { positions: [cityCentre("d1", 121)], now }).live).toBe(false)
  })

  test("dispatch suggestions and pickup times use GPS when there is one", async () => {
    const [drivers, cars, firms, trips] = await Promise.all([api.getDrivers(), api.getCars(), api.getFirms(), api.getTrips()])
    const trip = { ...trips[0], pickup: "remera", type: "private" as const, status: "requested" as const, driverId: undefined }
    const online = drivers.filter((driver) => driver.status === "online" && driver.approval === "approved")
    const target = online.find((driver) => driver.zone !== "remera")!
    // Put that driver right at the Remera pickup: 0 km, first in the list, marked live.
    const positions: DriverPosition[] = [{ driverId: target.id, lat: -1.9578, lng: 30.1127, at: at(3) }]
    const rows = suggestDrivers(trip, drivers, cars, firms, {}, 3, { positions, roadFactor: 1.3, now })
    expect(rows[0]).toMatchObject({ km: 0, live: true })
    expect(rows[0].driver.id).toBe(target.id)
    const etas = pickupEtas("remera", ["private"], [target], cars, firms, { positions, now })
    // 0 km: 0 minutes driving + 2 to set off.
    expect(etas.private).toBe(2)
  })
})

describe("sharing a position (sample data)", () => {
  test("only while online or on a trip; going offline forgets it", async () => {
    const drivers = await api.getDrivers()
    const offline = drivers.find((driver) => driver.status === "offline")!
    const online = drivers.find((driver) => driver.status === "online" && driver.approval === "approved")!
    await expect(api.reportPosition(offline.id, { lat: -1.95, lng: 30.06 })).rejects.toThrow("Go online")
    await expect(api.reportPosition(online.id, { lat: 48.85, lng: 2.35 })).rejects.toThrow("outside Rwanda")
    await api.reportPosition(online.id, { lat: -1.95, lng: 30.06 })
    expect((await api.getDriverPositions()).map((row) => row.driverId)).toContain(online.id)
    await api.setDriverPresence(online.id, "offline")
    expect((await api.getDriverPositions()).map((row) => row.driverId)).not.toContain(online.id)
  })

  test("on a trip, positions become route points of that trip", async () => {
    const trips = await api.getTrips()
    const trip = trips.find((item) => item.status === "in_progress" && item.driverId)!
    await api.reportPosition(trip.driverId!, { lat: -1.95, lng: 30.08 })
    const route = await api.getTripRoute(trip.id)
    expect(route).toHaveLength(1)
    expect(route[0]).toMatchObject({ tripId: trip.id, lat: -1.95, lng: 30.08 })
  })

  test("the road factor is an Ops setting from 1.0 to 2.0", async () => {
    expect((await api.getSettings()).gpsRoadFactor).toBe(1.3)
    await expect(api.setSetting("gpsRoadFactor", 2.5)).rejects.toThrow("between 1.0 and 2.0")
    expect((await api.setSetting("gpsRoadFactor", 1.4)).gpsRoadFactor).toBe(1.4)
  })
})

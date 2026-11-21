import { beforeEach, describe, expect, test, vi } from "vitest"
import { __reloadMockStore, __resetMockStore, mockSource as api } from "@/lib/data/mock"
import { buildSeed } from "@/lib/mock-data"

// Part 1 (approved 2026-11-21): one trip PIN, made at booking and never re-made, and the accept lock.
// The same rules as supabase/tests/pin_lock_test.sql. Seeded online drivers, by road km to Remera:
// driver-2 (0), driver-4 (5), driver-1 (7).
beforeEach(() => {
  const seed = buildSeed(new Date())
  seed.positions = []
  for (const offer of seed.offers) offer.expiresAt = new Date(Date.now() - 1000).toISOString()
  __resetMockStore(seed)
})
const book = (riderId = "rider-20") => api.createBooking({ riderId, pickup: "remera", dropoff: "kcc", type: "private", paymentMethod: "momo" })
const trip = async (id: string) => (await api.getTrip(id))!
const pending = async (tripId: string) => (await api.getOffers()).find((offer) => offer.tripId === tripId && offer.status === "pending")!
const pin = (tripId: string) => api.getTripPin(tripId)

describe("trip PIN", () => {
  test("made once at booking, and the same after a refresh or app restart", async () => {
    const { id } = await book()
    const first = await pin(id)
    expect(first).toMatch(/^\d{4}$/)
    expect(await pin(id)).toBe(first)
    __reloadMockStore()
    expect(await pin(id)).toBe(first)
    __reloadMockStore()
    expect(await trip(id)).toMatchObject({ status: "assigned", driverId: "driver-2" })
    expect(await pin(id)).toBe(first)
  })

  test("unchanged through decline, expiry, 3 tries to the queue, Ops assign, take-over and reassign", async () => {
    const { id } = await book()
    const first = await pin(id)
    await api.respondOffer((await pending(id)).id, false) // decline: driver-4 is asked
    expect(await trip(id)).toMatchObject({ driverId: "driver-4", autoOfferTries: 2 })
    expect(await pin(id)).toBe(first)

    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.parse((await pending(id)).expiresAt) + 1000) // expiry: driver-1 is asked
    expect(await trip(id)).toMatchObject({ driverId: "driver-1", autoOfferTries: 3 })
    vi.useRealTimers()
    expect(await pin(id)).toBe(first)

    await api.respondOffer((await pending(id)).id, false) // 3 tries: the Ops queue
    expect(await trip(id)).toMatchObject({ status: "requested", autoOfferEnded: "tries" })
    expect(await pin(id)).toBe(first)

    await api.assignDriver(id, "driver-2", "admin-1")
    expect(await pin(id)).toBe(first)
    await api.respondOffer((await pending(id)).id, true)
    await api.reassignDriver(id, "driver-4", "admin-1")
    expect(await trip(id)).toMatchObject({ status: "assigned", driverId: "driver-4" })
    expect(await pin(id)).toBe(first)

    const other = await book("rider-19")
    const otherPin = await pin(other.id)
    await api.stopAutoOffer(other.id) // take-over
    expect(await pin(other.id)).toBe(otherPin)
  })

  test("the \"driver on the way\" notice carries the PIN", async () => {
    const { id } = await book()
    const first = await pin(id)
    await api.respondOffer((await pending(id)).id, true)
    const notice = (await api.getNotifications({ kind: "rider", id: "rider-20" })).find((item) => item.tripId === id && item.type === "driver_assigned")
    expect(notice?.body).toBe(`Grace accepted your ride. Your trip PIN is ${first}.`)
  })
})

describe("accept lock", () => {
  test("once accepted, automatic offers never move the trip; only Ops reassign does", async () => {
    const { id } = await book()
    await api.respondOffer((await pending(id)).id, true)
    expect(await trip(id)).toMatchObject({ status: "driver_arriving", driverId: "driver-2" })
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.now() + 60_000)
    await api.getTrip(id) // runs the expiry sweep and the automatic offers
    vi.useRealTimers()
    expect(await trip(id)).toMatchObject({ status: "driver_arriving", driverId: "driver-2" })
    await api.reassignDriver(id, "driver-4", "admin-1")
    expect((await trip(id)).driverId).toBe("driver-4")
  })

  test("an old offer cannot take the trip back after Ops reassigns it", async () => {
    const { id } = await book()
    const old = await pending(id)
    await api.reassignDriver(id, "driver-1", "admin-1")
    await expect(api.respondOffer(old.id, true)).rejects.toThrow(/expired|another driver/)
    expect((await trip(id)).driverId).toBe("driver-1")
  })
})

import { beforeEach, describe, expect, test, vi } from "vitest"
import { __peekTripPin, __reloadMockStore, __resetMockStore, mockSource as api } from "@/lib/data/mock"
import { buildTestData } from "./fixtures/test-data"

// Part 1 (approved 2026-11-21): one trip PIN, made at booking and never re-made, and the accept lock.
// Step 5 (2026-12-07): the customer reads it only once a driver has accepted, until the trip starts.
// The same rules as supabase/tests/pin_lock_test.sql. Seeded online drivers, by road km to Remera:
// driver-2 (0), driver-4 (5), driver-1 (7).
beforeEach(() => {
  const seed = buildTestData(new Date())
  seed.positions = []
  for (const offer of seed.offers) offer.expiresAt = new Date(Date.now() - 1000).toISOString()
  __resetMockStore(seed)
})
const book = (riderId = "rider-20") => api.createBooking({ riderId, pickup: "remera", dropoff: "kcc", type: "private", paymentMethod: "momo" })
const trip = async (id: string) => (await api.getTrip(id))!
const pending = async (tripId: string) => (await api.getOffers()).find((offer) => offer.tripId === tripId && offer.status === "pending")!
/** What the customer can read. */
const pin = (tripId: string) => api.getTripPin(tripId)
/** The trip's PIN whatever the status (what the driver must enter). */
const peek = (tripId: string) => __peekTripPin(tripId)

describe("trip PIN", () => {
  test("made once at booking, shown only after a driver accepts, and the same after a refresh", async () => {
    const { id } = await book()
    const first = peek(id)
    expect(first).toMatch(/^\d{4}$/)
    expect(await trip(id)).toMatchObject({ status: "assigned", driverId: "driver-2" })
    expect(await pin(id)).toBeUndefined() // the offer is waiting for the driver's answer
    __reloadMockStore()
    expect(peek(id)).toBe(first)
    await api.respondOffer((await pending(id)).id, true)
    expect(await pin(id)).toBe(first) // driver on the way
    __reloadMockStore()
    expect(await pin(id)).toBe(first)
    await api.driverArrived(id)
    expect(await pin(id)).toBe(first) // driver waiting
    await api.startTrip(id, first!)
    expect(await pin(id)).toBeUndefined() // trip started: not needed any more
  })

  test("hidden while searching and on a scheduled ride with no accepted driver", async () => {
    const scheduled = await api.createBooking({ riderId: "rider-20", pickup: "remera", dropoff: "kcc", type: "private", paymentMethod: "momo", scheduledFor: new Date(Date.now() + 3 * 3_600_000).toISOString() })
    expect(scheduled.status).toBe("scheduled")
    expect(await pin(scheduled.id)).toBeUndefined()
    expect(peek(scheduled.id)).toMatch(/^\d{4}$/)
  })

  test("unchanged through decline, expiry, 3 tries to the queue, Ops assign, take-over and reassign", async () => {
    await api.setSetting("autoOfferMaxTries", 3) // Step 6 made it an Ops setting (default 5)
    const { id } = await book()
    const first = peek(id)
    await api.respondOffer((await pending(id)).id, false) // decline: driver-4 is asked
    expect(await trip(id)).toMatchObject({ driverId: "driver-4", autoOfferTries: 2 })
    expect(peek(id)).toBe(first)
    expect(await pin(id)).toBeUndefined()

    vi.useFakeTimers({ toFake: ["Date"] })
    const ends = Date.parse((await pending(id)).expiresAt)
    vi.setSystemTime(ends - 30_000)
    await api.driverSeen("driver-1") // driver-1's app is open (Step 6: only seen drivers get offers)
    vi.setSystemTime(ends + 1000) // expiry: driver-1 is asked
    expect(await trip(id)).toMatchObject({ driverId: "driver-1", autoOfferTries: 3 })
    vi.useRealTimers()
    expect(peek(id)).toBe(first)
    expect(await pin(id)).toBeUndefined()

    await api.respondOffer((await pending(id)).id, false) // 3 tries: the Ops queue
    expect(await trip(id)).toMatchObject({ status: "requested", autoOfferEnded: "tries" })
    expect(peek(id)).toBe(first)
    expect(await pin(id)).toBeUndefined()

    await api.assignDriver(id, "driver-2", "admin-1")
    expect(peek(id)).toBe(first)
    expect(await pin(id)).toBeUndefined()
    await api.respondOffer((await pending(id)).id, true)
    expect(await pin(id)).toBe(first)
    await api.reassignDriver(id, "driver-4", "admin-1")
    expect(await trip(id)).toMatchObject({ status: "assigned", driverId: "driver-4" })
    expect(peek(id)).toBe(first)
    expect(await pin(id)).toBeUndefined()

    const other = await book("rider-19")
    const otherPin = peek(other.id)
    await api.stopAutoOffer(other.id) // take-over
    expect(peek(other.id)).toBe(otherPin)
    // After the reassign, the new driver accepts: the customer sees the same PIN again.
    await api.respondOffer((await pending(id)).id, true)
    expect(await pin(id)).toBe(first)
  })

  test("the \"driver on the way\" notice carries the PIN", async () => {
    const { id } = await book()
    const first = peek(id)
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

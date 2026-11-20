import { beforeEach, describe, expect, test, vi } from "vitest"
import { AUTO_OFFER_TRIES, autoOfferState, pickAutoDriver } from "@/lib/auto-offer"
import { __resetMockStore, mockSource as api } from "@/lib/data/mock"
import { driverEarnings, driverTripLists } from "@/lib/driver"
import { buildSeed } from "@/lib/mock-data"
import type { DriverSuggestion } from "@/lib/ops"
import type { Tip, Trip } from "@/lib/types"

// Automatic offers (approved 2026-11-20), the same rules as supabase/tests/auto_offer_test.sql.
// Seeded online drivers, by road km to Remera: driver-2 (firm-1, 0), driver-4 (firm-1, 5), driver-1 (firm-1, 7, 4.9 stars),
// driver-10 (firm-2, 7, 4.8 stars), driver-8 (firm-2, 8.5).
beforeEach(() => {
  const seed = buildSeed(new Date())
  seed.positions = [] // zone km only, so the order is fixed
  for (const offer of seed.offers) offer.expiresAt = new Date(Date.now() - 1000).toISOString() // the seeded offer has run out
  __resetMockStore(seed)
})
const book = (riderId = "rider-20", extra: Partial<Parameters<typeof api.createBooking>[0]> = {}) => api.createBooking({ riderId, pickup: "remera", dropoff: "kcc", type: "private", paymentMethod: "momo", ...extra })
const trip = async (id: string) => (await api.getTrip(id))!
const pending = async (tripId: string) => (await api.getOffers()).find((offer) => offer.tripId === tripId && offer.status === "pending")

describe("automatic offers", () => {
  test("nearest first, then the next driver on decline and on expiry, then the Ops queue after 3 tries", async () => {
    const { id } = await book()
    expect(await trip(id)).toMatchObject({ status: "assigned", driverId: "driver-2", autoOfferTries: 1 })
    const first = (await pending(id))!
    expect(first.auto).toBe(true)
    expect(Date.parse(first.expiresAt) - Date.parse(first.createdAt)).toBe(20_000)

    await api.respondOffer(first.id, false)
    expect(await trip(id)).toMatchObject({ driverId: "driver-4", autoOfferTries: 2 })
    expect((await api.getDrivers()).find((driver) => driver.id === "driver-2")?.status).toBe("online")

    const second = (await pending(id))!
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.parse(second.expiresAt) + 1000)
    expect(await trip(id)).toMatchObject({ driverId: "driver-1", autoOfferTries: 3 }) // 7 km: 4.9 stars before 4.8
    vi.useRealTimers()

    await api.respondOffer((await pending(id))!.id, false)
    const queued = await trip(id)
    expect(queued).toMatchObject({ status: "requested", autoOfferEnded: "tries" })
    expect(queued.driverId).toBeUndefined()
    const offers = (await api.getOffers()).filter((offer) => offer.tripId === id)
    expect(offers).toHaveLength(AUTO_OFFER_TRIES)
    expect(new Set(offers.map((offer) => offer.driverId)).size).toBe(3) // nobody twice
    expect((await api.getNotifications({ kind: "admin", id: "admin-1" })).some((item) => item.tripId === id && item.title === "Needs a driver")).toBe(true)
  })

  test("scheduled rides go through Dispatch", async () => {
    const scheduled = await book("rider-19", { scheduledFor: new Date(Date.now() + 86_400_000).toISOString() })
    expect((await trip(scheduled.id)).status).toBe("scheduled")
    expect((await api.getOffers()).some((offer) => offer.tripId === scheduled.id)).toBe(false)
  })

  test("switched off for a firm, or for everyone", async () => {
    await api.setFirmAutoOffer("firm-1", false)
    const a = await book("rider-19")
    const driverId = (await trip(a.id)).driverId
    expect((await api.getDrivers()).find((driver) => driver.id === driverId)?.firmId).toBe("firm-2")
    await api.setSetting("autoOfferEnabled", false)
    const b = await book("rider-18")
    expect((await trip(b.id)).status).toBe("requested")
    await api.setSetting("autoOfferEnabled", true)
    await api.getTrips() // like the 5-second job
    expect((await trip(b.id)).status).toBe("assigned")
  })

  test("a person taking over stops automatic offers", async () => {
    const a = await book("rider-19")
    await api.stopAutoOffer(a.id)
    await api.respondOffer((await pending(a.id))!.id, false)
    expect(await trip(a.id)).toMatchObject({ status: "requested", autoOfferEnded: "ops" })
    const b = await book("rider-18")
    await api.respondOffer((await pending(b.id))!.id, false)
    await api.respondOffer((await pending(b.id))!.id, false)
    await api.respondOffer((await pending(b.id))!.id, false)
    expect((await trip(b.id)).autoOfferEnded).toBe("tries")
    await api.assignDriver(b.id, "driver-8")
    expect(await trip(b.id)).toMatchObject({ status: "assigned", driverId: "driver-8" })
  })

  test("a favourite within 2 km of the nearest goes first; heading home elsewhere is skipped", () => {
    const row = (id: string, km: number, extra: Partial<DriverSuggestion> = {}) => ({ driver: { id, rating: 4.5 }, firm: { id: "firm-1" }, car: {}, km, ...extra }) as DriverSuggestion
    expect(pickAutoDriver([row("a", 0), row("b", 2, { favourite: true })], [], "t")?.driver.id).toBe("b")
    expect(pickAutoDriver([row("a", 0), row("b", 2.5, { favourite: true })], [], "t")?.driver.id).toBe("a")
    expect(pickAutoDriver([row("a", 1), row("b", 1, { headingHome: true })], [], "t")?.driver.id).toBe("b")
    expect(pickAutoDriver([row("a", 0), row("b", 1)], [{ id: "o", tripId: "t", driverId: "a", status: "declined", createdAt: "", expiresAt: "" }], "t")?.driver.id).toBe("b")
    expect(pickAutoDriver([row("a", 0, { firm: { id: "f", autoOffer: false } as DriverSuggestion["firm"] })], [], "t")).toBeUndefined()
  })

  test("what Dispatch shows", () => {
    const on = { autoOfferEnabled: true }
    const base = { status: "requested" } as Trip
    expect(autoOfferState(base, on)).toEqual({ kind: "waiting" })
    expect(autoOfferState(base, { autoOfferEnabled: false })).toEqual({ kind: "none" })
    expect(autoOfferState({ ...base, status: "assigned", driverId: "d", autoOfferTries: 2 }, on)).toEqual({ kind: "trying", tries: 2 })
    expect(autoOfferState({ ...base, autoOfferEnded: "tries", autoOfferTries: 3 }, on)).toEqual({ kind: "no_takers" })
    expect(autoOfferState({ ...base, scheduledFor: "2026-12-01T08:00:00Z" }, on)).toEqual({ kind: "none" })
  })
})

describe("driver dashboard", () => {
  const NOW = new Date("2026-11-19T10:00:00Z") // Thursday, 12:00 in Kigali

  test("fares and tips apart, today, this week and this month", () => {
    const trips = [{ id: "t1", driverId: "d", status: "completed", completedAt: "2026-11-19T06:00:00Z", fare: 4200 }] as Trip[]
    const tip = (riderSentAt: string, amount: number, driverId = "d") => ({ id: riderSentAt, tripId: "t1", riderId: "r", driverId, amount, riderSentAt }) as Tip
    const tips = [tip("2026-11-19T07:00:00Z", 1000), tip("2026-11-17T07:00:00Z", 500), tip("2026-11-02T07:00:00Z", 2000), tip("2026-10-30T07:00:00Z", 9999), tip("2026-11-19T07:00:00Z", 777, "other")]
    expect(driverEarnings(trips, "d", NOW, tips)).toEqual({
      today: { trips: 1, fares: 4200, tips: 1000 },
      week: { trips: 1, fares: 4200, tips: 1500 }, // 1,000 + 500
      month: { trips: 1, fares: 4200, tips: 3500 }, // 1,500 + 2,000
    })
  })

  test("Trips tab: incoming offers and scheduled rides, current, past", () => {
    const at = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString()
    const trips = [
      { id: "offer", driverId: "d", status: "assigned", createdAt: at(-0.1) },
      { id: "later", driverId: "d", status: "driver_arriving", scheduledFor: at(20), createdAt: at(-5) },
      { id: "now", driverId: "d", status: "in_progress", createdAt: at(-0.5) },
      { id: "done", driverId: "d", status: "completed", completedAt: at(-2), createdAt: at(-3), updatedAt: at(-2) },
      { id: "cancel", driverId: "d", status: "cancelled_by_rider", cancelledAt: at(-1), createdAt: at(-1.5), updatedAt: at(-1) },
      { id: "theirs", driverId: "x", status: "completed", completedAt: at(-1), createdAt: at(-2), updatedAt: at(-1) },
    ] as Trip[]
    const lists = driverTripLists(trips, "d", ["offer"], NOW.getTime())
    expect(lists.current?.id).toBe("now")
    expect(lists.incoming.map((item) => item.id)).toEqual(["offer", "later"])
    expect(lists.past.map((item) => item.id)).toEqual(["cancel", "done"])
  })

  test("the driver marks a tip received", async () => {
    const seed = buildSeed(new Date())
    seed.tips = [{ id: "tip-x", tripId: "FLT-2400", riderId: "rider-2", driverId: "driver-2", amount: 1500, riderSentAt: new Date().toISOString() }]
    __resetMockStore(seed)
    expect((await api.markTipReceived("tip-x")).driverReceivedAt).toBeDefined()
    await expect(api.markTipReceived("tip-none")).rejects.toThrow("Tip not found")
  })
})

import { beforeEach, describe, expect, test, vi } from "vitest"
import { autoOfferState, countdownText, minutesUnseen, pickAutoDriver, seenRecently } from "@/lib/auto-offer"
import { __resetMockStore, mockSource as api } from "@/lib/data/mock"
import { driverEarnings, driverTripLists } from "@/lib/driver"
import { buildTestData } from "./fixtures/test-data"
import type { DriverSuggestion } from "@/lib/ops"
import type { Tip, Trip } from "@/lib/types"

// Automatic offers (approved 2026-11-20), the same rules as supabase/tests/auto_offer_test.sql.
// Seeded online drivers, by road km to Remera: driver-2 (firm-1, 0), driver-4 (firm-1, 5), driver-1 (firm-1, 7, 4.9 stars),
// driver-10 (firm-2, 7, 4.8 stars), driver-8 (firm-2, 8.5).
beforeEach(() => {
  const seed = buildTestData(new Date())
  seed.positions = [] // zone km only, so the order is fixed
  for (const offer of seed.offers) offer.expiresAt = new Date(Date.now() - 1000).toISOString() // the seeded offer has run out
  __resetMockStore(seed)
})
/** Every open driver app says "I'm here" (the driver app does this every 30 seconds). */
const heartbeat = async () => {
  for (const driver of await api.getDrivers()) if (driver.status !== "offline") await api.driverSeen(driver.id)
}
const book = (riderId = "rider-20", extra: Partial<Parameters<typeof api.createBooking>[0]> = {}) => api.createBooking({ riderId, pickup: "remera", dropoff: "kcc", type: "private", paymentMethod: "momo", ...extra })
const trip = async (id: string) => (await api.getTrip(id))!
const pending = async (tripId: string) => (await api.getOffers()).find((offer) => offer.tripId === tripId && offer.status === "pending")

describe("automatic offers", () => {
  test("nearest first, then the next driver on decline and on expiry, then the Ops queue after the most tries", async () => {
    await api.setSetting("autoOfferMaxTries", 3)
    const { id } = await book()
    expect(await trip(id)).toMatchObject({ status: "assigned", driverId: "driver-2", autoOfferTries: 1 })
    const first = (await pending(id))!
    expect(first.auto).toBe(true)
    expect(Date.parse(first.expiresAt) - Date.parse(first.createdAt)).toBe(160_000) // Step 6: 2:40 by default

    await api.respondOffer(first.id, false)
    expect(await trip(id)).toMatchObject({ driverId: "driver-4", autoOfferTries: 2 })
    expect((await api.getDrivers()).find((driver) => driver.id === "driver-2")?.status).toBe("online")

    const second = (await pending(id))!
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.parse(second.expiresAt) - 30_000)
    await heartbeat() // the other drivers' apps are open
    vi.setSystemTime(Date.parse(second.expiresAt) + 1000)
    expect(await trip(id)).toMatchObject({ driverId: "driver-1", autoOfferTries: 3 }) // 7 km: 4.9 stars before 4.8
    vi.useRealTimers()

    await api.respondOffer((await pending(id))!.id, false)
    const queued = await trip(id)
    expect(queued).toMatchObject({ status: "requested", autoOfferEnded: "tries" })
    expect(queued.driverId).toBeUndefined()
    const offers = (await api.getOffers()).filter((offer) => offer.tripId === id)
    expect(offers).toHaveLength(3)
    expect(new Set(offers.map((offer) => offer.driverId)).size).toBe(3) // nobody twice
    expect((await api.getNotifications({ kind: "admin", id: "admin-1" })).some((item) => item.tripId === id && item.body.includes("after 3 automatic offers"))).toBe(true)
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
    await api.setSetting("autoOfferMaxTries", 3)
    await api.respondOffer((await pending(b.id))!.id, false)
    await api.respondOffer((await pending(b.id))!.id, false)
    await api.respondOffer((await pending(b.id))!.id, false)
    expect((await trip(b.id)).autoOfferEnded).toBe("tries")
    await api.assignDriver(b.id, "driver-8")
    expect(await trip(b.id)).toMatchObject({ status: "assigned", driverId: "driver-8" })
  })

  test("a favourite within 2 km of the nearest goes first; heading home elsewhere is skipped", () => {
    const seen = new Date().toISOString()
    const row = (id: string, km: number, extra: Partial<DriverSuggestion> = {}) => ({ driver: { id, rating: 4.5, lastSeenAt: seen }, firm: { id: "firm-1" }, car: {}, km, ...extra }) as DriverSuggestion
    expect(pickAutoDriver([row("a", 0), row("b", 2, { favourite: true })], [], "t")?.driver.id).toBe("b")
    expect(pickAutoDriver([row("a", 0), row("b", 2.5, { favourite: true })], [], "t")?.driver.id).toBe("a")
    expect(pickAutoDriver([row("a", 1), row("b", 1, { headingHome: true })], [], "t")?.driver.id).toBe("b")
    expect(pickAutoDriver([row("a", 0), row("b", 1)], [{ id: "o", tripId: "t", driverId: "a", status: "declined", createdAt: "", expiresAt: "" }], "t")?.driver.id).toBe("b")
    expect(pickAutoDriver([row("a", 0, { firm: { id: "f", autoOffer: false } as DriverSuggestion["firm"] })], [], "t")).toBeUndefined()
    // Step 6: an app not seen for 2 minutes is skipped.
    const old = new Date(Date.now() - 125_000).toISOString()
    expect(pickAutoDriver([row("a", 0, { driver: { id: "a", rating: 5, lastSeenAt: old } as DriverSuggestion["driver"] }), row("b", 3)], [], "t")?.driver.id).toBe("b")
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

describe("Step 6: offer time, tries, drivers not seen", () => {
  test("the offer time is an Ops setting; the driver's notice says how long", async () => {
    const a = await book()
    const first = (await pending(a.id))!
    expect(Date.parse(first.expiresAt) - Date.parse(first.createdAt)).toBe(160_000)
    expect((await api.getNotifications({ kind: "driver", id: first.driverId })).find((item) => item.type === "offer_new" && item.tripId === a.id)?.body).toBe("You have 2:40 to accept.")
    expect(await api.getOfferEndsAt(a.id)).toBe(first.expiresAt) // the customer's countdown reads the same end time
    await api.setSetting("offerSeconds", 60)
    const b = await book("rider-19")
    const second = (await pending(b.id))!
    expect(Date.parse(second.expiresAt) - Date.parse(second.createdAt)).toBe(60_000)
    await expect(api.setSetting("offerSeconds", 10)).rejects.toThrow("Offer time is 20 to 600 seconds")
    await expect(api.setSetting("autoOfferMaxTries", 0)).rejects.toThrow("Tries are 1 to 20")
    await api.respondOffer(first.id, true)
    expect(await api.getOfferEndsAt(a.id)).toBeUndefined() // accepted: no countdown
  })

  test("default 5 tries: each eligible driver once, nearest first, then the Dispatch queue", async () => {
    const { id } = await book()
    const asked: string[] = []
    for (let i = 0; i < 6; i++) {
      const offer = await pending(id)
      if (!offer) break
      asked.push(offer.driverId)
      await api.respondOffer(offer.id, false)
    }
    expect(new Set(asked).size).toBe(asked.length) // nobody twice
    expect(asked.length).toBeLessThanOrEqual(5)
    expect(asked[0]).toBe("driver-2")
    expect((await trip(id)).status).toBe("requested")
  })

  test("a driver whose app was not seen for 2 minutes gets no automatic offer (Step 1: the offer reaches Beatrice)", async () => {
    // Grace (driver-2, nearest) is "online" but her app is closed; Beatrice (driver-4) has the app open.
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.now() + 3 * 60_000)
    await api.driverSeen("driver-4")
    const { id } = await book()
    expect((await trip(id)).driverId).toBe("driver-4")
    const drivers = await api.getDrivers()
    const grace = drivers.find((driver) => driver.id === "driver-2")!
    expect(grace.status).toBe("online") // the switch is off: she stays online, shown as not seen
    expect(minutesUnseen(grace)).toBe(3)
    expect(seenRecently(drivers.find((driver) => driver.id === "driver-4")!)).toBe(true)
    vi.useRealTimers()
  })

  test("Ops switch on: unseen drivers go offline, written to the audit log; drivers on a trip stay", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.now() + 3 * 60_000)
    await api.driverSeen("driver-4")
    await api.setSetting("offlineWhenUnseen", true)
    await api.getTrips() // the 5-second job
    const drivers = await api.getDrivers()
    expect(drivers.find((driver) => driver.id === "driver-2")?.status).toBe("offline")
    expect(drivers.find((driver) => driver.id === "driver-4")?.status).toBe("online")
    expect(drivers.filter((driver) => driver.status === "on_trip").length).toBeGreaterThan(0)
    const audit = await api.getAuditLog()
    expect(audit.some((row) => row.entity === "drivers" && row.entityId === "driver-2" && JSON.stringify(row.changes).includes("Not seen for 2 minutes"))).toBe(true)
    expect(audit.some((row) => row.entity === "app_settings" && row.entityId === "offlineWhenUnseen")).toBe(true)
    vi.useRealTimers()
  })

  test("going online and GPS count as seen", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.now() + 3 * 60_000)
    await api.setDriverPresence("driver-2", "offline")
    await api.setDriverPresence("driver-2", "online")
    expect(seenRecently((await api.getDrivers()).find((driver) => driver.id === "driver-2")!)).toBe(true)
    vi.useRealTimers()
  })

  test("Ops cancels a searching trip: the customer is told why", async () => {
    const { id } = await book()
    await api.cancelTrip(id, "ops", "Customer called to cancel")
    expect((await trip(id)).cancelledBy).toBe("ops")
    const note = (await api.getNotifications({ kind: "rider", id: "rider-20" })).find((item) => item.tripId === id && item.type === "trip_cancelled_by_ops")
    expect(note?.body).toBe(`Flyt Operations cancelled trip ${id}: Customer called to cancel`)
    expect((await api.getNotifications({ kind: "driver", id: "driver-2" })).find((item) => item.tripId === id && item.type === "trip_cancelled_by_ops")?.body).toBe(`Flyt Operations cancelled trip ${id}.`)
    expect((await api.getEvents()).some((event) => event.tripId === id && event.kind === "trip_status" && event.data.status === "cancelled_by_rider")).toBe(true)
  })

  test("busy areas: only requests this driver could be offered now; the rest say why", async () => {
    await api.setSetting("autoOfferEnabled", false) // requests stay waiting
    await book("rider-19")
    await book("rider-18", { type: "hourly", hireQuantity: 2 })
    const scheduled = await book("rider-17", { scheduledFor: new Date(Date.now() + 30 * 60_000).toISOString() })
    expect(scheduled.status).toBe("scheduled")
    const ops = await api.getBusyAreas()
    expect(ops.find((area) => area.zone === "remera")?.waiting).toBeGreaterThanOrEqual(3)
    await api.setSetting("autoOfferEnabled", true)
    await api.setDriverPreferences("driver-8", { rideTypes: ["private", "airport"] })
    await api.stopAutoOffer((await api.getTrips()).find((item) => item.riderId === "rider-19" && item.status !== "completed")!.id)
    const mine = (await api.getBusyAreas("driver-8")).find((area) => area.zone === "remera")!
    expect(mine.notForYou).toBeGreaterThanOrEqual(2)
    expect(["dispatch_only", "ride_type", "hire_firm"]).toContain(mine.reason)
  })

  test("countdown text", () => {
    expect(countdownText(160)).toBe("2:40")
    expect(countdownText(9)).toBe("0:09")
    expect(countdownText(-3)).toBe("0:00")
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
    const seed = buildTestData(new Date())
    seed.tips = [{ id: "tip-x", tripId: "FLT-2400", riderId: "rider-2", driverId: "driver-2", amount: 1500, riderSentAt: new Date().toISOString() }]
    __resetMockStore(seed)
    expect((await api.markTipReceived("tip-x")).driverReceivedAt).toBeDefined()
    await expect(api.markTipReceived("tip-none")).rejects.toThrow("Tip not found")
  })
})

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { __peekTripPin, __resetMockStore, mockSource as api } from "@/lib/data/mock"
import { carSource, CITY_KMH, currentPauseSeconds, LIVE_FRESH_MS, etaSpeedKmh, liveEta, nextStop, pauseAlertDue, pauseText, pauseTimeline, totalPausedSeconds } from "@/lib/live-trip"
import { tripCarPosition, tripEnd } from "@/lib/map"
import { liveTripFrom } from "@/lib/use-live-trip"
import { buildTestData } from "./fixtures/test-data"
import type { FlytEvent } from "@/lib/types"

// Step 7 (approved 2026-12-07): live trip map with a straight line and an ETA from live speed, and driver pause/resume.
// The same rules as supabase/tests/trip_pause_test.sql.
beforeEach(() => {
  const seed = buildTestData(new Date())
  seed.positions = []
  for (const offer of seed.offers) offer.expiresAt = new Date(Date.now() - 1000).toISOString()
  __resetMockStore(seed)
})
afterEach(() => vi.useRealTimers())

/** Books Remera → KCC and takes it to in progress with driver-2. */
async function started() {
  const booked = await api.createBooking({ riderId: "rider-20", pickup: "remera", dropoff: "kcc", type: "private", paymentMethod: "momo" })
  const offer = (await api.getOffers()).find((item) => item.tripId === booked.id && item.status === "pending")!
  await api.respondOffer(offer.id, true)
  await api.driverArrived(booked.id)
  return api.startTrip(booked.id, __peekTripPin(booked.id)!)
}

describe("live ETA", () => {
  test("heads to the pickup until the trip starts, then the drop-off", () => {
    expect(nextStop("assigned")).toBe("pickup")
    expect(nextStop("driver_arriving")).toBe("pickup")
    expect(nextStop("driver_arrived")).toBe("pickup")
    expect(nextStop("in_progress")).toBe("dropoff")
    expect(nextStop("completed")).toBeUndefined()
    expect(nextStop("requested")).toBeUndefined()
  })

  test("uses live speed while moving, the city average when stopped or unknown, kept between 10 and 60 km/h", () => {
    expect(etaSpeedKmh(undefined)).toBe(CITY_KMH)
    expect(etaSpeedKmh(1)).toBe(CITY_KMH) // standing in traffic
    expect(etaSpeedKmh(10)).toBe(36) // 10 m/s
    expect(etaSpeedKmh(2.5)).toBe(10) // 9 km/h raised to 10
    expect(etaSpeedKmh(30)).toBe(60) // 108 km/h capped
    expect(etaSpeedKmh(Number.NaN)).toBe(CITY_KMH)
  })

  test("road km is straight km x 1.3, minutes from speed, at least 1", () => {
    // 0.01° of latitude ≈ 1.112 km straight → 1.4 road km
    const from: [number, number] = [30.06, -1.95]
    const to: [number, number] = [30.06, -1.94]
    expect(liveEta(from, to, 10)).toEqual({ km: 1.4, minutes: 3 }) // 1.4 / 36 km/h = 2.3 min → 3
    expect(liveEta(from, to)).toEqual({ km: 1.4, minutes: 4 }) // 1.4 / 24 km/h = 3.5 min → 4
    expect(liveEta(from, from)).toEqual({ km: 0, minutes: 1 })
  })
})

describe("pause timer", () => {
  test("text, current and total seconds, alert after 15 minutes in progress only", () => {
    expect(pauseText(0)).toBe("0:00")
    expect(pauseText(252)).toBe("4:12")
    expect(pauseText(3852)).toBe("1:04:12")
    const now = Date.parse("2026-12-08T10:20:00Z")
    const trip = { status: "in_progress" as const, pausedAt: "2026-12-08T10:00:00Z", pausedSeconds: 90 }
    expect(currentPauseSeconds(trip, now)).toBe(1200)
    expect(totalPausedSeconds(trip, now)).toBe(1290)
    expect(totalPausedSeconds({ pausedSeconds: 90 }, now)).toBe(90)
    expect(pauseAlertDue(trip, now)).toBe(true)
    expect(pauseAlertDue(trip, Date.parse("2026-12-08T10:14:00Z"))).toBe(false)
    expect(pauseAlertDue({ ...trip, status: "completed" }, now)).toBe(false)
  })

  test("Ops timeline rows from the events log, oldest first, resume carries the seconds", () => {
    const event = (id: string, kind: FlytEvent["kind"], at: string, data: FlytEvent["data"] = {}): FlytEvent => ({ id, kind, at, tripId: "t", data })
    const rows = pauseTimeline([
      event("3", "trip_resumed", "2026-12-08T10:05:00Z", { seconds: 300 }),
      event("1", "trip_status", "2026-12-08T09:59:00Z"),
      event("2", "trip_paused", "2026-12-08T10:00:00Z"),
    ])
    expect(rows).toEqual([
      { key: "p-2", step: "paused", at: "2026-12-08T10:00:00Z" },
      { key: "r-3", step: "resumed", at: "2026-12-08T10:05:00Z", seconds: 300 },
    ])
  })
})

describe("pause and resume", () => {
  test("only while in progress, adds the seconds, writes events, fare unchanged", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.parse("2026-12-08T08:00:00Z"))
    const trip = await started()
    expect(trip.status).toBe("in_progress")
    const fare = trip.fare

    const paused = await api.pauseTrip(trip.id)
    expect(paused.pausedAt).toBeTruthy()
    await expect(api.pauseTrip(trip.id)).rejects.toThrow(/already paused/)

    vi.setSystemTime(Date.parse("2026-12-08T08:04:12Z"))
    const resumed = await api.resumeTrip(trip.id)
    expect(resumed).toMatchObject({ pausedAt: undefined, pausedSeconds: 252, fare })
    await expect(api.resumeTrip(trip.id)).rejects.toThrow(/not paused/)

    await api.pauseTrip(trip.id)
    vi.setSystemTime(Date.parse("2026-12-08T08:05:12Z"))
    await api.resumeTrip(trip.id)
    expect((await api.getTrip(trip.id))!.pausedSeconds).toBe(312)

    const kinds = (await api.getEvents(trip.id)).filter((event) => event.kind === "trip_paused" || event.kind === "trip_resumed")
    expect(kinds.map((event) => event.kind).sort()).toEqual(["trip_paused", "trip_paused", "trip_resumed", "trip_resumed"])
    expect(kinds.find((event) => event.kind === "trip_resumed" && event.data.seconds === 252)).toBeTruthy()
    expect((await api.getTrip(trip.id))!.fare).toBe(fare)
  })

  test("refused before the trip starts", async () => {
    const booked = await api.createBooking({ riderId: "rider-20", pickup: "remera", dropoff: "kcc", type: "private", paymentMethod: "momo" })
    await expect(api.pauseTrip(booked.id)).rejects.toThrow(/in progress/)
  })

  test("ending a paused trip folds the pause in and logs the resume; fare unchanged", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.parse("2026-12-08T08:00:00Z"))
    const trip = await started()
    await api.pauseTrip(trip.id)
    vi.setSystemTime(Date.parse("2026-12-08T08:02:00Z"))
    const ended = await api.endTrip(trip.id)
    expect(ended).toMatchObject({ status: "completed", pausedAt: undefined, pausedSeconds: 120, fare: trip.fare })
    const resume = (await api.getEvents(trip.id)).find((event) => event.kind === "trip_resumed")
    expect(resume?.data).toMatchObject({ seconds: 120, endedWith: "completed" })
  })

  test("over 15 minutes alerts platform admins and the trip's firm admins once", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.parse("2026-12-08T08:00:00Z"))
    const trip = await started()
    await api.pauseTrip(trip.id)
    const alerts = async (id: string) => (await api.getNotifications({ kind: "admin", id })).filter((item) => item.type === "trip_paused_long" && item.tripId === trip.id)
    vi.setSystemTime(Date.parse("2026-12-08T08:14:00Z"))
    expect(await alerts("admin-1")).toHaveLength(0)
    vi.setSystemTime(Date.parse("2026-12-08T08:16:00Z"))
    expect(await alerts("admin-1")).toHaveLength(1)
    expect(await alerts("admin-1")).toHaveLength(1) // once per pause
    const firmAdmin = trip.firmId === "firm-1" ? "admin-2" : "admin-3"
    const otherFirmAdmin = firmAdmin === "admin-2" ? "admin-3" : "admin-2"
    expect(await alerts(firmAdmin)).toHaveLength(1)
    expect(await alerts(otherFirmAdmin)).toHaveLength(0)
    expect(await alerts("admin-4")).toHaveLength(0) // company admin
  })

  test("the share link shows the pause", async () => {
    const trip = await started()
    const token = await api.createTripShare(trip.id)
    await api.pauseTrip(trip.id)
    const view = await api.getSharedTrip(token)
    expect(view?.pausedAt).toBeTruthy()
    expect(view?.pausedSeconds ?? 0).toBe(0)
  })
})

// Step 19 (2026-12-08): map-first live trip view for the customer and the share link.
describe("live or estimated position", () => {
  const now = Date.parse("2026-12-08T10:00:00Z")
  const ago = (seconds: number) => new Date(now - seconds * 1000).toISOString()
  const base = { status: "in_progress" as const, pickup: "remera", dropoff: "kcc", acceptedAt: ago(900), startedAt: ago(300), distanceKm: 4 }

  test("Live while the GPS is at most 30 seconds old, then Estimated with how old it is", () => {
    expect(carSource(undefined, now)).toEqual({ source: "estimated" })
    expect(carSource({ at: ago(5) }, now)).toEqual({ source: "live", ageSeconds: 5 })
    expect(carSource({ at: ago(30) }, now)).toEqual({ source: "live", ageSeconds: 30 })
    expect(carSource({ at: ago(31) }, now)).toEqual({ source: "estimated", ageSeconds: 31 })
    expect(LIVE_FRESH_MS).toBe(30_000)
  })

  test("draws the car at its GPS position with a line, ETA and km left to the next stop", () => {
    const live = liveTripFrom(base, undefined, { lat: -1.95, lng: 30.08, speedMps: 10, at: ago(4) }, now)
    expect(live).toMatchObject({ source: "live", live: true, stop: "dropoff", car: [30.08, -1.95], toward: tripEnd(base, "dropoff") })
    expect(live.eta).toEqual(liveEta([30.08, -1.95], tripEnd(base, "dropoff"), 10))
  })

  test("GPS lost: keeps the last position (no live speed) and says Estimated", () => {
    const live = liveTripFrom(base, undefined, { lat: -1.95, lng: 30.08, speedMps: 10, at: ago(120) }, now)
    expect(live).toMatchObject({ source: "estimated", live: false, ageSeconds: 120, car: [30.08, -1.95] })
    expect(live.eta).toEqual(liveEta([30.08, -1.95], tripEnd(base, "dropoff"))) // city average, not the old speed
  })

  test("no GPS for 10 minutes: the car is estimated from the trip's timeline, still with an ETA and km left", () => {
    const live = liveTripFrom(base, undefined, { lat: -1.95, lng: 30.08, at: ago(11 * 60) }, now)
    expect(live.source).toBe("estimated")
    expect(live.car).toEqual(tripCarPosition(base, undefined, now))
    expect(live.eta?.km).toBeGreaterThan(0)
  })

  test("before the driver arrives: heads to the pickup; once arrived: no ETA", () => {
    const coming = liveTripFrom({ ...base, status: "driver_arriving", startedAt: undefined }, "kacyiru", { lat: -1.94, lng: 30.09, at: ago(2) }, now)
    expect(coming).toMatchObject({ stop: "pickup", toward: tripEnd(base, "pickup"), source: "live" })
    expect(coming.eta?.minutes).toBeGreaterThan(0)
    const here = liveTripFrom({ ...base, status: "driver_arrived", startedAt: undefined }, "kacyiru", { lat: -1.94, lng: 30.09, at: ago(2) }, now)
    expect(here.eta).toBeUndefined()
    expect(liveTripFrom({ ...base, status: "completed" }, undefined, undefined, now)).toEqual({ source: "estimated", live: false })
  })

  test("the share link gets the trip's km and the last position up to 10 minutes old", async () => {
    const trip = await started()
    const token = await api.createTripShare(trip.id)
    await api.reportPosition("driver-2", { lat: -1.955, lng: 30.1, speed: 8 })
    const fresh = await api.getSharedTrip(token)
    expect(fresh?.distanceKm).toBe(trip.distanceKm)
    expect(fresh?.position).toMatchObject({ lat: -1.955, lng: 30.1 })
    expect(liveTripFrom({ ...fresh!, distanceKm: fresh!.distanceKm ?? 0 }, undefined, fresh!.position, Date.now()).source).toBe("live")
    // Three minutes later: still shown, now as an estimate.
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.now() + 3 * 60_000)
    const old = await api.getSharedTrip(token)
    expect(old?.position).toBeTruthy()
    expect(liveTripFrom({ ...old!, distanceKm: old!.distanceKm ?? 0 }, undefined, old!.position, Date.now()).source).toBe("estimated")
    vi.setSystemTime(Date.now() + 8 * 60_000)
    expect((await api.getSharedTrip(token))?.position).toBeUndefined()
  })
})

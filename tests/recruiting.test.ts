import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { __resetMockStore, mockSource as api, setTestAdmin, setTestCustomer, setTestDriver } from "@/lib/data/mock"
import en from "@/lib/i18n/en"
import { checkRecruitSettings, countsForRecord, DEFAULT_RECRUIT_SETTINGS, driverScore, driverStats, maskedName, type DriverStats } from "@/lib/recruiting"
import type { Incident, Trip } from "@/lib/types"
import { buildTestData } from "./fixtures/test-data"

// Step 21 (approved 2026-12-08, all 8 recommendations): drivers' record and score, "Open to offers", firm admins'
// ranked list, offers to join or rent, moves with notice. Postgres has the same rules (supabase/tests/recruiting_test.sql).

const DAY = 86_400_000
const MOVER = "driver-7" // Imena Mobility Rentals (firm-2)
const KCC_ADMIN = "admin-2" // firm admin, Kigali City Cabs (firm-1)
const IMENA_ADMIN = "admin-3" // firm admin, Imena (firm-2)
const PLATFORM = "admin-1"

/** Completed trips for one driver, one every day going back from now (different customers, rated 5). */
function tripsFor(driverId: string, firmId: string, count: number, template: Trip, now = Date.now()): Trip[] {
  return Array.from({ length: count }, (_, i) => {
    const done = now - (i + 1) * DAY
    return {
      ...template,
      id: `REC-${driverId}-${i}`,
      driverId,
      firmId,
      riderId: `rider-${(i % 15) + 1}`,
      status: "completed",
      distanceKm: 4,
      voidedAt: undefined,
      acceptedAt: new Date(done - 30 * 60_000).toISOString(),
      startedAt: new Date(done - 15 * 60_000).toISOString(),
      completedAt: new Date(done).toISOString(),
      createdAt: new Date(done - 40 * 60_000).toISOString(),
      riderRating: 5,
    }
  })
}

function loadWithRecord(trips = 90) {
  const data = buildTestData(new Date())
  const template = data.trips.find((trip) => trip.status === "completed")!
  data.trips.push(...tripsFor(MOVER, "firm-2", trips, template))
  __resetMockStore(data)
}

async function switchOn() {
  setTestAdmin(PLATFORM)
  await api.updateComplianceItem("rura-driver-moves", { status: "approved", askedOn: "2026-12-01", reference: "RURA/2026/200" })
  await api.setFeatureSwitch("driverRecruiting", true)
}

beforeEach(() => {
  loadWithRecord()
  setTestAdmin(undefined)
  setTestDriver(undefined)
  setTestCustomer(undefined)
})
afterEach(() => vi.useRealTimers())

describe("score", () => {
  const example: DriverStats = { trips: 120, months: 4, offersReceived: 200, offersAccepted: 170, acceptedTrips: 125, completedTrips: 120, driverCancels: 5, ratingSum: 480, ratedTrips: 100, incidents: 0, docsOk: true }

  test("worked example: weights 30/20/15/15/10/10", () => {
    // rating: (480 + 4.5 x 20) / 120 = 4.75 -> 30 x 0.75 = 22.5
    // completion: 120/125 = 0.96 -> 20 x (0.96 - 0.85) / 0.15 = 14.7
    // acceptance: 170/200 = 0.85 -> 15 x 0.7 = 10.5
    // cancellations: 5/125 = 4 per 100 -> 15 x 0.6 = 9
    // experience: 5 x 120/500 + 5 x 4/12 = 1.2 + 1.67 = 2.9
    // safety: 10
    const score = driverScore(example)
    expect(score.adjustedRating).toBe(4.75)
    expect(score.parts).toEqual({ rating: 22.5, completion: 14.7, acceptance: 10.5, cancellations: 9, experience: 2.9, safety: 10 })
    expect(score.score).toBe(69.6)
    expect(score.band).toBe("good")
    expect(score.rating).toBe(4.8)
    expect(score.cancelsPer100).toBe(4)
  })

  test("bands: 85 top, 70 strong, 50 good, below 50 low; under the minimum record: new", () => {
    const best: DriverStats = { ...example, trips: 500, months: 12, offersAccepted: 200, completedTrips: 125, driverCancels: 0, ratingSum: 500, ratedTrips: 100 }
    expect(driverScore(best).band).toBe("top")
    expect(driverScore({ ...example, ratingSum: 490 }).band).toBe("strong")
    expect(driverScore({ ...example, ratingSum: 400, driverCancels: 12, completedTrips: 113, incidents: 2 }).band).toBe("low")
    expect(driverScore({ ...example, trips: 49 }).band).toBe("new")
    expect(driverScore({ ...example, months: 1 }).band).toBe("new")
  })

  test("few ratings don't swing it: one 1-star trip out of 1 keeps the rating near 4.5", () => {
    const score = driverScore({ ...example, ratingSum: 1, ratedTrips: 1 })
    expect(score.adjustedRating).toBe(4.33)
  })

  test("settings: weights add up to 100, limits in range", () => {
    expect(checkRecruitSettings(DEFAULT_RECRUIT_SETTINGS)).toBeUndefined()
    expect(checkRecruitSettings({ ...DEFAULT_RECRUIT_SETTINGS, weights: { ...DEFAULT_RECRUIT_SETTINGS.weights, rating: 31 } })).toMatch("add up to 100")
    expect(checkRecruitSettings({ ...DEFAULT_RECRUIT_SETTINGS, maxOpenOffers: 0 })).toMatch("1 to 100")
    expect(checkRecruitSettings({ ...DEFAULT_RECRUIT_SETTINGS, windowMonths: 30 })).toMatch("1 to 24")
  })
})

describe("what counts", () => {
  const data = buildTestData(new Date())
  const template = data.trips.find((trip) => trip.status === "completed")!
  const driver = data.drivers.find((row) => row.id === MOVER)!

  test("only completed trips of 0.5 km and 3 minutes, never voided ones", () => {
    const [trip] = tripsFor(MOVER, "firm-2", 1, template)
    expect(countsForRecord(trip)).toBe(true)
    expect(countsForRecord({ ...trip, distanceKm: 0.4 })).toBe(false)
    expect(countsForRecord({ ...trip, startedAt: new Date(Date.parse(trip.completedAt!) - 2 * 60_000).toISOString() })).toBe(false)
    expect(countsForRecord({ ...trip, voidedAt: trip.completedAt })).toBe(false)
    expect(countsForRecord({ ...trip, status: "cancelled_by_rider" })).toBe(false)
  })

  test("a customer counts at most 3 times in 30 days; a customer with the driver's own phone never", () => {
    const same = tripsFor(MOVER, "firm-2", 6, template).map((trip) => ({ ...trip, riderId: "rider-1" }))
    expect(driverStats(driver, { trips: same, offers: [], incidents: [], riders: data.riders }).ratedTrips).toBeLessThanOrEqual(4)
    const own = data.riders.map((rider) => (rider.id === "rider-1" ? { ...rider, phone: driver.phone } : rider))
    expect(driverStats(driver, { trips: same, offers: [], incidents: [], riders: own }).ratedTrips).toBe(0)
  })

  test("customer cancellations don't count against the driver; driver cancellations do", () => {
    const trips = tripsFor(MOVER, "firm-2", 10, template)
    trips[0] = { ...trips[0], status: "cancelled_by_rider", completedAt: undefined }
    trips[1] = { ...trips[1], status: "cancelled_by_driver", completedAt: undefined }
    const stats = driverStats(driver, { trips, offers: [], incidents: [], riders: data.riders })
    expect(stats).toMatchObject({ trips: 8, acceptedTrips: 9, completedTrips: 8, driverCancels: 1 })
  })

  test("incidents count only once Flyt confirms them", () => {
    const trips = tripsFor(MOVER, "firm-2", 3, template)
    const incident: Incident = { id: "INC-x", tripId: trips[0].id, type: "safety", description: "x", status: "open", notes: [], createdAt: new Date().toISOString() }
    expect(driverStats(driver, { trips, offers: [], incidents: [incident], riders: data.riders }).incidents).toBe(0)
    expect(driverStats(driver, { trips, offers: [], incidents: [{ ...incident, confirmedAt: new Date().toISOString() }], riders: data.riders }).incidents).toBe(1)
  })

  test("firms see first name and an initial only", () => {
    expect(maskedName("Florence Mukashyaka")).toBe("Florence M.")
    expect(maskedName("Aline")).toBe("Aline")
  })
})

describe("locked until RURA answers", () => {
  test("off at the start: no list, no open to offers; the driver still sees the record", async () => {
    setTestAdmin(KCC_ADMIN)
    await expect(api.getRecruitList()).rejects.toThrow("switched off")
    setTestDriver(MOVER)
    const record = await api.getMyRecord()
    expect(record.recruitingOn).toBe(false)
    expect(record.score.meetsMinimum).toBe(true)
    await expect(api.setOpenToOffers(true, ["join"], [])).rejects.toThrow("switched off")
    expect(en["compliance.feature.driverRecruiting"]).toBeTruthy()
  })
})

describe("open to offers, offers and moves", () => {
  beforeEach(switchOn)

  test("needs the minimum record and valid documents; hidden by default", async () => {
    setTestDriver(MOVER)
    expect((await api.getMyRecord()).open.on).toBe(false)
    loadWithRecord(20)
    await switchOn()
    setTestDriver(MOVER)
    await expect(api.setOpenToOffers(true, ["join"], [])).rejects.toThrow("after 50 trips and 2 months")
  })

  test("firm admins see open drivers from other firms: band and record, no phone, email, firm or exact score", async () => {
    setTestDriver(MOVER)
    await api.setOpenToOffers(true, ["join", "rent"], ["kacyiru"])
    setTestAdmin(KCC_ADMIN)
    const [row] = await api.getRecruitList()
    expect(row).toMatchObject({ driverId: MOVER, band: expect.stringMatching(/top|strong|good/), canOffer: true })
    expect(row.trips).toBeGreaterThanOrEqual(90)
    expect(row.name).toMatch(/^\S+ \S\.$/)
    expect(row.score).toBeUndefined()
    expect(row.firmName).toBeUndefined()
    expect(JSON.stringify(row)).not.toMatch(/\+2507|@flyt\.test/)
    // The driver's own firm never sees them in the list.
    setTestAdmin(IMENA_ADMIN)
    expect(await api.getRecruitList()).toEqual([])
    // Platform admins see the full name, firm and score, read only.
    setTestAdmin(PLATFORM)
    const [full] = await api.getRecruitList()
    expect(full).toMatchObject({ firmName: "Imena Mobility Rentals", score: expect.any(Number), canOffer: false })
  })

  test("offer, accept, approve, 7 days notice, then the driver moves without a car and can't reopen for 90 days", async () => {
    setTestDriver(MOVER)
    await api.setOpenToOffers(true, ["join"], [])
    setTestAdmin(KCC_ADMIN)
    await expect(api.makeRecruitOffer({ driverId: MOVER, kind: "rent", carId: "car-1", weeklyRwf: 50000, startOn: "2030-01-01" })).rejects.toThrow("not looking to rent")
    await api.makeRecruitOffer({ driverId: MOVER, kind: "join", note: "Day shifts in Kacyiru" })
    await expect(api.makeRecruitOffer({ driverId: MOVER, kind: "join" })).rejects.toThrow("already has an open offer")
    const sent = (await api.getRecruitActivity()).offers
    expect(sent[0]).toMatchObject({ status: "open", driverPhone: undefined, driverEmail: undefined })

    setTestDriver(MOVER)
    const mine = await api.getMyRecord()
    expect(mine.offers[0]).toMatchObject({ firmName: "Kigali City Cabs Cooperative", kind: "join", status: "open", note: "Day shifts in Kacyiru" })
    await api.answerRecruitOffer(mine.offers[0].id, true)
    const after = await api.getMyRecord()
    expect(after.open.on).toBe(false)
    expect(after.move).toMatchObject({ status: "pending", toFirm: "Kigali City Cabs Cooperative" })

    setTestAdmin(KCC_ADMIN)
    const activity = await api.getRecruitActivity()
    expect(activity.offers[0]).toMatchObject({ status: "accepted", driverPhone: expect.stringMatching(/^\+2507/) })
    // Only the new firm (or a platform admin) approves.
    setTestAdmin(IMENA_ADMIN)
    await expect(api.decideDriverMove(activity.moves[0].id, true)).rejects.toThrow("No such move")
    setTestAdmin(KCC_ADMIN)
    await api.decideDriverMove(activity.moves[0].id, true)
    const approved = (await api.getRecruitActivity()).moves[0]
    expect(approved.status).toBe("approved")
    expect(Date.parse(approved.noticeUntil) - Date.now()).toBeGreaterThan(6.9 * DAY)
    expect((await api.getDrivers()).find((row) => row.id === MOVER)?.firmId).toBe("firm-2")

    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.now() + 8 * DAY)
    expect((await api.getRecruitActivity()).moves[0].status).toBe("done")
    const moved = (await api.getDrivers()).find((row) => row.id === MOVER)!
    expect(moved).toMatchObject({ firmId: "firm-1", carId: undefined, openToOffers: false })
    expect(Date.parse(moved.openBlockedUntil!) - Date.now()).toBeGreaterThan(89 * DAY)
    setTestDriver(MOVER)
    await expect(api.setOpenToOffers(true, ["join"], [])).rejects.toThrow("moved firm recently")
  })

  test("a decline: the same firm waits 30 days; refusals need a reason; withdraw needs a reason", async () => {
    setTestDriver(MOVER)
    await api.setOpenToOffers(true, ["join"], [])
    setTestAdmin(KCC_ADMIN)
    await api.makeRecruitOffer({ driverId: MOVER, kind: "join" })
    setTestDriver(MOVER)
    await api.answerRecruitOffer((await api.getMyRecord()).offers[0].id, false)
    await expect(api.makeRecruitOffer({ driverId: MOVER, kind: "join" })).rejects.toThrow("30 days")
    expect((await api.getRecruitList())[0]).toMatchObject({ myOffer: "declined", canOffer: false })
    loadWithRecord()
    await switchOn()
    setTestDriver(MOVER)
    await api.setOpenToOffers(true, ["join"], [])
    setTestAdmin(KCC_ADMIN)
    await api.makeRecruitOffer({ driverId: MOVER, kind: "join" })
    const offerId = (await api.getRecruitActivity()).offers[0].id
    await expect(api.withdrawRecruitOffer(offerId, " ")).rejects.toThrow("reason")
    await api.withdrawRecruitOffer(offerId, "Filled the seat")
    expect((await api.getRecruitActivity()).offers[0].status).toBe("withdrawn")
  })

  test("rent offers come only from rental firms, with a car, weekly price and start date", async () => {
    const data = buildTestData(new Date())
    const template = data.trips.find((trip) => trip.status === "completed")!
    data.trips.push(...tripsFor("driver-2", "firm-1", 90, template))
    __resetMockStore(data)
    await switchOn()
    setTestDriver("driver-2")
    await api.setOpenToOffers(true, ["rent"], [])
    setTestAdmin(IMENA_ADMIN)
    await expect(api.makeRecruitOffer({ driverId: "driver-2", kind: "rent", carId: "car-1", weeklyRwf: 60000, startOn: "2030-01-01" })).rejects.toThrow("Choose one of your cars")
    await expect(api.makeRecruitOffer({ driverId: "driver-2", kind: "rent", carId: "car-8" })).rejects.toThrow("weekly price")
    await api.makeRecruitOffer({ driverId: "driver-2", kind: "rent", carId: "car-8", weeklyRwf: 60000, depositRwf: 100000, startOn: "2030-01-01" })
    setTestDriver("driver-2")
    expect((await api.getMyRecord()).offers[0]).toMatchObject({ kind: "rent", weeklyRwf: 60000, depositRwf: 100000, car: expect.any(String) })
    setTestAdmin(KCC_ADMIN)
    await expect(api.makeRecruitOffer({ driverId: "driver-2", kind: "join" })).rejects.toThrow("already drives for your firm")
  })

  test("confirming an incident needs a reason and lowers the safety part", async () => {
    setTestDriver(MOVER)
    const before = (await api.getMyRecord()).score.parts.safety
    const trip = (await api.getTrips()).find((row) => row.driverId === MOVER && row.id.startsWith("REC-"))!
    const incident = await api.reportIncident({ type: "safety", tripId: trip.id, reportedBy: "rider", description: "Phone while driving" })
    await expect(api.confirmIncident(incident.id, "")).rejects.toThrow("reason")
    await api.confirmIncident(incident.id, "Customer video checked")
    await expect(api.confirmIncident(incident.id, "again")).rejects.toThrow("already confirmed")
    expect((await api.getMyRecord()).score.parts.safety).toBe(before / 2)
  })
})

describe("plain customers see nothing about companies", () => {
  test("a customer with no company gets no company; a linked customer gets only theirs", async () => {
    const data = buildTestData(new Date())
    const plain = data.riders.find((rider) => !rider.companyId)!
    const linked = data.riders.find((rider) => rider.companyId)!
    __resetMockStore(data)
    setTestCustomer(plain.id)
    expect(await api.getMyCompany()).toBeUndefined()
    setTestCustomer(linked.id)
    expect((await api.getMyCompany())?.id).toBe(linked.companyId)
  })
})

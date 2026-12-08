import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { __resetMockStore, mockSource as api, setTestCustomer } from "@/lib/data/mock"
import { benefitSplit, companyPart, customerPart, keepSplit, kigaliHourAndDay, splitFare } from "@/lib/benefits"
import { companyInvoiceFor } from "@/lib/invoices"
import { buildTestData } from "./fixtures/test-data"
import { receiptVat, vatOf } from "@/lib/tax"
import { kigaliMonth } from "@/lib/time"
import type { CompanyBenefit, Trip, TripType } from "@/lib/types"

// Step 10: company applications, staff groups (benefits), invites, who pays what, seats and VAT.
// The benefit cases are the same table as supabase/tests/companies_commutes_test.sql: app and database agree.

beforeEach(() => {
  const seed = buildTestData(new Date())
  seed.settings = { ...seed.settings, autoOfferEnabled: false }
  __resetMockStore(seed)
})
afterEach(() => setTestCustomer(undefined))

/** A Monday next month at a Kigali hour (plus some days), as in the pgTAP test. */
function monday(hour: number, plusDays = 0) {
  const now = new Date(Date.now() + 2 * 3_600_000)
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
  const isoDay = first.getUTCDay() === 0 ? 7 : first.getUTCDay()
  const day = 1 + ((8 - isoDay) % 7) + plusDays
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), day, hour - 2)).toISOString()
}
const benefit = (over: Partial<CompanyBenefit>): CompanyBenefit => ({ id: "t", companyId: "co-1", name: "t", kind: "full", value: 0, active: true, createdAt: "2026-01-01T00:00:00Z", ...over })

describe("benefit cases (the same table as the database test)", () => {
  const cases: [string, number, Partial<CompanyBenefit>, number, number, TripType, string, number][] = [
    ["full pays the fare", 4321, { kind: "full" }, 0, 0, "private", monday(9), 4321],
    ["50% of 4321 = 2161 (half up)", 4321, { kind: "percent", value: 50 }, 0, 0, "private", monday(9), 2161],
    ["33% of 1000 = 330", 1000, { kind: "percent", value: 33 }, 0, 0, "private", monday(9), 330],
    ["15% of 1010 = 152 (151.5 half up)", 1010, { kind: "percent", value: 15 }, 0, 0, "private", monday(9), 152],
    ["amount above the fare pays the fare", 1500, { kind: "amount", value: 2000 }, 0, 0, "private", monday(9), 1500],
    ["amount below the fare", 5000, { kind: "amount", value: 2000 }, 0, 0, "private", monday(9), 2000],
    ["capped by what is left of the monthly Rwf limit", 4000, { kind: "percent", value: 50, monthlyLimitRwf: 30000 }, 29000, 3, "private", monday(9), 1000],
    ["monthly Rwf limit used up", 4000, { kind: "percent", value: 50, monthlyLimitRwf: 30000 }, 30000, 3, "private", monday(9), 0],
    ["monthly ride limit used up", 4000, { monthlyLimitTrips: 20 }, 0, 20, "private", monday(9), 0],
    ["one ride left", 4000, { monthlyLimitTrips: 20 }, 0, 19, "private", monday(9), 4000],
    ["ride type not covered", 4000, { rideTypes: ["airport"] }, 0, 0, "private", monday(9), 0],
    ["ride type covered", 4000, { rideTypes: ["airport"] }, 0, 0, "airport", monday(9), 4000],
    ["outside the hours (22:00)", 4000, { hoursFrom: 6, hoursTo: 21 }, 0, 0, "private", monday(22), 0],
    ["from hour is included (06:00)", 4000, { hoursFrom: 6, hoursTo: 21 }, 0, 0, "private", monday(6), 4000],
    ["Saturday not covered", 4000, { days: [1, 2, 3, 4, 5] }, 0, 0, "private", monday(10, 5), 0],
    ["group switched off", 4000, { active: false }, 0, 0, "private", monday(9), 0],
    ["fare 0", 0, { kind: "full" }, 0, 0, "private", monday(9), 0],
  ]
  for (const [name, fare, over, usedRwf, usedTrips, type, at, expected] of cases) {
    test(name, () => expect(benefitSplit(fare, benefit(over), usedRwf, usedTrips, type, at)).toBe(expected))
  }
  test("Kigali hours and days", () => {
    expect(kigaliHourAndDay(monday(9))).toEqual({ hour: 9, day: 1 })
    expect(kigaliHourAndDay(monday(10, 5))).toEqual({ hour: 10, day: 6 })
    expect(kigaliHourAndDay("2026-12-12T22:30:00Z")).toEqual({ hour: 0, day: 7 }) // Saturday 22:30 UTC = Sunday 00:30 Kigali
  })
})

describe("who pays what", () => {
  const base = { type: "private" as TripType, at: monday(9), rider: { id: "rider-2", companyId: "co-1", benefitId: "ben-1" }, company: { id: "co-1", status: "active" as const }, trips: [] as Trip[] }
  const groups = [benefit({ id: "ben-1", kind: "percent", value: 50, monthlyLimitRwf: 30000 }), benefit({ id: "ben-2", kind: "full" })]
  test("a share: the customer pays the rest by MoMo; company account is refused", () => {
    expect(splitFare({ ...base, fare: 2625, paymentMethod: "momo", benefits: groups })).toEqual({ companyPays: 1313, customerPays: 1312, companyId: "co-1", paymentMethod: "momo", paymentStatus: "pending" })
    expect(() => splitFare({ ...base, fare: 2625, paymentMethod: "company_account", benefits: groups })).toThrow("Your company pays Rwf 1313 of this ride")
  })
  test("full: billed to the company whatever way they picked", () => {
    expect(splitFare({ ...base, rider: { ...base.rider, benefitId: "ben-2" }, fare: 2625, paymentMethod: "airtel", benefits: groups })).toMatchObject({ companyPays: 2625, customerPays: 0, paymentMethod: "company_account", paymentStatus: "billed_to_company" })
  })
  test("no group: the person gets the company's first active group; no groups at all: company account pays in full", () => {
    expect(splitFare({ ...base, rider: { ...base.rider, benefitId: undefined }, fare: 1000, paymentMethod: "momo", benefits: groups }).companyPays).toBe(500)
    expect(splitFare({ ...base, fare: 1000, paymentMethod: "company_account", benefits: [] })).toMatchObject({ companyPays: 1000, paymentMethod: "company_account" })
    expect(splitFare({ ...base, fare: 1000, paymentMethod: "momo", benefits: [] })).toMatchObject({ companyPays: 0, customerPays: 1000, companyId: undefined })
  })
  test("this month's company spending counts against the limit", () => {
    const used = [{ id: "x", riderId: "rider-2", companyId: "co-1", companyPays: 29500, fare: 29500, status: "completed", createdAt: monday(8), paymentMethod: "company_account" } as Trip]
    expect(splitFare({ ...base, fare: 4000, paymentMethod: "momo", benefits: groups, trips: used }).companyPays).toBe(500)
  })
  test("a suspended company pays nothing and its account cannot be used", () => {
    const suspended = { ...base, company: { id: "co-1", status: "suspended" as const } }
    expect(splitFare({ ...suspended, fare: 1000, paymentMethod: "momo", benefits: groups }).companyPays).toBe(0)
    expect(() => splitFare({ ...suspended, fare: 1000, paymentMethod: "company_account", benefits: groups })).toThrow("not active")
  })
  test("commute seats: company route paid by the company, public route by the customer (only while open)", () => {
    expect(splitFare({ ...base, type: "shared_commute", fare: 1400, paymentMethod: "momo", benefits: groups }).companyPays).toBe(1400)
    expect(splitFare({ ...base, type: "shared_commute", fare: 1400, paymentMethod: "company_account", benefits: groups, publicRoute: true, publicRidesOn: true })).toMatchObject({ companyPays: 0, paymentMethod: "momo" })
    expect(() => splitFare({ ...base, type: "shared_commute", fare: 1400, paymentMethod: "momo", benefits: groups, publicRoute: true })).toThrow("not open yet")
  })
  test("a corrected or voided fare keeps the split, and both parts always add up", () => {
    expect(keepSplit({ fare: 2625, companyPays: 1313, customerPays: 1312, paymentMethod: "momo" }, 2525)).toEqual({ companyPays: 1313, customerPays: 1212 })
    expect(keepSplit({ fare: 2625, companyPays: 1313, customerPays: 1312, paymentMethod: "momo" }, 1000)).toEqual({ companyPays: 1000, customerPays: 0 })
    expect(keepSplit({ fare: 2625, companyPays: 2625, customerPays: 0, paymentMethod: "company_account" }, 3000)).toEqual({ companyPays: 3000, customerPays: 0 })
    expect(keepSplit({ fare: 2625, companyPays: 2625, customerPays: 0, paymentMethod: "company_account" }, 0)).toEqual({ companyPays: 0, customerPays: 0 })
  })
  test("older trips with no split: company account = the company pays it all", () => {
    expect(companyPart({ fare: 1400, paymentMethod: "company_account" })).toBe(1400)
    expect(customerPart({ fare: 1400, paymentMethod: "momo" })).toBe(1400)
  })
})

describe("VAT", () => {
  test("VAT inside a fare, to the nearest Rwf", () => {
    expect(vatOf(11800, 18)).toBe(1800)
    expect(vatOf(2625, 18)).toBe(400) // 2625 × 18 / 118 = 400.42
    expect(vatOf(1000, 18)).toBe(153) // 152.54
    expect(vatOf(1000, 0)).toBe(0)
  })
  test("shown only for VAT-registered firms while fares include VAT", () => {
    expect(receiptVat(11800, { vatRate: 18, vatIncluded: true }, true, true)).toEqual({ rate: 18, amount: 1800 })
    expect(receiptVat(11800, { vatRate: 18, vatIncluded: true }, true, false)).toBeUndefined() // Step 20: VAT lines locked
    expect(receiptVat(11800, { vatRate: 18, vatIncluded: true }, false, true)).toBeUndefined()
    expect(receiptVat(11800, { vatRate: 18, vatIncluded: false }, true, true)).toBeUndefined()
  })
})

describe("invoices and receipts add up", () => {
  test("a company invoice shows only the company part; receipt parts add up to the fare", () => {
    const period = kigaliMonth(monday(9))
    const trip = { id: "T1", riderId: "rider-2", companyId: "co-1", firmId: "firm-1", fare: 2625, companyPays: 1313, customerPays: 1312, platformFee: 315, status: "completed", completedAt: monday(9), paymentMethod: "momo", type: "private", createdAt: monday(8) } as Trip
    const own = { ...trip, id: "T2", companyId: undefined, companyPays: 0, customerPays: 2625 } as Trip
    const invoice = companyInvoiceFor("co-1", [trip, own], period)
    expect(invoice.lines).toEqual([{ tripId: "T1", fare: 1313, fee: 315 }])
    expect(invoice.total).toBe(1313)
    expect(companyPart(trip) + customerPart(trip)).toBe(trip.fare)
  })
  test("a company part changed after the invoice was sent goes on the next invoice", () => {
    const sent = { id: "CI-1", period: "2026-11", status: "sent" as const, lines: [{ tripId: "T1", fare: 1313, fee: 315 }], adjustments: [] }
    const trip = { id: "T1", riderId: "rider-2", companyId: "co-1", firmId: "firm-1", fare: 1000, companyPays: 1000, customerPays: 0, platformFee: 120, status: "completed", completedAt: "2026-11-20T08:00:00Z", paymentMethod: "momo", type: "private", createdAt: "2026-11-20T07:00:00Z", corrections: [{ fare: 1000, reason: "Wrong drop-off" }] } as unknown as Trip
    expect(companyInvoiceFor("co-1", [trip], "2026-12", [sent]).adjustments).toEqual([{ tripId: "T1", fromPeriod: "2026-11", fare: -313, fee: 0, reason: "Wrong drop-off" }])
  })
})

describe("applications, invites, seats (local data, the same rules as the database)", () => {
  const application = { name: "Kigali Bakers", tin: "123 456 789", contactName: "Ann Uwera", contactEmail: "Ann@Bakers.rw", phone: "0788 111 222", staffCount: 10, consent: true }
  test("apply, then approve (the contact becomes company admin) or reject with a reason", async () => {
    await expect(api.applyCompany({ ...application, tin: "12345" })).rejects.toThrow("9 digits")
    await expect(api.applyCompany({ ...application, consent: false })).rejects.toThrow("Accept the Terms")
    await expect(api.applyCompany({ ...application, name: "Akagera Group" })).rejects.toThrow("already applied or is on Flyt")
    const id = await api.applyCompany(application)
    expect((await api.getCompanies()).find((company) => company.id === id)).toMatchObject({ status: "applied", tin: "123456789", contactEmail: "ann@bakers.rw" })
    await expect(api.decideCompany("co-5", false, " ")).rejects.toThrow("reason")
    expect((await api.decideCompany("co-5", false, "TIN does not match RRA")).status).toBe("rejected")
    await expect(api.decideCompany("co-5", true)).rejects.toThrow("not waiting")
    expect((await api.decideCompany(id, true)).status).toBe("active")
    expect((await api.getAdmins()).find((admin) => admin.companyId === id)).toMatchObject({ role: "company_admin", email: "ann@bakers.rw" })
  })
  test("only an approved, active company invites; invites skip staff and open invites", async () => {
    await expect(api.inviteStaff("co-5", ["a@b.rw"])).rejects.toThrow("approved, active")
    await api.setCompanySuspended("co-2", true, "Unpaid invoice")
    await expect(api.inviteStaff("co-2", ["a@b.rw"])).rejects.toThrow("approved, active")
    await expect(api.saveBenefit({ companyId: "co-2", name: "All", kind: "full", value: 0 })).rejects.toThrow("approved, active")
    await expect(api.addStaff("co-1", { name: "X", phone: "0788 999 111" })).rejects.toThrow("Invite staff by email")
    expect(await api.inviteStaff("co-1", ["rider-21@flyt.test", " Rider-21@flyt.test ", "rider-2@flyt.test", "rider-20@flyt.test"], "ben-1")).toBe(1)
    await expect(api.inviteStaff("co-1", ["not an email"])).rejects.toThrow("Not an email address")
  })
  test("an invite is accepted once, only by its own email; a linked customer leaves first", async () => {
    await api.inviteStaff("co-1", ["rider-21@flyt.test"], "ben-1")
    const invite = (await api.getInvites()).find((item) => item.email === "rider-21@flyt.test")!
    setTestCustomer("rider-22")
    await expect(api.acceptInvite(invite.id)).rejects.toThrow("Invite not found")
    setTestCustomer("rider-21")
    expect(await api.acceptInvite(invite.id)).toMatchObject({ companyId: "co-1", benefitId: "ben-1" })
    await expect(api.acceptInvite(invite.id)).rejects.toThrow("no longer open")
    await api.inviteStaff("co-2", ["rider-21@flyt.test"])
    const other = (await api.getInvites()).find((item) => item.email === "rider-21@flyt.test" && item.companyId === "co-2")!
    await expect(api.acceptInvite(other.id)).rejects.toThrow("Leave your current company first")
    expect((await api.leaveCompany()).companyId).toBeUndefined()
    await api.declineInvite(other.id)
    await expect(api.acceptInvite(other.id)).rejects.toThrow("no longer open")
  })
  test("booking fixes the split: All staff pays half, Managers pay it all", async () => {
    const points = { pickupAt: { lat: -1.9578, lng: 30.1127 }, dropoffAt: { lat: -1.9545, lng: 30.093 }, pickup: "remera", dropoff: "kcc" } as const
    const half = await api.createBooking({ riderId: "rider-2", ...points, type: "private", paymentMethod: "momo", scheduledFor: monday(9) })
    expect(half.companyPays).toBe(Math.floor((half.fare * 50 + 50) / 100))
    expect(half.companyPays! + half.customerPays!).toBe(half.fare)
    await expect(api.createBooking({ riderId: "rider-2", ...points, type: "private", paymentMethod: "company_account", scheduledFor: monday(10) })).rejects.toThrow("Pick MoMo or Airtel")
    const full = await api.createBooking({ riderId: "rider-1", ...points, type: "private", paymentMethod: "momo", scheduledFor: monday(9) })
    expect(full).toMatchObject({ companyPays: full.fare, customerPays: 0, paymentMethod: "company_account", paymentStatus: "billed_to_company" })
  })
  test("a full departure is refused; public routes stay hidden while the flag is off", async () => {
    const points = { pickupAt: { lat: -1.9578, lng: 30.1127 }, dropoffAt: { lat: -1.9545, lng: 30.093 }, pickup: "remera", dropoff: "kcc" } as const
    const route = (await api.getCommuteRoutes()).find((item) => item.id === "route-1")!
    await api.saveCommuteRoute({ ...route, seatsPerCar: 2 })
    const at = new Date(Date.parse(monday(7)) + 15 * 60_000).toISOString()
    expect(await api.getSeatsLeft("route-1", at)).toBe(2)
    for (const riderId of ["rider-2", "rider-3"]) await api.createBooking({ riderId, ...points, type: "shared_commute", paymentMethod: "company_account", scheduledFor: at })
    expect(await api.getSeatsLeft("route-1", at)).toBe(0)
    await expect(api.createBooking({ riderId: "rider-1", ...points, type: "shared_commute", paymentMethod: "company_account", scheduledFor: at })).rejects.toThrow("This departure is full")
    await api.saveCommuteRoute({ name: "Public test", stops: ["kicukiro", "city-centre"], departureTimes: ["08:00"], seatsPerCar: 4, riderIds: [], isPublic: true })
    const { getCommuteRoutes } = await import("@/lib/api")
    expect((await getCommuteRoutes()).some((item) => item.isPublic)).toBe(false)
    await expect(api.createBooking({ riderId: "rider-21", pickupAt: { lat: -1.9706, lng: 30.1044 }, dropoffAt: { lat: -1.9441, lng: 30.0619 }, pickup: "kicukiro", dropoff: "city-centre", type: "shared_commute", paymentMethod: "momo", scheduledFor: monday(8) })).rejects.toThrow("No shared route")
  })
  test("VAT settings: rate checked, Flyt Ltd has its own setting", async () => {
    await expect(api.setSetting("vatRate", 60)).rejects.toThrow("0 to 50")
    expect((await api.setSetting("vatRate", 18)).vatRate).toBe(18)
    expect((await api.setFirmVat("flyt-ltd", true)).vatRegistered).toBe(true)
  })
})

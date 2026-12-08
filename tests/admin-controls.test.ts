import { beforeEach, describe, expect, test } from "vitest"
import { __resetMockStore, mockSource as api } from "@/lib/data/mock"
import { describeChanges } from "@/components/ops/audit-screen"
import { buildTestData } from "./fixtures/test-data"
import { fromKigaliInput, kigaliInputValue, kigaliMonth } from "@/lib/time"

// Step 9: platform-admin controls on the local data (the database rules have their own pgTAP test,
// supabase/tests/admin_controls_test.sql, which also checks that firm admins and customers are refused).

beforeEach(() => {
  const seed = buildTestData(new Date())
  seed.settings = { ...seed.settings, autoOfferEnabled: false }
  __resetMockStore(seed)
})

const auditFor = async (entityId: string) => (await api.getAuditLog()).filter((row) => row.entityId === entityId)

describe("archive and restore", () => {
  test("a reason is required, archived records keep their data, and restore brings them back", async () => {
    await expect(api.archiveRecord("place", "kicukiro", " ")).rejects.toThrow("reason")
    await api.archiveRecord("place", "kicukiro", "Merged with Gikondo")
    const archived = (await api.getPlaces()).places.find((place) => place.id === "kicukiro")
    expect(archived).toMatchObject({ archiveReason: "Merged with Gikondo" })
    expect(archived?.archivedAt).toBeTruthy()
    await expect(api.archiveRecord("place", "kicukiro", "again")).rejects.toThrow()
    await api.restoreRecord("place", "kicukiro", "Still used")
    expect((await api.getPlaces()).places.find((place) => place.id === "kicukiro")?.archivedAt).toBeUndefined()
  })

  test("a completed trip, or one with a receipt, is never archived; a cancelled one can be", async () => {
    await expect(api.archiveRecord("trip", "FLT-2401", "tidy up")).rejects.toThrow("never archived")
    await expect(api.archiveRecord("trip", "FLT-2436", "tidy up")).rejects.toThrow("cancelled")
    await api.archiveRecord("trip", "FLT-2404", "Test booking")
    expect((await api.getTrip("FLT-2404"))?.archiveReason).toBe("Test booking")
  })

  test("a driver on a trip, a firm with drivers, Flyt Ltd and an open incident cannot be archived", async () => {
    await expect(api.archiveRecord("driver", "driver-5", "left")).rejects.toThrow("trip going on")
    await expect(api.archiveRecord("firm", "firm-1", "closed")).rejects.toThrow("drivers and cars first")
    await expect(api.archiveRecord("firm", "flyt-ltd", "closed")).rejects.toThrow()
    await expect(api.archiveRecord("incident", "INC-302", "old")).rejects.toThrow("Close the incident")
    await api.archiveRecord("incident", "INC-303", "Old and closed")
  })

  test("an archived driver goes offline and cannot go online again", async () => {
    const driver = (await api.getDrivers()).find((item) => item.status === "online")!
    await api.archiveRecord("driver", driver.id, "Left the firm")
    expect((await api.getDrivers()).find((item) => item.id === driver.id)?.status).toBe("offline")
    await expect(api.setDriverPresence(driver.id, "online")).rejects.toThrow()
  })

  test("the audit row carries the reason with the old and new values, one row per record in a bulk action", async () => {
    for (const id of ["FLT-2404", "FLT-2410"]) await api.archiveRecord("trip", id, "Bulk tidy up")
    for (const id of ["FLT-2404", "FLT-2410"]) {
      const rows = await auditFor(id)
      expect(rows).toHaveLength(1)
      expect(rows[0].changes).toMatchObject({ _reason: "Bulk tidy up", archivedAt: { from: null } })
      expect((rows[0].changes.archivedAt as { to?: string }).to).toBeTruthy()
      expect(describeChanges(rows[0])[0]).toBe("Reason: Bulk tidy up")
    }
  })
})

describe("customers", () => {
  test("a suspended or archived customer cannot book; activating lets them book again", async () => {
    await api.setCustomerSuspended("rider-20", true, "Unpaid trips")
    const booking = { riderId: "rider-20", pickup: "remera", dropoff: "kcc", type: "private", paymentMethod: "momo" } as const
    await expect(api.createBooking(booking)).rejects.toThrow()
    await api.setCustomerSuspended("rider-20", false, "Paid")
    expect((await api.createBooking(booking)).status).toBe("requested")
  })

  test("edit and unlink from the company keep the account and its trips", async () => {
    const edited = await api.opsUpdateCustomer("rider-1", { name: "Alice New", phone: "0788000111", language: "fr" }, "Asked by phone")
    expect(edited).toMatchObject({ name: "Alice New", language: "fr" })
    const unlinked = await api.unlinkCustomerCompany("rider-1", "Left the company")
    expect(unlinked.companyId).toBeUndefined()
    await expect(api.unlinkCustomerCompany("rider-1", "again")).rejects.toThrow()
    expect((await api.getRiderTrips("rider-1")).length).toBeGreaterThan(0)
  })
})

describe("trips", () => {
  test("a live trip edit tells the customer and the driver; the fare stays as booked", async () => {
    const before = await api.getTrip("FLT-2435")
    const after = await api.opsEditTrip("FLT-2435", { dropoff: "nyamirambo", opsNote: "Customer called" }, "Customer asked")
    expect(after).toMatchObject({ dropoff: "nyamirambo", opsNote: "Customer called", fare: before!.fare })
    const riderNotes = await api.getNotifications({ kind: "rider", id: after.riderId })
    const driverNotes = await api.getNotifications({ kind: "driver", id: after.driverId! })
    expect(riderNotes.some((note) => note.type === "trip_changed" && note.tripId === after.id)).toBe(true)
    expect(driverNotes.some((note) => note.type === "trip_changed" && note.tripId === after.id)).toBe(true)
  })

  test("pickup changes only until the driver arrives; time only for scheduled rides", async () => {
    await expect(api.opsEditTrip("FLT-2433", { pickup: "remera" }, "x")).rejects.toThrow("until the driver arrives")
    await expect(api.opsEditTrip("FLT-2435", { scheduledFor: new Date(Date.now() + 3_600_000).toISOString() }, "x")).rejects.toThrow("scheduled")
    const later = new Date(Date.now() + 2 * 86_400_000).toISOString()
    expect((await api.opsEditTrip("FLT-2438", { scheduledFor: later }, "Moved a day")).scheduledFor).toBe(later)
  })

  test("End trip for the driver completes it at the booked fare with a receipt", async () => {
    const trip = await api.getTrip("FLT-2431")
    const ended = await api.opsEndTrip("FLT-2431", "Driver's phone died")
    expect(ended).toMatchObject({ status: "completed", fare: trip!.fare })
    expect(ended.receiptNo).toBeTruthy()
  })

  test("payment can be marked paid or failed, never on company-billed trips", async () => {
    const ended = await api.opsEndTrip("FLT-2431", "Phone died")
    expect((await api.opsSetPayment(ended.id, "paid", "Cash seen by Ops")).paymentStatus).toBe("paid")
    await expect(api.opsSetPayment("FLT-2400", "paid", "x")).rejects.toThrow()
  })

  test("Book again copies a cancelled trip as a new request with the same fare", async () => {
    const old = await api.getTrip("FLT-2404")
    const again = await api.opsBookAgain("FLT-2404", "Customer still needs a ride")
    expect(again).toMatchObject({ status: "requested", pickup: old!.pickup, dropoff: old!.dropoff, fare: old!.fare, riderId: old!.riderId })
    expect(again.id).not.toBe(old!.id)
  })
})

describe("void", () => {
  test("a void trip is kept, leaves totals, needs an EBM credit note, and gets a credit line on the next invoice", async () => {
    const trip = (await api.getTrip("FLT-2401"))!
    await expect(api.voidTrip("FLT-2436", "x")).rejects.toThrow("completed")
    const voided = await api.voidTrip(trip.id, "Driver never came")
    expect(voided).toMatchObject({ fare: 0, platformFee: 0, voidReason: "Driver never came", ebmCreditNoteNeeded: true, status: "completed" })
    await expect(api.voidTrip(trip.id, "again")).rejects.toThrow("already void")
    await expect(api.correctTripFare({ adminId: "admin-1", tripId: trip.id, fare: 100, reason: "x" })).rejects.toThrow()
    await expect(api.archiveRecord("trip", trip.id, "x")).rejects.toThrow("never archived")
    const run = await api.generateInvoices(kigaliMonth())
    expect(run.period).toBe(kigaliMonth())
    const invoice = (await api.getFeeInvoices()).find((item) => item.firmId === trip.firmId && item.period === kigaliMonth())!
    const credit = invoice.adjustments.find((row) => row.tripId === trip.id)!
    expect(credit).toMatchObject({ fare: -trip.fare, fee: -trip.platformFee })
    const done = await api.markCreditNoteIssued(trip.id)
    expect(done.ebmCreditNoteNeeded).toBe(false)
    expect(done.ebmCreditNoteAt).toBeTruthy()
  })
})

describe("invoice credits and price changes", () => {
  test("a credit line goes on this month's invoice, with its reason", async () => {
    await expect(api.addInvoiceCredit("fee", "firm-2", 0, 0, "x")).rejects.toThrow()
    const credit = await api.addInvoiceCredit("fee", "firm-2", -5000, -600, "Wrong airport price")
    expect(credit.period).toBe(kigaliMonth())
    await api.generateInvoices(kigaliMonth())
    const invoice = (await api.getFeeInvoices()).find((item) => item.firmId === "firm-2" && item.period === kigaliMonth())!
    expect(invoice.adjustments).toContainEqual(expect.objectContaining({ creditId: credit.id, fare: -5000, fee: -600, reason: "Wrong airport price" }))
  })

  test("a price change waits for its start; one due now applies at once; trips already booked keep their fare", async () => {
    const booked = await api.createBooking({ riderId: "rider-20", pickup: "remera", dropoff: "kcc", type: "private", paymentMethod: "momo" })
    const plan = (await api.getPricing()).plans.find((item) => item.isActive)!
    const later = await api.schedulePlanChange(plan.name, { firstKm: 2000, perKm: 900, sharedSeatPercent: 40 }, new Date(Date.now() + 86_400_000).toISOString(), "New year prices")
    expect(later.appliedAt).toBeUndefined()
    expect((await api.getPricing()).plans.find((item) => item.name === plan.name)?.firstKm).toBe(plan.firstKm)
    await api.cancelPlanChange(later.id, "Not yet")
    await expect(api.cancelPlanChange(later.id, "again")).rejects.toThrow()
    const now = await api.schedulePlanChange(plan.name, { firstKm: 2000, perKm: 900, sharedSeatPercent: 40 }, new Date().toISOString(), "Fuel price")
    expect(now.appliedAt).toBeTruthy()
    expect((await api.getPricing()).plans.find((item) => item.name === plan.name)).toMatchObject({ firstKm: 2000, perKm: 900 })
    expect((await api.getTrip(booked.id))?.fare).toBe(booked.fare)
  })
})

describe("routes, places and moves", () => {
  test("a paused route and an archived place refuse new bookings", async () => {
    await api.setRoutePaused("route-1", true, "School holidays")
    expect((await api.getCommuteRoutes()).find((route) => route.id === "route-1")?.paused).toBe(true)
    await api.archiveRecord("place", "kcc", "Closed")
    await expect(api.createBooking({ riderId: "rider-20", pickup: "remera", dropoff: "kcc", type: "private", paymentMethod: "momo" })).rejects.toThrow()
  })

  test("a driver moves to another firm and leaves the old firm's car", async () => {
    const driver = (await api.getDrivers()).find((item) => item.firmId === "firm-1" && item.carId && item.status !== "on_trip")!
    await api.moveToFirm("driver", driver.id, "firm-2", "Joined firm 2")
    const moved = (await api.getDrivers()).find((item) => item.id === driver.id)!
    expect(moved).toMatchObject({ firmId: "firm-2" })
    expect(moved.carId).toBeUndefined()
    await expect(api.moveToFirm("driver", "driver-5", "firm-2", "x")).rejects.toThrow()
  })
})

describe("Kigali time inputs", () => {
  test("datetime-local values are Kigali time (UTC+2)", () => {
    expect(kigaliInputValue("2026-12-08T12:30:00.000Z")).toBe("2026-12-08T14:30")
    expect(fromKigaliInput("2026-12-08T14:30")).toBe("2026-12-08T12:30:00.000Z")
    expect(fromKigaliInput("tomorrow")).toBeUndefined()
  })
})

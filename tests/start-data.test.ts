import { beforeEach, describe, expect, test } from "vitest"
import { __resetMockStore, mockSource as api } from "@/lib/data/mock"
import { documentStatus } from "@/lib/documents"
import { companyInvoiceFor, feeInvoiceFor } from "@/lib/invoices"
import { LOCAL_TEST_PASSWORD } from "@/lib/local-accounts"
import { buildSeed, START_PHONES, START_PLACES } from "@/lib/mock-data"
import { fareSplit, quoteFare } from "@/lib/pricing"
import { kigaliMonth } from "@/lib/time"
import type { PlanName } from "@/lib/types"

// Step 12: the small start data a person sees on a fresh local app (and supabase/seed.sql, generated from it).
// Exactly these records; tests that need more start from tests/fixtures/test-data.ts.
const now = new Date("2026-12-08T10:00:00Z")
const seed = buildSeed(now)
const configFor = (name: PlanName) => ({ ...seed.pricing, plans: seed.pricing.plans.map((plan) => ({ ...plan, isActive: plan.name === name })) })
const row = <T extends { id: string }>(rows: T[], id: string) => rows.find((item) => item.id === id)!

describe("exactly the Step 12 records", () => {
  test("staff", () => {
    expect(seed.admins.map((admin) => [admin.id, admin.name, admin.role, admin.firmId ?? null, admin.companyId ?? null])).toEqual([
      ["admin-owner", "Lionel Umuhoza", "platform_admin", null, null],
      ["admin-1", "Ange Uwimana", "platform_admin", null, null],
      ["admin-2", "Jean Paul Mugenzi", "firm_admin", "firm-1", null],
      ["admin-4", "Solange Mutesi", "company_admin", null, "co-1"],
    ])
    expect(row(seed.admins, "admin-owner").email).toBe("Muhozalionel@gmail.com")
  })
  test("firms", () => {
    expect(seed.firms.map((firm) => [firm.id, firm.name, firm.type])).toEqual([
      ["firm-1", "Kigali City Cabs Cooperative", "taxi"],
      ["firm-2", "Imena Mobility Rentals", "rental"],
      ["flyt-ltd", "Flyt Ltd", "flyt_direct"],
    ])
  })
  test("drivers, all offline, one car each", () => {
    expect(seed.drivers.map((driver) => [driver.id, driver.name, driver.firmId, driver.approval, driver.status])).toEqual([
      ["driver-4", "Beatrice Mukamana", "firm-1", "approved", "offline"],
      ["driver-8", "Florence Mukashyaka", "firm-2", "approved", "offline"],
      ["driver-6", "Claudine Nyirahabimana", "firm-1", "pending", "offline"],
      ["driver-12", "Marie Claire Umutesi", "firm-2", "suspended", "offline"],
      ["driver-13", "Innocent Habineza", "flyt-ltd", "pending", "offline"],
    ])
    expect(seed.cars).toHaveLength(5)
    for (const driver of seed.drivers) expect(row(seed.cars, driver.carId!).firmId, driver.id).toBe(driver.firmId)
    expect(new Set(seed.drivers.map((driver) => driver.carId)).size).toBe(5)
    const permission = row(seed.drivers, "driver-13").documents.find((doc) => doc.type === "owner_permission")!
    expect(documentStatus(permission, "2026-12-08")).toBe("missing")
  })
  test("customers and their company groups", () => {
    expect(seed.riders.map((rider) => [rider.id, rider.name, rider.companyId ?? null])).toEqual([
      ["rider-1", "Aline Mukamana", "co-1"],
      ["rider-2", "Eric Niyonzima", "co-1"],
      ["rider-13", "Vestine Nyiraneza", null],
      ["rider-14", "Alain Rukundo", null],
    ])
    const benefit = (riderId: string) => row(seed.benefits!, row(seed.riders, riderId).benefitId!)
    expect([benefit("rider-1").name, benefit("rider-1").kind]).toEqual(["Managers", "full"])
    expect([benefit("rider-2").name, benefit("rider-2").kind, benefit("rider-2").value]).toEqual(["All staff", "percent", 50])
    expect(seed.invites!.map((invite) => [invite.companyId, invite.email])).toEqual([["co-1", "rider-13@flyt.test"]])
  })
  test("companies and the private commute", () => {
    expect(seed.companies.map((company) => [company.id, company.name, company.status])).toEqual([
      ["co-1", "Akagera Group", "active"],
      ["co-5", "Nyungwe Logistics", "applied"],
    ])
    expect(seed.benefits!.map((benefit) => benefit.companyId)).toEqual(["co-1", "co-1"])
    expect(seed.commuteRoutes).toHaveLength(1)
    expect(seed.commuteRoutes[0]).toMatchObject({ companyId: "co-1" })
    expect(seed.commuteRoutes[0].isPublic).toBeFalsy()
  })
  test("five trips, one of each kind asked for", () => {
    expect(seed.trips.map((trip) => [trip.id, trip.status])).toEqual([
      ["FLT-1001", "completed"],
      ["FLT-1002", "completed"],
      ["FLT-1003", "cancelled_by_rider"],
      ["FLT-1004", "completed"],
      ["FLT-1005", "requested"],
    ])
    const [receipt, company, cancelled, voided, waiting] = seed.trips
    expect(receipt.receiptNo).toMatch(/^EBM-\d{4}-\d{5}$/)
    expect(receipt.voidedAt).toBeUndefined()
    expect([company.paymentMethod, company.paymentStatus, company.companyId]).toEqual(["company_account", "billed_to_company", "co-1"])
    expect(cancelled.cancelReason).toBeTruthy()
    expect(voided.voidedAt && voided.voidReason).toBeTruthy()
    expect(voided.ebmCreditNoteNeeded).toBe(true)
    expect(waiting.driverId).toBeUndefined()
  })
  test("places: the five quick picks only", () => {
    expect(seed.places.map((place) => place.id).sort()).toEqual([...START_PLACES].sort())
    for (const pair of seed.distances) for (const id of [pair.from, pair.to]) expect(START_PLACES).toContain(id)
  })
  test("one of each paper, and small lists", () => {
    expect([seed.feeInvoices.length, seed.companyInvoices.length, seed.incidents.length]).toEqual([1, 1, 1])
    for (const list of [seed.offers, seed.notifications, seed.chat, seed.tips ?? [], seed.audit ?? []]) expect(list.length).toBeLessThanOrEqual(5)
  })
})

describe("start data adds up", () => {
  test.each(seed.trips.map((trip) => [trip.id, trip] as const))("%s fare comes from the fare engine", (_id, trip) => {
    const firm = row(seed.firms, trip.firmId)
    const quote = quoteFare({ type: trip.type, pickup: trip.pickup, dropoff: trip.dropoff, hireQuantity: trip.hireQuantity, firm }, configFor(trip.planName))
    expect(trip.distanceKm).toBe(quote.distanceKm)
    if (!trip.voidedAt) expect(trip.fare).toBe(quote.fare)
    expect(trip.platformFee).toBe(fareSplit(trip.fare, firm.feePercent).platformFee)
  })
  test("invoices match the trips they cover", () => {
    for (const invoice of seed.feeInvoices) expect(invoice).toMatchObject(feeInvoiceFor(row(seed.firms, invoice.firmId), seed.trips, invoice.period))
    for (const invoice of seed.companyInvoices) expect(invoice).toMatchObject(companyInvoiceFor(invoice.companyId, seed.trips, invoice.period))
    expect(seed.feeInvoices[0].tripCount).toBeGreaterThan(0)
    expect(kigaliMonth(seed.trips[0].completedAt!)).toBe(seed.feeInvoices[0].period)
  })
})

describe("every account signs in", () => {
  beforeEach(() => __resetMockStore(buildSeed(new Date())))
  const people = [...seed.riders, ...seed.drivers, ...seed.admins]
  test("each person has a unique Rwandan mobile from the start list", () => {
    const phones = people.map((person) => person.phone)
    expect(new Set(phones).size).toBe(phones.length)
    for (const person of people) {
      expect(person.phone, person.id).toMatch(/^\+2507[2389]\d{7}$/)
      expect(person.phone).toBe(START_PHONES[person.id])
      expect(person.phoneVerified ?? false).toBe(false)
    }
    expect(Object.keys(START_PHONES).sort()).toEqual(people.map((person) => person.id).sort())
  })
  test.each(people.map((person) => [person.id] as const))("%s with email and with phone", async (id) => {
    const email = id === "admin-owner" ? "Muhozalionel@gmail.com" : `${id}@flyt.test`
    const person = people.find((item) => item.id === id)!
    for (const login of [email, person.phone!]) {
      if (id.startsWith("rider")) expect((await api.signInCustomer(login, LOCAL_TEST_PASSWORD)).id).toBe(id)
      else if (id.startsWith("driver")) {
        const driver = row(seed.drivers, id)
        // Pending and suspended drivers can sign in to see their status; the app keeps them off work.
        expect((await api.signInDriverByEmail(login, LOCAL_TEST_PASSWORD)).id).toBe(driver.id)
      } else {
        const roles = await api.signInStaff(login, LOCAL_TEST_PASSWORD)
        expect([...roles.ops, ...roles.company].map((admin) => admin.id)).toEqual([id])
      }
    }
  })
  test("thirteen accounts, nothing more", () => {
    expect(seed.accounts!.map((account) => account.email).sort()).toEqual(
      [...seed.riders, ...seed.drivers, ...seed.admins.filter((admin) => admin.id !== "admin-owner")].map((person) => `${person.id}@flyt.test`).concat("muhozalionel@gmail.com").sort(),
    )
  })
})

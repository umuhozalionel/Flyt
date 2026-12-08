import { beforeEach, describe, expect, test } from "vitest"
import { buildTestData } from "./fixtures/test-data"
import { __resetMockStore, mockSource as api } from "@/lib/data/mock"
import { csvCell, toCsv } from "@/lib/csv"
import { feeInvoicesCsv, kigaliStamp, tripsCsv } from "@/lib/exports"
import { distanceBetween, findDistance } from "@/lib/places"
import type { Trip } from "@/lib/types"

// Phase 9: team (invite, roles, turn off), audit log, places and distances, CSV exports. Sample data adapter.

beforeEach(() => __resetMockStore(buildTestData()))

describe("team", () => {
  test("a platform admin invites by email; the email is stored in lower case and cannot get the same role twice", async () => {
    const added = await api.inviteAdmin({ name: "Grace Test", email: "Grace.Test@Example.com", role: "firm_admin", firmId: "firm-2" }, "admin-1")
    expect(added).toMatchObject({ email: "grace.test@example.com", role: "firm_admin", firmId: "firm-2", active: true })
    await expect(api.inviteAdmin({ name: "Again", email: "grace.test@example.com", role: "firm_admin", firmId: "firm-2" }, "admin-1")).rejects.toThrow("already has this role")
    await expect(api.inviteAdmin({ name: "Bad", email: "not-an-email", role: "firm_admin", firmId: "firm-2" }, "admin-1")).rejects.toThrow("valid email")
  })

  test("firm admins cannot manage the team", async () => {
    await expect(api.inviteAdmin({ name: "X", email: "x@example.com", role: "platform_admin" }, "admin-2")).rejects.toThrow("Only platform admins")
  })

  test("turning someone off is immediate and nobody turns off their own access", async () => {
    const off = await api.setAdminActive("admin-2", false, "admin-1")
    expect(off.active).toBe(false)
    expect(off.deactivatedAt).toBeTruthy()
    await expect(api.setAdminActive("admin-1", false, "admin-1")).rejects.toThrow("your own access")
    expect((await api.setAdminActive("admin-2", true, "admin-1")).active).toBe(true)
  })
})

describe("audit log", () => {
  test("fee, suspension and role changes are recorded with before and after", async () => {
    await api.updateFirm("firm-1", { feePercent: 15 })
    await api.setDriverApproval("driver-2", "suspended")
    await api.updateAdmin("admin-3", { name: "Odette N.", role: "company_admin", companyId: "co-3" }, "admin-1")
    const log = await api.getAuditLog()
    const fee = log.find((row) => row.entity === "firms" && row.entityId === "firm-1")
    expect(fee?.action).toBe("changed")
    expect((fee?.changes.feePercent as { to: number }).to).toBe(15)
    expect(log.some((row) => row.entity === "drivers" && row.entityId === "driver-2")).toBe(true)
    expect(log.some((row) => row.entity === "admins" && row.entityId === "admin-3")).toBe(true)
  })

  test("reading the log changes nothing", async () => {
    const before = (await api.getAuditLog()).length
    await api.getTrips()
    expect((await api.getAuditLog()).length).toBe(before)
  })
})

describe("places and distances", () => {
  test("a new place in Kigali, then a distance to it, is used for fares", async () => {
    const place = await api.savePlace({ name: "Kicukiro Centre", lat: -1.97, lng: 30.1 })
    expect(place.id).toBe("kicukiro-centre")
    expect(() => distanceBetween("city-centre", place.id)).toThrow("No distance yet")
    await api.setDistance("city-centre", place.id, 6.3)
    expect(findDistance(place.id, "city-centre")).toBe(6.3)
  })

  test("a place outside Kigali, a bad distance or the same place twice is refused", async () => {
    await expect(api.savePlace({ name: "Musanze", lat: -1.5, lng: 29.6 })).rejects.toThrow("in Kigali")
    await expect(api.setDistance("remera", "remera", 3)).rejects.toThrow("two different places")
    await expect(api.setDistance("remera", "city-centre", 0)).rejects.toThrow("at most 100 km")
    await expect(api.setDistance("remera", "city-centre", 3.25)).rejects.toThrow("one decimal")
  })

  test("changing a distance updates the existing row in either order", async () => {
    const { distances } = await api.getPlaces()
    const count = distances.length
    await api.setDistance("remera", "city-centre", 7.5)
    await api.setDistance("city-centre", "remera", 1.1)
    const after = await api.getPlaces()
    expect(after.distances.length).toBe(count)
    expect(findDistance("remera", "city-centre")).toBe(1.1)
  })
})

describe("CSV exports", () => {
  test("cells with commas, quotes and formulas are made safe", () => {
    expect(csvCell('Kigali, "Remera"')).toBe('"Kigali, ""Remera"""')
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)")
    expect(csvCell(-240)).toBe("-240")
    expect(toCsv(["a", "b"], [[1, undefined]])).toBe("a,b\r\n1,\r\n")
  })

  test("trips: money as whole Rwf, the firm keeps fare minus fee, times in Kigali", () => {
    // Rwf 9,000 fare, 12% fee = 1,080, firm keeps 7,920.
    const trip = { id: "t1", type: "private", firmId: "firm-1", pickup: "remera", dropoff: "city-centre", distanceKm: 6, fare: 9000, platformFee: 1080, planName: "Baseline", status: "completed", paymentMethod: "momo", paymentStatus: "paid", createdAt: "2026-11-20T06:05:00Z", completedAt: "2026-11-20T06:40:00Z" } as Trip
    const table = tripsCsv([trip], { firms: [{ id: "firm-1", name: "Kigali Cabs" } as never], drivers: [], cars: [], companies: [] })
    const row = Object.fromEntries(table.header.map((name, i) => [name, table.rows[0][i]]))
    expect(row).toMatchObject({ "Fare (Rwf)": 9000, "Flyt fee (Rwf)": 1080, "Firm keeps (Rwf)": 7920, Firm: "Kigali Cabs", "Booked (Kigali)": "2026-11-20 08:05", "Completed (Kigali)": "2026-11-20 08:40" })
    expect(table.header).not.toContain("Rider")
  })

  test("fee invoices carry the firm's TIN and RURA licence", () => {
    const table = feeInvoicesCsv([{ id: "inv-1", firmId: "firm-1", period: "2026-10", tripCount: 2, faresTotal: 16000, feeTotal: 1920, status: "sent", lines: [], adjustments: [] }], [{ id: "firm-1", name: "Kigali Cabs", tin: "123456789", ruraLicenceNo: "RURA/TX/1" } as never])
    expect(table.rows[0]).toEqual(["inv-1", "2026-10", "Kigali Cabs", "123456789", "RURA/TX/1", 2, 16000, 1920, 0, "sent"])
    expect(kigaliStamp(undefined)).toBe("")
  })
})

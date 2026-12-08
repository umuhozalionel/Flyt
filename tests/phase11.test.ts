import { beforeEach, describe, expect, test } from "vitest"
import { buildTestData } from "./fixtures/test-data"
import { sortRows } from "@/components/ops/table-tools"
import { __resetMockStore, mockSource as api } from "@/lib/data/mock"
import { carsCsv, companiesCsv, driversCsv, firmsCsv, ridersCsv } from "@/lib/exports"

// Phase 11: Ops table sorting and the CSV of selected rows.

beforeEach(() => __resetMockStore(buildTestData()))

describe("sorting", () => {
  const rows = [{ n: 3, s: "b" }, { n: 1, s: "c" }, { n: undefined, s: "a" }, { n: 2, s: undefined }]
  test("numbers sort as numbers, both ways; empty values always go last", () => {
    expect(sortRows(rows, (row) => row.n, "asc").map((row) => row.n)).toEqual([1, 2, 3, undefined])
    expect(sortRows(rows, (row) => row.n, "desc").map((row) => row.n)).toEqual([3, 2, 1, undefined])
    expect(sortRows(rows, (row) => row.s, "asc").map((row) => row.s)).toEqual(["a", "b", "c", undefined])
  })
  test("no sort column keeps the original order and never changes the input", () => {
    expect(sortRows(rows, undefined, "asc")).toBe(rows)
    sortRows(rows, (row) => row.n, "asc")
    expect(rows[0].n).toBe(3)
  })
  test("fares sort by value, not as text (Rwf 9,000 before Rwf 12,000)", () => {
    expect(sortRows([{ fare: 12000 }, { fare: 9000 }, { fare: 100000 }], (row) => row.fare, "asc").map((row) => row.fare)).toEqual([9000, 12000, 100000])
  })
})

describe("CSV of selected rows", () => {
  test("drivers: one row each, no phone numbers", async () => {
    const [drivers, firms, cars] = await Promise.all([api.getDrivers(), api.getFirms(), api.getCars()])
    const table = driversCsv(drivers.slice(0, 3), { firms, cars })
    expect(table.rows).toHaveLength(3)
    expect(table.rows.every((row) => row.length === table.header.length)).toBe(true)
    const text = JSON.stringify(table)
    for (const driver of drivers.slice(0, 3)) expect(text).not.toContain(driver.phone)
  })
  test("riders: no names or phone numbers", async () => {
    const [riders, companies, trips] = await Promise.all([api.getRiders(), api.getCompanies(), api.getTrips()])
    const table = ridersCsv(riders, { companies, trips })
    const text = JSON.stringify(table)
    for (const rider of riders) {
      expect(text).not.toContain(rider.name)
      expect(text).not.toContain(rider.phone)
    }
    expect(table.rows.reduce((sum, row) => sum + Number(row[4]), 0)).toBe(trips.filter((trip) => riders.some((rider) => rider.id === trip.riderId)).length)
  })
  test("cars, firms and companies keep every column", async () => {
    const [cars, firms, companies] = await Promise.all([api.getCars(), api.getFirms(), api.getCompanies()])
    for (const table of [carsCsv(cars, firms), firmsCsv(firms), companiesCsv(companies)]) {
      expect(table.rows.length).toBeGreaterThan(0)
      expect(table.rows.every((row) => row.length === table.header.length)).toBe(true)
    }
    expect(firmsCsv(firms).rows.map((row) => row[6])).toEqual(firms.map((firm) => firm.feePercent))
  })
})

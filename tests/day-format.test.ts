import { describe, expect, it } from "vitest"
import { dayText, formatCalendarDay, formatMonth, parseDayText } from "@/lib/format"

describe("dates day first (dd/mm/yyyy)", () => {
  it("shows a stored day as dd/mm/yyyy", () => {
    expect(dayText("2026-12-09")).toBe("09/12/2026")
    expect(dayText("")).toBe("")
  })

  it("reads days typed day first, with /, - or .", () => {
    expect(parseDayText("09/12/2026")).toBe("2026-12-09")
    expect(parseDayText("9/12/2026")).toBe("2026-12-09")
    expect(parseDayText("1-2-2027")).toBe("2027-02-01")
    expect(parseDayText("31.01.2027")).toBe("2027-01-31")
  })

  it("refuses days that do not exist or are not day first", () => {
    expect(parseDayText("31/02/2027")).toBeUndefined()
    expect(parseDayText("12/31/2026")).toBeUndefined()
    expect(parseDayText("2026-12-09")).toBeUndefined()
    expect(parseDayText("")).toBeUndefined()
  })

  it("writes months and calendar days in words", () => {
    expect(formatMonth("2026-12")).toBe("December 2026")
    expect(formatCalendarDay("2028-03-13")).toBe("13 Mar 2028")
  })
})

import { beforeEach, describe, expect, test } from "vitest"
import * as appApi from "@/lib/api"
import { __resetMockStore, mockSource as api } from "@/lib/data/mock"
import { ALL_FEATURES_OFF, COMPLIANCE_QUESTIONS, effectiveSwitches, REGULATED_FEATURES, startComplianceItems, startFeatureSwitches, switchOnBlocked } from "@/lib/compliance"
import { receiptVat } from "@/lib/tax"
import en from "@/lib/i18n/en"
import { buildSeed } from "@/lib/mock-data"
import { buildTestData } from "./fixtures/test-data"

// Step 20 (2026-12-08): Ops > Settings > Compliance on the local data. The database has the same rules
// (supabase/tests/compliance_test.sql, which also checks that only platform admins can read or change them).

beforeEach(() => __resetMockStore(buildTestData(new Date())))

const approve = (id: string) => api.updateComplianceItem(id, { status: "approved", askedOn: "2026-12-01", reference: "RURA/2026/123" })

describe("start rows", () => {
  test("9 RURA, 4 RRA and 3 NCSA questions, all Not asked; every feature off", async () => {
    const items = await api.getComplianceItems()
    expect(items).toHaveLength(16)
    expect(items.filter((item) => item.authority === "RURA")).toHaveLength(9)
    expect(items.filter((item) => item.authority === "RRA")).toHaveLength(4)
    expect(items.filter((item) => item.authority === "NCSA")).toHaveLength(3)
    expect(items.every((item) => item.status === "not_asked" && !item.askedOn && !item.letterName)).toBe(true)
    expect(await api.getFeatureSwitches()).toEqual(ALL_FEATURES_OFF)
    expect((await api.getFeatureSwitchRows()).map((row) => row.feature).sort()).toEqual(["driverRecruiting", "liveMeter", "privateOwnerCars", "publicSharedRides", "receiptVat", "schoolServices", "youthRental"])
  })

  test("every locked feature names an existing question, and has a name on screen", () => {
    const ids = new Set(COMPLIANCE_QUESTIONS.map((row) => row.id))
    for (const row of REGULATED_FEATURES) {
      expect(ids.has(row.itemId)).toBe(true)
      expect(en[`compliance.feature.${row.feature}` as keyof typeof en]).toBeTruthy()
    }
  })

  test("the start data and older local data get the rows too", async () => {
    const back = buildTestData(new Date())
    __resetMockStore(buildSeed(new Date()))
    expect(await api.getComplianceItems()).toHaveLength(16)
    __resetMockStore(back) // puts the test data's places back for the next tests
  })
})

describe("seat sales question (fix)", () => {
  test("public shared rides wait for the seat-sales question, listed after the other RURA questions", async () => {
    const items = await api.getComplianceItems()
    const seats = items.find((item) => item.id === "rura-shared-seats")
    expect(seats).toMatchObject({ authority: "RURA", status: "not_asked", question: "May an app sell individual seats on shared routes, and under which licence?" })
    // Step 21 added the driver-moves question after it.
    expect(items.filter((item) => item.authority === "RURA").slice(-2).map((item) => item.id)).toEqual(["rura-shared-seats", "rura-driver-moves"])
    expect(REGULATED_FEATURES.find((row) => row.feature === "publicSharedRides")?.itemId).toBe("rura-shared-seats")
  })

  test("local data saved before the fix gets the new question, and public shared rides go off", async () => {
    const old = buildTestData(new Date())
    old.compliance = startComplianceItems().filter((item) => item.id !== "rura-shared-seats").map((item) => (item.id === "rura-platform-licence" ? { ...item, status: "approved" as const, askedOn: "2026-12-01" } : item))
    old.featureSwitches = startFeatureSwitches().map((row) => (row.feature === "publicSharedRides" ? { ...row, itemId: "rura-platform-licence", enabled: true } : row))
    __resetMockStore(old)
    expect(await api.getComplianceItems()).toHaveLength(16)
    expect((await api.getComplianceItems()).find((item) => item.id === "rura-platform-licence")?.status).toBe("approved")
    expect((await api.getFeatureSwitches()).publicSharedRides).toBe(false)
  })
})

describe("questions", () => {
  test("status, date asked, reference and note are saved; a date is needed once asked", async () => {
    await expect(api.updateComplianceItem("rra-transport-vat", { status: "asked" })).rejects.toThrow("date the question was asked")
    await expect(api.updateComplianceItem("rra-transport-vat", { status: "asked", askedOn: "1 Dec" })).rejects.toThrow("as a date")
    await expect(api.updateComplianceItem("nope", { status: "not_asked" })).rejects.toThrow("not found")
    const saved = await api.updateComplianceItem("rra-transport-vat", { status: "answer_received", askedOn: "2026-12-01", reference: " RRA/DT/2026/88 ", note: "Reply by letter, VAT exempt." })
    expect(saved).toMatchObject({ status: "answer_received", askedOn: "2026-12-01", reference: "RRA/DT/2026/88", note: "Reply by letter, VAT exempt." })
  })

  test("a letter: PDF or photo up to 5 MB, name kept", async () => {
    const pdf = new File(["%PDF-1.4"], "rura-reply.pdf", { type: "application/pdf" })
    expect((await api.uploadComplianceLetter("rura-meter", pdf)).letterName).toBe("rura-reply.pdf")
    await expect(api.uploadComplianceLetter("rura-meter", new File(["x"], "a.txt", { type: "text/plain" }))).rejects.toThrow("PDF or a photo")
    await expect(api.uploadComplianceLetter("rura-meter", new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.pdf", { type: "application/pdf" }))).rejects.toThrow("5 MB")
  })

  test("every change is in the audit log with old and new values", async () => {
    await approve("rura-meter")
    await api.setFeatureSwitch("liveMeter", true)
    const audit = await api.getAuditLog()
    expect(audit.find((row) => row.entity === "compliance_items" && row.entityId === "rura-meter")?.changes).toMatchObject({ status: { from: "not_asked", to: "approved" }, reference: { from: null, to: "RURA/2026/123" } })
    expect(audit.find((row) => row.entity === "feature_switches" && row.entityId === "liveMeter")?.changes).toMatchObject({ enabled: { from: false, to: true } })
  })
})

describe("locked features", () => {
  test("cannot be switched on until the question is Approved; Asked, Answer received or Refused are not enough", async () => {
    for (const status of ["asked", "answer_received", "refused"] as const) {
      await api.updateComplianceItem("rura-sole-drivers", { status, askedOn: "2026-12-01" })
      await expect(api.setFeatureSwitch("privateOwnerCars", true)).rejects.toThrow("Approved")
    }
    await approve("rura-sole-drivers")
    await api.setFeatureSwitch("privateOwnerCars", true)
    expect((await api.getFeatureSwitches()).privateOwnerCars).toBe(true)
  })

  test("Approved but not switched on stays off (switching on is its own confirmed step)", async () => {
    await approve("rura-shared-seats")
    expect((await api.getFeatureSwitches()).publicSharedRides).toBe(false)
  })

  test("leaving Approved switches the feature off by itself", async () => {
    await approve("rra-transport-vat")
    await api.setFeatureSwitch("receiptVat", true)
    expect((await api.getFeatureSwitches()).receiptVat).toBe(true)
    await api.updateComplianceItem("rra-transport-vat", { status: "refused", askedOn: "2026-12-01" })
    expect((await api.getFeatureSwitches()).receiptVat).toBe(false)
    expect((await api.getFeatureSwitchRows()).find((row) => row.feature === "receiptVat")?.enabled).toBe(false)
    // Approved again: still off until someone switches it on again.
    await approve("rra-transport-vat")
    expect((await api.getFeatureSwitches()).receiptVat).toBe(false)
  })

  test("the rules: on = switched on AND Approved", () => {
    const items = startComplianceItems()
    const switches = startFeatureSwitches().map((row) => ({ ...row, enabled: true }))
    expect(effectiveSwitches(switches, items)).toEqual(ALL_FEATURES_OFF)
    const approved = items.map((item) => (item.id === "rura-bus-licences" ? { ...item, status: "approved" as const } : item))
    expect(effectiveSwitches(switches, approved)).toEqual({ ...ALL_FEATURES_OFF, schoolServices: true })
    expect(switchOnBlocked("schoolServices", approved)).toBeUndefined()
    expect(switchOnBlocked("youthRental", approved)).toMatch("Approved")
  })

  test("sole drivers (Flyt Ltd) stay hidden in the app until their question is Approved and switched on", async () => {
    await appApi.setFeatureSwitch("privateOwnerCars", false)
    expect((await appApi.getFirms()).some((firm) => firm.type === "flyt_direct")).toBe(false)
    expect((await appApi.getSignupFirms()).some((firm) => firm.type === "flyt_direct")).toBe(false)
    await approve("rura-sole-drivers")
    await appApi.setFeatureSwitch("privateOwnerCars", true)
    expect((await appApi.getFirms()).some((firm) => firm.type === "flyt_direct")).toBe(true)
  })

  test("public shared rides: public routes hidden and not bookable until switched on", async () => {
    const places = (await api.getPlaces()).places.map((place) => place.id)
    const route = await api.saveCommuteRoute({ name: "Public test route", stops: [places[0], places[1]], departureTimes: ["07:30"], seatsPerCar: 3, riderIds: [], isPublic: true })
    expect((await appApi.getCommuteRoutes()).some((item) => item.id === route.id)).toBe(false)
    await approve("rura-platform-licence") // the platform licence is not enough
    await expect(appApi.setFeatureSwitch("publicSharedRides", true)).rejects.toThrow("Approved")
    await approve("rura-shared-seats")
    await appApi.setFeatureSwitch("publicSharedRides", true)
    expect((await appApi.getCommuteRoutes()).some((item) => item.id === route.id)).toBe(true)
  })

  test("VAT lines on receipts only once switched on", () => {
    const settings = { vatRate: 18, vatIncluded: true }
    expect(receiptVat(11800, settings, true, false)).toBeUndefined()
    expect(receiptVat(11800, settings, true, true)).toEqual({ rate: 18, amount: 1800 })
  })
})

describe("wording", () => {
  test("no screen text claims Flyt Ltd is RURA-licensed, VAT-registered or approved", () => {
    const flytClaims = Object.values(en).filter((text) => /Flyt( Ltd)?('s)? (is |are )?(RURA[- ]licen[cs]ed|VAT[- ]registered|approved by)|Flyt Ltd's RURA licence/i.test(text))
    expect(flytClaims).toEqual([])
  })

  test("receipts say which firm ran the trip", () => {
    expect(en["rider.receipt.issuedBy"]).toBe("Trip run by {firm}")
    expect(en["rider.receipt.issuedBySole"]).toBe("Trip run by {firm} for a sole driver")
  })
})

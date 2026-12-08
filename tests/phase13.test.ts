import { beforeEach, describe, expect, test } from "vitest"
import { buildTestData } from "./fixtures/test-data"
import { aiFeatureOn, aiProvider, redactPersonalData, suggest, type AiProvider } from "@/lib/ai"
import { featureFlags } from "@/lib/config"
import { __resetMockStore, mockSource as api } from "@/lib/data/mock"
import { eventsCsv } from "@/lib/exports"
import { kigaliDay } from "@/lib/time"

// Phase 13: AI-ready foundations. Events log (sample store), anonymised export, the AI interface and its flags.

beforeEach(() => __resetMockStore(buildTestData()))

describe("AI interface", () => {
  test("every AI flag is off, and the only provider is none", () => {
    expect([featureFlags.aiOpsCopilot, featureFlags.aiDocAssist, featureFlags.aiHelpAssistant]).toEqual([false, false, false])
    expect(aiProvider().name).toBe("none")
    expect(aiFeatureOn("aiOpsCopilot")).toBe(false)
  })

  test("with the flag off nothing is asked; with it on, the none provider gives no suggestion", async () => {
    let asked = false
    const spy: AiProvider = { ...aiProvider(), summarise: async () => ((asked = true), { status: "ok", value: "x", provider: "spy" }) }
    expect(await suggest("aiOpsCopilot", (provider) => provider.summarise({ purpose: "incident", text: "t" }), { provider: spy })).toEqual({ status: "unavailable", reason: "flag_off" })
    expect(asked).toBe(false)
    expect(await suggest("aiOpsCopilot", (provider) => provider.summarise({ purpose: "incident", text: "t" }), { flags: { aiOpsCopilot: true } })).toEqual({ status: "unavailable", reason: "no_provider" })
  })

  test("a provider that fails never breaks the screen", async () => {
    const broken: AiProvider = { ...aiProvider(), answerHelpQuestion: async () => Promise.reject(new Error("down")) }
    expect(await suggest("aiHelpAssistant", (provider) => provider.answerHelpQuestion({ question: "q", language: "en", audience: "rider" }), { flags: { aiHelpAssistant: true }, provider: broken })).toEqual({ status: "unavailable", reason: "failed" })
  })

  test("names, phone numbers and emails are taken out before text could reach a provider", () => {
    const text = redactPersonalData("Aline Mukamana (+250 788 410 301, aline@example.com) says the driver Jean was late. Call 0788123456.", ["Aline Mukamana", "Jean Habimana"])
    expect(text).toBe("[name] ([phone], [email]) says the driver [name] was late. Call [phone].")
  })
})

describe("events log (sample store)", () => {
  test("starts with one booking per seeded trip", async () => {
    const [events, trips] = await Promise.all([api.getEvents(), api.getTrips()])
    expect(new Set(events.filter((event) => event.kind === "trip_status").map((event) => event.tripId)).size).toBe(trips.length)
  })

  test("trip steps, incidents, approvals and document reviews are logged, without names or phone numbers", async () => {
    const trips = await api.getTrips()
    const waiting = trips.find((trip) => trip.status === "requested")!
    const drivers = await api.getDrivers()
    const free = drivers.find((driver) => driver.status === "online" && driver.approval === "approved")!
    await api.assignDriver(waiting.id, free.id, "admin-1")
    await api.reportIncident({ type: "complaint", description: "Aline Mukamana +250 788 410 301 was upset", tripId: waiting.id })
    const other = drivers.find((driver) => driver.id !== free.id && driver.status !== "on_trip" && driver.approval === "approved")!
    await api.setDriverApproval(other.id, "suspended")
    await api.reviewDocument({ adminId: "admin-1", owner: "driver", ownerId: "driver-11", type: "criminal_record", decision: "approve" })
    const events = await api.getEvents()
    const step = events.find((event) => event.kind === "trip_status" && event.tripId === waiting.id && event.data.status === "assigned")
    expect(step?.data).toMatchObject({ from: "requested", status: "assigned", fare: waiting.fare })
    expect(events.find((event) => event.kind === "incident_reported")?.data).toEqual({ type: "complaint" })
    expect(events.find((event) => event.kind === "driver_approval" && event.driverId === other.id)?.data).toMatchObject({ approval: "suspended", from: "approved" })
    expect(events.find((event) => event.kind === "document_reviewed")).toMatchObject({ driverId: "driver-11", firmId: "firm-2", data: { document: "criminal_record", review: "approved", owner: "driver" } })
    const riders = await api.getRiders()
    const text = JSON.stringify(events)
    for (const person of [...riders, ...drivers]) {
      expect(text).not.toContain(person.name)
      expect(text).not.toContain(person.phone)
    }
  })

  test("the anonymised export has codes, one per person, and no raw ids", async () => {
    const day = kigaliDay()
    const rows = await api.exportEvents("2000-01-01", day)
    const events = await api.getEvents()
    expect(rows).toHaveLength(events.length)
    expect(rows.some((row) => /^rider-\d+$|^driver-\d+$|^FLT-/.test(`${row.rider ?? ""}${row.driver ?? ""}${row.trip ?? ""}`))).toBe(false)
    expect(new Set(rows.map((row) => row.rider).filter(Boolean)).size).toBe(new Set(events.map((event) => event.riderId).filter(Boolean)).size)
    await expect(api.exportEvents(day, "2000-01-01")).rejects.toThrow("Pick a start and an end day")
    const table = eventsCsv(rows)
    expect(table.rows.every((row) => row.length === table.header.length)).toBe(true)
  })

  test("keep days is an Ops setting from 30 to 730", async () => {
    await expect(api.setSetting("eventsKeepDays", 20)).rejects.toThrow("between 30 and 730")
    await expect(api.setSetting("eventsKeepDays", 45.5)).rejects.toThrow("between 30 and 730")
    expect((await api.setSetting("eventsKeepDays", 30)).eventsKeepDays).toBe(30)
    // Seeded trips are all within the last few weeks, so most stay; anything older than 30 days is dropped.
    const events = await api.getEvents()
    expect(events.every((event) => Date.now() - Date.parse(event.at) <= 30 * 86_400_000 + 60_000)).toBe(true)
  })
})

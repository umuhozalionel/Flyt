import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { __resetMockStore, mockSource as api } from "@/lib/data/mock"
import { getRoute, hitAddress, hitDetail, knownRoute, matchLocal, resetGeoCache, searchPlaces } from "@/lib/geo-search"
import en from "@/lib/i18n/en"
import { buildSeed, START_TARIFF } from "@/lib/mock-data"
import { activePlan, checkTariff, distanceFare, EMPTY_TARIFF, quoteFareAt, waitingCharge } from "@/lib/pricing"
import { cleanQuery, parsePhoton, parseRoute, pointOf } from "@/supabase/functions/geo/photon"
import { buildTestData } from "./fixtures/test-data"

// Step 13 (2026-12-08): search by name (Photon through the geo function), road km (openrouteservice through the same
// function, stored for the booking), the straight-line fallback and the RURA tariff. Postgres has the same booking
// rules (supabase/tests/place_search_test.sql).

const kimihurura = { lat: -1.953, lng: 30.092 }
const kcc = { lat: -1.9545, lng: 30.093 }
const gisozi = { lat: -1.9213, lng: 30.0585 }
const kigaliHeights = { lat: -1.9536, lng: 30.0927 }
const feature = (props: Record<string, unknown>, lng: number, lat: number) => ({ type: "Feature", geometry: { type: "Point", coordinates: [lng, lat] }, properties: props })

/** A fetch that answers the geo function like the server does, and counts calls. */
function fakeGeo(answer: (body: Record<string, unknown>) => unknown, status = 200) {
  const calls: Record<string, unknown>[] = []
  const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
    calls.push(body)
    return new Response(JSON.stringify(answer(body)), { status })
  }) as unknown as typeof fetch
  return { fetcher, calls }
}

beforeEach(() => {
  resetGeoCache()
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321")
  __resetMockStore(buildTestData(new Date()))
})
afterEach(() => vi.unstubAllEnvs())

describe("Photon results (geo function)", () => {
  test("name, area and district; Rwanda only; no repeats; at most 6", () => {
    const hits = parsePhoton({
      features: [
        feature({ name: "Kigali Heights", countrycode: "RW", district: "Kimihurura", county: "Gasabo", state: "Kigali City" }, kigaliHeights.lng, kigaliHeights.lat),
        feature({ name: "Kigali Heights", countrycode: "RW", district: "Kimihurura", county: "Gasabo" }, kigaliHeights.lng, kigaliHeights.lat),
        feature({ name: "Kigali Hotel", countrycode: "UG" }, 30.06, -1.95),
        feature({ name: "Goma airport", countrycode: "CD" }, 29.24, -1.67),
        feature({ name: "Wrong box", countrycode: "RW" }, 32.5, 0.3),
        feature({ street: "KG 7 Ave", housenumber: "12", countrycode: "rw", city: "Kigali" }, 30.09, -1.95),
        ...Array.from({ length: 8 }, (_, index) => feature({ name: `Place ${index}`, countrycode: "RW", county: "Nyarugenge" }, 30.05 + index / 1000, -1.95)),
      ],
    })
    expect(hits).toHaveLength(6)
    expect(hits[0]).toEqual({ name: "Kigali Heights", area: "Kimihurura", district: "Gasabo", ...kigaliHeights, source: "photon" })
    expect(hits[1]).toMatchObject({ name: "KG 7 Ave 12", district: "Kigali" })
    expect(hits.some((hit) => /Kigali Hotel|Goma|Wrong/.test(hit.name))).toBe(false)
    expect(parsePhoton(undefined)).toEqual([])
    expect(parsePhoton({ features: "nope" })).toEqual([])
  })

  test("queries are cleaned the same way for the cache; route replies and points are checked", () => {
    expect(cleanQuery("  Kigali   HEIGHTS ")).toBe("kigali heights")
    expect(cleanQuery("x".repeat(200))).toHaveLength(80)
    expect(parseRoute({ routes: [{ summary: { distance: 6234, duration: 830 } }] })).toEqual({ km: 6.2, minutes: 14 })
    expect(parseRoute({ routes: [] })).toBeUndefined()
    expect(parseRoute({ routes: [{ summary: { distance: 0, duration: 0 } }] })).toBeUndefined()
    expect(pointOf({ lat: -1.95, lng: 30.06 })).toEqual({ lat: -1.95, lng: 30.06 })
    expect(pointOf({ lat: 0.3, lng: 32.5 })).toBeUndefined()
    expect(pointOf({ lat: "a", lng: 30 })).toBeUndefined()
  })
})

describe("search by name", () => {
  test("pickup and destination use the same search: results from the server, cached, border-checked", async () => {
    const { fetcher, calls } = fakeGeo(() => ({ results: [{ name: "Kigali Heights", area: "Kimihurura", district: "Gasabo", ...kigaliHeights }, { name: "Over the border", lat: -1.68, lng: 29.22 }] }))
    const hits = await searchPlaces("Kigali Heights", fetcher)
    expect(hits?.map((hit) => hit.name)).toEqual(["Kigali Heights"])
    expect(calls).toEqual([{ action: "search", query: "kigali heights" }])
    // Same text again (any spacing or case): from the cache, no second call.
    expect(await searchPlaces(" kigali  heights", fetcher)).toEqual(hits)
    expect(calls).toHaveLength(1)
  })

  test("short text searches nothing; no server or a failed server gives undefined (the screen shows our places)", async () => {
    const { fetcher, calls } = fakeGeo(() => ({ error: "Search is not available right now" }), 502)
    expect(await searchPlaces("k", fetcher)).toEqual([])
    expect(await searchPlaces("Kacyiru", fetcher)).toBeUndefined()
    expect(calls).toHaveLength(1)
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "")
    expect(await searchPlaces("Nyamirambo", fetcher)).toBeUndefined()
    expect(calls).toHaveLength(1)
  })

  test("no results is an empty list, so the screen says so and keeps the text", async () => {
    const { fetcher } = fakeGeo(() => ({ results: [] }))
    expect(await searchPlaces("zzzz nowhere", fetcher)).toEqual([])
    expect(en["search.none"]).toContain("{text}")
    expect(en["search.chooseOnMap"]).toBe("Choose on map")
  })

  test("saved, recent and our places match by name, area or district; picked places read as one address", () => {
    const rows = [
      { name: "Home", area: "Kimihurura" },
      { name: "Work", area: "Kigali Convention Centre" },
      { name: "Kigali Heights", area: "Kimihurura", district: "Gasabo" },
      { name: "Nyamirambo" },
    ]
    expect(matchLocal("kimi", rows).map((row) => row.name)).toEqual(["Home", "Kigali Heights"])
    expect(matchLocal("gasabo", rows).map((row) => row.name)).toEqual(["Kigali Heights"])
    expect(matchLocal("n", rows)).toEqual([])
    expect(hitAddress({ name: "Kigali Heights", area: "Kimihurura", district: "Gasabo", ...kigaliHeights })).toBe("Kigali Heights, Kimihurura, Gasabo")
    expect(hitDetail({ name: "Gasabo", district: "Gasabo" })).toBe("")
  })
})

describe("road distance", () => {
  test("road km from the server, remembered for 30 minutes for the same points (within 50 m)", async () => {
    const { fetcher, calls } = fakeGeo(() => ({ id: "r1", km: 6.2, minutes: 14, source: "road" }))
    const from: [number, number] = [kimihurura.lng, kimihurura.lat]
    const to: [number, number] = [gisozi.lng, gisozi.lat]
    expect(await getRoute(from, to, fetcher)).toEqual({ source: "road", km: 6.2, minutes: 14 })
    expect(calls[0]).toEqual({ action: "route", from: kimihurura, to: gisozi })
    // 20 m away: the same route. 200 m away: not.
    expect(knownRoute([from[0] + 0.0002, from[1]], to)).toEqual({ km: 6.2, minutes: 14 })
    expect(knownRoute([from[0] + 0.002, from[1]], to)).toBeUndefined()
    await getRoute(from, to, fetcher)
    expect(calls).toHaveLength(1)
  })

  test("routing fails, has no key or no server: estimated (straight km x the road factor)", async () => {
    for (const answer of [{ source: "estimated", reason: "no_key" }, { source: "estimated", reason: "no_route" }, { nonsense: true }]) {
      resetGeoCache()
      const { fetcher } = fakeGeo(() => answer)
      expect(await getRoute([kimihurura.lng, kimihurura.lat], [gisozi.lng, gisozi.lat], fetcher)).toEqual({ source: "estimated" })
    }
    const down = vi.fn(async () => {
      throw new Error("offline")
    }) as unknown as typeof fetch
    expect(await getRoute([kimihurura.lng, kimihurura.lat], [gisozi.lng, gisozi.lat], down)).toEqual({ source: "estimated" })
  })

  test("outside Rwanda is refused without asking the server", async () => {
    const { fetcher, calls } = fakeGeo(() => ({ source: "road", km: 1, minutes: 1 }))
    expect(await getRoute([32.58, 0.31], [gisozi.lng, gisozi.lat], fetcher)).toEqual({ source: "estimated" })
    expect(calls).toHaveLength(0)
  })

  test("fares use road km when there is one, else the estimate; both say which", async () => {
    const pricing = await api.getPricing()
    const plan = activePlan(pricing)
    const input = { type: "private" as const, pickup: [kimihurura.lng, kimihurura.lat] as [number, number], dropoff: [gisozi.lng, gisozi.lat] as [number, number], roadFactor: 1.3 }
    const estimated = quoteFareAt(input, pricing)
    expect(estimated.distanceSource).toBe("estimated")
    const road = quoteFareAt({ ...input, roadKm: 6.24 }, pricing)
    expect(road).toMatchObject({ distanceKm: 6.2, distanceSource: "road", fare: distanceFare(6.2, plan) })
    expect(() => quoteFareAt({ ...input, dropoff: [32.58, 0.31] }, pricing)).toThrow("only inside Rwanda")
  })

  test("a booking after the road route is fetched keeps road km, minutes and the picked place names", async () => {
    const { fetcher } = fakeGeo(() => ({ id: "r1", km: 6.2, minutes: 14, source: "road" }))
    await getRoute([kimihurura.lng, kimihurura.lat], [gisozi.lng, gisozi.lat], fetcher)
    const trip = await api.createBooking({
      riderId: "rider-20",
      pickup: "kimihurura",
      dropoff: "gisozi",
      pickupAt: { ...kimihurura, address: "Kigali Heights, Kimihurura, Gasabo", name: "Kigali Heights" },
      dropoffAt: { ...gisozi, address: "Gisozi, Gasabo" },
      type: "private",
      paymentMethod: "momo",
    })
    const plan = activePlan(await api.getPricing())
    expect(trip).toMatchObject({ distanceKm: 6.2, distanceSource: "road", routeMinutes: 14, fare: distanceFare(6.2, plan) })
    expect(trip.pickupAt).toEqual({ ...kimihurura, address: "Kigali Heights, Kimihurura, Gasabo", name: "Kigali Heights" })
    expect(trip.dropoffAt?.name).toBeUndefined()
  })

  test("without a road route the booking is estimated, like the preview", async () => {
    const trip = await api.createBooking({ riderId: "rider-20", pickup: "kimihurura", dropoff: "kcc", pickupAt: kimihurura, dropoffAt: { ...gisozi }, type: "private", paymentMethod: "momo" })
    expect(trip.distanceSource).toBe("estimated")
    expect(trip.routeMinutes).toBeUndefined()
    expect(kcc).toBeTruthy()
  })
})

describe("RURA tariff in Pricing", () => {
  test("start data: the 2015 RURA decision, Baseline follows its ordinary prices; test data and old data: empty tariff", async () => {
    expect((await api.getPricing()).tariff).toEqual(EMPTY_TARIFF)
    const back = buildTestData(new Date())
    __resetMockStore(buildSeed(new Date()))
    const pricing = await api.getPricing()
    __resetMockStore(back)
    expect(pricing.tariff).toEqual(START_TARIFF)
    expect(pricing.plans.find((plan) => plan.name === "Baseline")).toMatchObject({ firstKm: 1500, perKm: 500 })
  })

  test("airport rides without a zone price use the tariff's airport prices", async () => {
    const pricing = { ...(await api.getPricing()), airportZones: [] }
    const input = { type: "airport" as const, pickup: [30.1395, -1.9686] as [number, number], dropoff: [kimihurura.lng, kimihurura.lat] as [number, number], roadKm: 9 }
    expect(quoteFareAt(input, pricing).fare).toBe(distanceFare(9, activePlan(pricing)))
    expect(quoteFareAt(input, { ...pricing, tariff: START_TARIFF }).fare).toBe(2500 + 8 * 600)
  })

  test("waiting: free minutes, then a price for each started block", () => {
    expect(waitingCharge(15, START_TARIFF)).toBe(0)
    expect(waitingCharge(16, START_TARIFF)).toBe(1000)
    expect(waitingCharge(30, START_TARIFF)).toBe(1000)
    expect(waitingCharge(31, START_TARIFF)).toBe(2000)
    expect(waitingCharge(60, EMPTY_TARIFF)).toBe(0)
  })

  test("changes are checked like the database and audited", async () => {
    expect(() => checkTariff({ ...START_TARIFF, name: "x" }, "2026-12-08")).toThrow("name")
    expect(() => checkTariff({ ...START_TARIFF, airportPerKm: undefined }, "2026-12-08")).toThrow("both airport prices")
    expect(() => checkTariff({ ...START_TARIFF, decidedOn: "2027-01-01" }, "2026-12-08")).toThrow("future")
    expect(() => checkTariff({ ...START_TARIFF, waitingBlockMinutes: 0 }, "2026-12-08")).toThrow("1 to 60")
    expect(() => checkTariff({ ...START_TARIFF, waitingBlockRwf: 10.5 }, "2026-12-08")).toThrow("whole Rwf")
    const saved = await api.setTariff({ ...START_TARIFF, name: "  RURA tariff 2024  " })
    expect(saved.tariff?.name).toBe("RURA tariff 2024")
    const audit = await api.getAuditLog()
    expect(audit.find((row) => row.entity === "pricing_tariff")?.changes).toMatchObject({ name: { from: "", to: "RURA tariff 2024" }, airportFirstKm: { to: 2500 } })
  })

  test("screens say where km came from and that the tariff is not confirmed", () => {
    expect(en["rider.book.estimateRoad"]).toContain("by road")
    expect(en["rider.book.estimateEstimated"]).toContain("estimated")
    expect(en["tariff.notConfirmed"]).toBe("Tariff not confirmed with RURA")
  })
})

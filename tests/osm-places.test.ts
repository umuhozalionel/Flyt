import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { goodMatch, lookupPlaces, rememberPlace, resetGeoCache, searchPlaces } from "@/lib/geo-search"
import { mergeHits, parseNominatim, samePlace, type PlaceHit } from "@/supabase/functions/geo/photon"
import { adminLevels, boxOf, inside, kindOf, readPlaces, rings, tidy } from "@/scripts/osm-places-lib.mjs"

// Search fix (2026-12-08): Rwanda's named places from OpenStreetMap in our own database, searched first; Photon only
// when ours are fewer than 3; Nominatim once when Search is pressed with no good result. The database search itself
// is tested in supabase/tests/osm_places_test.sql.

type Row = { id: string; name: string; kind: string; rank: number; area?: string; district?: string; lat: number; lng: number }

describe("reading the OpenStreetMap extract", () => {
  // A small .osm.pbf with three districts, three sectors and the places from Lionel's test list.
  const rows = readPlaces(readFileSync("tests/fixtures/rwanda-sample.osm.pbf")) as Row[]
  const byName = (name: string) => rows.filter((row) => row.name === name)

  test("named places with their kind, sector and district", () => {
    expect(byName("Kanombe Military Hospital")).toEqual([expect.objectContaining({ kind: "hospital", area: "Kanombe", district: "Kicukiro", lat: -1.9636, lng: 30.1309 })])
    expect(byName("Nyabugogo Bus Park")).toEqual([expect.objectContaining({ kind: "bus_park", area: "Kimisagara", district: "Nyarugenge" })])
    expect(byName("Nyabugogo")).toEqual([expect.objectContaining({ kind: "area", district: "Nyarugenge" })])
    expect(byName("Saint Michel Church")[0]?.kind).toBe("church")
  })

  test("districts and sectors are places too; a road in two pieces is one street", () => {
    expect(rows.filter((row) => row.kind === "district").map((row) => row.name).sort()).toEqual(["Gasabo", "Kicukiro", "Nyarugenge"])
    expect(byName("Kanombe")).toEqual([expect.objectContaining({ kind: "sector", district: "Kicukiro" })])
    expect(byName("KK 15 Road")).toHaveLength(1)
    expect(byName("KK 15 Road")[0]).toMatchObject({ kind: "street", area: "Kanombe", district: "Kicukiro" })
  })

  test("a building and a bus stop with the same name both stay; places outside every district are dropped", () => {
    expect(byName("Kigali Heights").map((row) => row.kind).sort()).toEqual(["building", "bus_stop"])
    expect(byName("Kigali Heights").every((row) => row.area === "Kimihurura" && row.district === "Gasabo")).toBe(true)
    expect(byName("Outside School")).toEqual([])
  })

  test("Rwanda only: a neighbour's district and the places in it are left out", () => {
    expect(byName("Isingiro")).toEqual([])
    expect(byName("Isingiro Secondary School")).toEqual([])
    expect(byName("Western Region")).toEqual([])
    expect(rows.every((row) => row.lat > -2.9 && row.lat < -1.0 && row.lng > 28.8 && row.lng < 31)).toBe(true)
  })

  test("which features count", () => {
    expect(kindOf({ amenity: "hospital", name: "CHUK" })).toEqual(["hospital", 7])
    expect(kindOf({ amenity: "place_of_worship", religion: "muslim", name: "Mosque" })[0]).toBe("mosque")
    expect(kindOf({ tourism: "hotel", name: "Serena" })[0]).toBe("hotel")
    expect(kindOf({ highway: "residential", name: "KN 5 Rd" })).toBeUndefined()
    expect(kindOf({ highway: "residential", name: "KN 5 Rd" }, true)?.[0]).toBe("street")
    expect(kindOf({ amenity: "hospital" })).toBeUndefined()
    expect(kindOf({ amenity: "bench", name: "x" })).toBeUndefined()
  })

  test("admin levels: Rwanda's counts pick districts and sectors", () => {
    expect(adminLevels({ 4: 5, 6: 30, 8: 416, 9: 2148 })).toEqual({ district: "6", sector: "8" })
    expect(adminLevels({ 4: 5, 5: 30, 7: 416 })).toEqual({ district: "5", sector: "7" })
    // The real extract (2026-12-09) also holds neighbours' areas: level 6 has 46, level 4 has 20. Districts stay level 6.
    expect(adminLevels({ 2: 5, 3: 2, 4: 20, 5: 3, 6: 46, 7: 8, 8: 390, 9: 24 })).toEqual({ district: "6", sector: "8" })
  })

  test("shapes: ways joined in any direction, holes left out", () => {
    const joined = rings([
      [[0, 0], [0, 2]],
      [[2, 2], [0, 2]],
      [[2, 2], [2, 0], [0, 0]],
    ])
    expect(joined).toHaveLength(1)
    const hole = [[0.5, 0.5], [0.5, 1.5], [1.5, 1.5], [1.5, 0.5], [0.5, 0.5]]
    const shape = { rings: [...joined, hole], box: boxOf([...joined, hole]) }
    expect(inside(0.2, 0.2, shape)).toBe(true)
    expect(inside(1, 1, shape)).toBe(false)
    expect(inside(3, 3, shape)).toBe(false)
  })

  test("tidy: the same name and kind within 150 m once, the more important one kept", () => {
    const kept = tidy([
      { id: "n1", name: "CHUK", kind: "hospital", rank: 7, lat: -1.95, lng: 30.06 },
      { id: "w2", name: "CHUK", kind: "building", rank: 4, lat: -1.9501, lng: 30.0601 },
      { id: "n3", name: "CHUK", kind: "hospital", rank: 7, lat: -1.9, lng: 30.0 },
    ])
    expect(kept.map((row: Row) => row.id)).toEqual(["n1", "n3"])
  })
})

describe("merging and Nominatim (geo function)", () => {
  const own: PlaceHit = { name: "Kigali Heights", lat: -1.9306, lng: 30.0914, source: "flyt", id: "w109" }
  test("ours first; the same place from Photon is not repeated; at most 8", () => {
    const photon: PlaceHit[] = [{ name: "kigali heights", lat: -1.9307, lng: 30.0915, source: "photon" }, ...Array.from({ length: 10 }, (_, i) => ({ name: `Place ${i}`, lat: -1.9, lng: 30, source: "photon" as const }))]
    const merged = mergeHits([own], photon)
    expect(merged[0]).toBe(own)
    expect(merged).toHaveLength(8)
    expect(merged.filter((hit) => hit.name.toLowerCase() === "kigali heights")).toHaveLength(1)
    expect(samePlace(own, { ...own, lat: -1.94 })).toBe(false)
  })

  test("Nominatim results: Rwanda only, with area and district", () => {
    const hits = parseNominatim([
      { lat: "-1.9523", lon: "30.0925", name: "Kigali Heights", address: { suburb: "Kimihurura", county: "Gasabo", country_code: "rw" } },
      { lat: "-1.3", lon: "29.6", name: "Kisoro", address: { country_code: "ug" } },
      { lat: "48.8", lon: "2.3", name: "Paris" },
    ])
    expect(hits).toEqual([{ name: "Kigali Heights", area: "Kimihurura", district: "Gasabo", lat: -1.9523, lng: 30.0925, source: "nominatim" }])
    expect(parseNominatim({ error: "x" })).toEqual([])
  })
})

describe("search in the app", () => {
  beforeEach(() => {
    resetGeoCache()
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321")
  })
  afterEach(() => vi.unstubAllEnvs())

  function fake(answer: (body: Record<string, unknown>) => unknown) {
    const calls: Record<string, unknown>[] = []
    const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
      calls.push(body)
      return new Response(JSON.stringify(answer(body)))
    }) as unknown as typeof fetch
    return { fetcher, calls }
  }

  test("a good result: every word typed starts a word of the name", () => {
    expect(goodMatch("kanombe hosp", [{ name: "Kanombe Military Hospital" }])).toBe(true)
    expect(goodMatch("nyabugogo", [{ name: "Nyabugogo Bus Park" }])).toBe(true)
    expect(goodMatch("kigali heigths", [{ name: "Kigali Heights" }])).toBe(false)
    expect(goodMatch("kimironko", [])).toBe(false)
  })

  test("typing asks search; pressing Search asks lookup (Nominatim), each cached separately", async () => {
    const { fetcher, calls } = fake((body) => ({ results: [{ name: body.action === "lookup" ? "Found by Nominatim" : "Ours", lat: -1.95, lng: 30.06 }] }))
    expect((await searchPlaces("Kimironko", fetcher))?.[0]?.name).toBe("Ours")
    expect((await lookupPlaces("Kimironko", fetcher))?.[0]?.name).toBe("Found by Nominatim")
    await searchPlaces("kimironko ", fetcher)
    expect(calls.map((call) => call.action)).toEqual(["search", "lookup"])
  })

  test("a picked search result is sent to be kept; quick picks and saved places are not", async () => {
    const { fetcher, calls } = fake(() => ({ ok: true }))
    rememberPlace("Kigali Heights", { name: "Kigali Heights", lat: -1.95, lng: 30.09, source: "photon" }, fetcher)
    rememberPlace("Kigali Heights", { name: "Home", lat: -1.95, lng: 30.09 }, fetcher)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls).toEqual([{ action: "remember", query: "kigali heights", hit: { name: "Kigali Heights", lat: -1.95, lng: 30.09 } }])
  })
})

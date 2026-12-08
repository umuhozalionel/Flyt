import { createClient } from "@supabase/supabase-js"
import { beforeAll, describe, expect, test } from "vitest"
import { buildTestData } from "../fixtures/test-data"
import { LOCAL_TEST_PASSWORD } from "@/lib/local-accounts"
import { placeDistances, placeIds } from "@/lib/places"
import { distanceFare, fareSplit, quoteFare, quoteFareAt, sharedSeatFare } from "@/lib/pricing"
import type { LngLat } from "@/lib/map"
import type { PlaceId, TripType } from "@/lib/types"

// The Postgres fare engine gives the same Rwf amounts as lib/pricing.ts for every audit case:
// every place pair in both directions, both plans, shared seats, the 10/12/15% fee, airport zones and hire.
// Needs the local Supabase (anon key from .env.local or the environment).
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321"
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ""
const db = createClient(url, key, { auth: { persistSession: false } })
// Step 6b: the fare functions answer signed-in people only, so the test signs in as a seeded customer.
beforeAll(async () => {
  if (!key) return
  const { error } = await db.auth.signInWithPassword({ email: "rider-1@flyt.test", password: LOCAL_TEST_PASSWORD })
  if (error) throw new Error(`sign-in: ${error.message}`)
})
const seed = buildTestData()
const plans = seed.pricing.plans

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args)
  if (error) throw new Error(`${name}: ${error.message}`)
  return data as T
}

describe("fare parity: Postgres = lib/pricing.ts", () => {
  test.skipIf(!key)("distance fare and shared seat, every pair, both plans", async () => {
    let checked = 0
    for (const plan of plans) {
      for (const row of placeDistances) {
        const args = { p_km: row.km, p_first_km: plan.firstKm, p_per_km: plan.perKm }
        expect(await rpc<number>("distance_fare", args)).toBe(distanceFare(row.km, plan))
        expect(await rpc<number>("shared_seat_fare", { ...args, p_percent: plan.sharedSeatPercent })).toBe(sharedSeatFare(row.km, plan))
        checked += 2
      }
      // Under 1 km pays the first km.
      expect(await rpc<number>("distance_fare", { p_km: 0.5, p_first_km: plan.firstKm, p_per_km: plan.perKm })).toBe(distanceFare(0.5, plan))
    }
    expect(checked).toBe(180)
  })

  test.skipIf(!key)("platform fee at 10, 12 and 15%, including halves", async () => {
    for (const fare of [630, 1575, 2700, 3450, 3825, 4200, 8325, 8500, 12000, 104015]) {
      for (const percent of [10, 12, 15]) expect(await rpc<number>("platform_fee", { p_fare: fare, p_percent: percent })).toBe(fareSplit(fare, percent).platformFee)
    }
  })

  test.skipIf(!key)("full quotes with the active plan: private, shared, airport zones and fallback, hire", async () => {
    const firm = seed.firms.find((item) => item.id === "firm-2")!
    const cases: { type: TripType; pickup: PlaceId; dropoff: PlaceId; qty?: number }[] = []
    for (const from of placeIds) for (const to of placeIds) {
      if (from === to) continue
      cases.push({ type: "private", pickup: from, dropoff: to }, { type: "shared_commute", pickup: from, dropoff: to })
      if (from === "airport" || to === "airport") cases.push({ type: "airport", pickup: from, dropoff: to })
    }
    for (const qty of [1, 2, 3]) cases.push({ type: "hourly", pickup: "kacyiru", dropoff: "kacyiru", qty }, { type: "daily", pickup: "remera", dropoff: "kcc", qty })
    for (const item of cases) {
      const ts = quoteFare({ type: item.type, pickup: item.pickup, dropoff: item.dropoff, hireQuantity: item.qty, firm }, seed.pricing)
      const pg = await rpc<{ fare: number; distanceKm: number; planName: string; rule: string }>("fare_quote", { p_type: item.type, p_pickup: item.pickup, p_dropoff: item.dropoff, p_hire_quantity: item.qty ?? null, p_firm: firm.id })
      expect({ ...pg, distanceKm: Number(pg.distanceKm) }, `${item.type} ${item.pickup}→${item.dropoff}`).toEqual(ts)
    }
    expect(cases.length).toBe(90 + 90 + 18 + 6)
  })

  // Step 4: fares between picked points (straight km x road factor 1.3). Points across Rwanda, near the airport
  // (zone prices and their 3 km limit), short rides, hire, and two points outside Rwanda.
  test.skipIf(!key)("Step 4: point fares, Postgres = quoteFareAt", async () => {
    const firm = seed.firms.find((item) => item.id === "firm-2")!
    const points: Record<string, LngLat> = {
      kimihurura: [30.092, -1.953], gisozi: [30.07, -1.92], airportGate: [30.1385, -1.9672], remeraSide: [30.1135, -1.9585],
      kicukiroFar: [30.1044, -1.999], musanze: [29.6344, -1.4996], huye: [29.7394, -2.5967], rubavu: [29.2564, -1.702],
      kicukiroNear: [30.105, -1.972], nyamata: [30.0917, -2.1486], kacyiruNear: [30.0872, -1.9383], kacyiruNear2: [30.0874, -1.9384],
    }
    const names = Object.keys(points)
    let checked = 0
    for (const from of names) for (const to of names) {
      if (from === to) continue
      for (const type of ["private", "shared_commute", "airport", "hourly"] as TripType[]) {
        let ts: unknown
        try {
          ts = quoteFareAt({ type, pickup: points[from], dropoff: points[to], hireQuantity: type === "hourly" ? 2 : undefined, firm, roadFactor: 1.3 }, seed.pricing)
        } catch (error) {
          ts = { error: (error as Error).message }
        }
        const { data, error } = await db.rpc("fare_quote_at", {
          p_type: type, p_pickup_lat: points[from][1], p_pickup_lng: points[from][0], p_dropoff_lat: points[to][1], p_dropoff_lng: points[to][0],
          p_hire_quantity: type === "hourly" ? 2 : null, p_firm: firm.id,
        })
        const pg = error ? { error: error.message } : { ...(data as Record<string, unknown>), distanceKm: Number((data as { distanceKm: number }).distanceKm) }
        expect(pg, `${type} ${from}→${to}`).toEqual(ts)
        checked++
      }
    }
    expect(checked).toBe(12 * 11 * 4)
    for (const outside of [[29.2228, -1.6792], [30.0959, -2.5847]] as LngLat[]) {
      const { error } = await db.rpc("fare_quote_at", { p_type: "private", p_pickup_lat: outside[1], p_pickup_lng: outside[0], p_dropoff_lat: -1.9441, p_dropoff_lng: 30.0619 })
      expect(error?.message).toBe("Flyt works only inside Rwanda")
    }
  })
})

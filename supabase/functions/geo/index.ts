// Step 13: place search by name (Photon) and road distance (openrouteservice), on the server.
// - search: Photon (free, OpenStreetMap data, no key), Rwanda only, cached 30 days in geo_search_cache.
// - route: openrouteservice driving distance with ORS_API_KEY (a Supabase secret, never in the browser). The result is
//   stored in route_quotes, where the booking functions in Postgres look it up, so a browser can't send its own km.
//   No key, or ORS fails: { source: "estimated" } and the app uses straight km x the road factor.
// No npm imports (the local edge runtime can't fetch them); only the shared helpers next to this file.
import { cleanQuery, MIN_QUERY, parsePhoton, parseRoute, pointOf, RWANDA_BBOX, type PlaceHit } from "./photon.ts"

const url = Deno.env.get("SUPABASE_URL") ?? ""
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
const orsKey = Deno.env.get("ORS_API_KEY") ?? ""
const PHOTON_URL = "https://photon.komoot.io/api/"
const ORS_URL = "https://api.heigit.org/openrouteservice/v2/directions/driving-car"
const CACHE_DAYS = 30
const ROUTE_REUSE_MINUTES = 30
const TIMEOUT_MS = 5000

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
  "access-control-allow-methods": "POST, OPTIONS",
}
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json" } })

// A simple limit per caller address on each running copy: 60 searches and 30 routes a minute.
const calls = new Map<string, number[]>()
function tooMany(key: string, limit: number) {
  const now = Date.now()
  const recent = (calls.get(key) ?? []).filter((at) => now - at < 60_000)
  recent.push(now)
  calls.set(key, recent)
  if (calls.size > 5000) calls.clear()
  return recent.length > limit
}

function rest(path: string, init: RequestInit = {}) {
  return fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json", ...(init.headers ?? {}) },
  })
}

async function timed(input: string, init: RequestInit = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

async function search(query: string): Promise<{ results: PlaceHit[]; cached?: boolean } | undefined> {
  const since = new Date(Date.now() - CACHE_DAYS * 86_400_000).toISOString()
  const cached = await rest(`geo_search_cache?select=results&query=eq.${encodeURIComponent(query)}&created_at=gte.${encodeURIComponent(since)}`).catch(() => undefined)
  const rows = cached?.ok ? ((await cached.json()) as { results: PlaceHit[] }[]) : []
  if (rows[0]) return { results: rows[0].results, cached: true }
  const response = await timed(`${PHOTON_URL}?q=${encodeURIComponent(query)}&lang=en&limit=10&bbox=${RWANDA_BBOX}`, { headers: { accept: "application/json", "user-agent": "Flyt ride app" } }).catch(() => undefined)
  if (!response?.ok) return undefined
  const results = parsePhoton(await response.json().catch(() => undefined))
  await rest("geo_search_cache?on_conflict=query", {
    method: "POST",
    headers: { prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ query, results, created_at: new Date().toISOString() }),
  }).catch(() => undefined)
  return { results }
}

const round5 = (value: number) => Math.round(value * 1e5) / 1e5

async function route(from: { lat: number; lng: number }, to: { lat: number; lng: number }) {
  const ends = { from_lat: round5(from.lat), from_lng: round5(from.lng), to_lat: round5(to.lat), to_lng: round5(to.lng) }
  // The same two points asked again soon: reuse the stored route (the free ORS plan allows 2,000 a day).
  const since = new Date(Date.now() - ROUTE_REUSE_MINUTES * 60_000).toISOString()
  const filter = Object.entries(ends).map(([key, value]) => `${key}=eq.${value}`).join("&")
  const existing = await rest(`route_quotes?select=id,km,minutes&${filter}&created_at=gte.${encodeURIComponent(since)}&order=created_at.desc&limit=1`).catch(() => undefined)
  const found = existing?.ok ? ((await existing.json()) as { id: string; km: number; minutes: number }[])[0] : undefined
  if (found) return { id: found.id, km: Number(found.km), minutes: found.minutes, source: "road" }
  if (!orsKey) return { source: "estimated", reason: "no_key" }
  const response = await timed(ORS_URL, {
    method: "POST",
    headers: { authorization: orsKey, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ coordinates: [[from.lng, from.lat], [to.lng, to.lat]] }),
  }).catch(() => undefined)
  const parsed = response?.ok ? parseRoute(await response.json().catch(() => undefined)) : undefined
  if (!parsed) return { source: "estimated", reason: "no_route" }
  const saved = await rest("route_quotes", { method: "POST", headers: { prefer: "return=representation" }, body: JSON.stringify({ ...ends, km: parsed.km, minutes: parsed.minutes }) }).catch(() => undefined)
  const row = saved?.ok ? ((await saved.json()) as { id: string }[])[0] : undefined
  if (!row) return { source: "estimated", reason: "not_saved" }
  return { id: row.id, km: parsed.km, minutes: parsed.minutes, source: "road" }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors })
  if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405)
  const caller = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local"
  const input = (await request.json().catch(() => ({}))) as { action?: string; query?: string; from?: unknown; to?: unknown }
  try {
    if (input.action === "search") {
      if (tooMany(`s:${caller}`, 60)) return reply({ error: "Too many searches. Wait a minute" }, 429)
      const query = cleanQuery(input.query)
      if (query.length < MIN_QUERY) return reply({ results: [] })
      const found = await search(query)
      return found ? reply(found) : reply({ error: "Search is not available right now" }, 502)
    }
    if (input.action === "route") {
      if (tooMany(`r:${caller}`, 30)) return reply({ source: "estimated", reason: "busy" })
      const from = pointOf(input.from)
      const to = pointOf(input.to)
      if (!from || !to) return reply({ error: "Flyt works only inside Rwanda" }, 400)
      return reply(await route(from, to))
    }
    return reply({ error: "Unknown action" }, 400)
  } catch {
    return reply({ error: "Something went wrong. Try again in a minute" }, 500)
  }
})

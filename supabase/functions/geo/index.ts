// Step 13: place search by name and road distance (openrouteservice), on the server.
// - search: our own places first (public.osm_places, Rwanda's named places from OpenStreetMap, loaded by
//   `npm run places:import`), answered at once. Fewer than 3: Photon too (3 s at most, cached 30 days), merged.
//   Photon slow or down: our own places still answer.
// - lookup: the person pressed Search with no good result: one Nominatim search (allowed on a submit, never as they
//   type; at most one a second, cached 30 days).
// - remember: a picked result is kept (our places count the pick; a Photon or Nominatim result is saved as our place).
// - route: openrouteservice driving distance with ORS_API_KEY (a Supabase secret, never in the browser). The result is
//   stored in route_quotes, where the booking functions in Postgres look it up, so a browser can't send its own km.
//   No key, or ORS fails: { source: "estimated" } and the app uses straight km x the road factor.
// No npm imports (the local edge runtime can't fetch them); only the shared helpers next to this file.
import { ATTRIBUTION, cleanQuery, mergeHits, MIN_QUERY, parseNominatim, parsePhoton, parseRoute, pointOf, RWANDA_BBOX, type PlaceHit } from "./photon.ts"

const url = Deno.env.get("SUPABASE_URL") ?? ""
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
const orsKey = Deno.env.get("ORS_API_KEY") ?? ""
const PHOTON_URL = "https://photon.komoot.io/api/"
const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
/** Ask Photon only when our own places give fewer than this. */
const ENOUGH_OWN = 3
const PHOTON_MS = 3000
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

async function timed(input: string, init: RequestInit = {}, ms = TIMEOUT_MS) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

/** Our own places that match (the database search; empty when it can't be reached). */
async function ownPlaces(query: string): Promise<PlaceHit[]> {
  const response = await rest("rpc/search_osm_places", { method: "POST", body: JSON.stringify({ p_query: query, p_limit: 6 }) }).catch(() => undefined)
  const rows = response?.ok ? ((await response.json().catch(() => [])) as PlaceHit[]) : []
  return Array.isArray(rows) ? rows.map((row) => ({ ...row, source: "flyt" as const })) : []
}

async function cachedResults(key: string): Promise<PlaceHit[] | undefined> {
  const since = new Date(Date.now() - CACHE_DAYS * 86_400_000).toISOString()
  const cached = await rest(`geo_search_cache?select=results&query=eq.${encodeURIComponent(key)}&created_at=gte.${encodeURIComponent(since)}`).catch(() => undefined)
  const rows = cached?.ok ? ((await cached.json()) as { results: PlaceHit[] }[]) : []
  return rows[0]?.results
}

async function keepResults(key: string, results: PlaceHit[]) {
  await rest("geo_search_cache?on_conflict=query", {
    method: "POST",
    headers: { prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ query: key, results, created_at: new Date().toISOString() }),
  }).catch(() => undefined)
}

/** Photon results for the text (cached), or undefined when Photon doesn't answer within 3 s. */
async function photon(query: string): Promise<PlaceHit[] | undefined> {
  const cached = await cachedResults(query)
  if (cached) return cached
  const response = await timed(`${PHOTON_URL}?q=${encodeURIComponent(query)}&lang=en&limit=10&bbox=${RWANDA_BBOX}`, { headers: { accept: "application/json", "user-agent": "Flyt ride app" } }, PHOTON_MS).catch(() => undefined)
  if (!response?.ok) return undefined
  const results = parsePhoton(await response.json().catch(() => undefined))
  await keepResults(query, results)
  return results
}

/** Our places first; Photon only when they are fewer than 3. undefined only when nothing can answer at all. */
async function search(query: string, usePhoton: boolean): Promise<{ results: PlaceHit[]; attribution: string } | undefined> {
  const own = await ownPlaces(query)
  if (own.length >= ENOUGH_OWN || !usePhoton) return { results: own, attribution: ATTRIBUTION }
  const more = await photon(query)
  if (!more && !own.length) return undefined
  return { results: mergeHits(own, more ?? []), attribution: ATTRIBUTION }
}

// Nominatim's rules: at most one search a second for the whole app, a real user agent, no searching as people type.
let lastNominatim = 0
async function lookup(query: string): Promise<{ results: PlaceHit[]; attribution: string } | undefined> {
  const own = await ownPlaces(query)
  const key = `n:${query}`.slice(0, 80)
  let found = await cachedResults(key)
  if (!found) {
    const wait = lastNominatim + 1100 - Date.now()
    if (wait > 1100) return own.length ? { results: own, attribution: ATTRIBUTION } : undefined
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    lastNominatim = Date.now()
    const params = new URLSearchParams({ q: query, format: "jsonv2", countrycodes: "rw", limit: "6", addressdetails: "1", "accept-language": "en" })
    const response = await timed(`${NOMINATIM_URL}?${params}`, { headers: { accept: "application/json", "user-agent": "Flyt ride app (Kigali)" } }).catch(() => undefined)
    if (!response?.ok) return own.length ? { results: own, attribution: ATTRIBUTION } : undefined
    found = parseNominatim(await response.json().catch(() => undefined))
    await keepResults(key, found)
  }
  return { results: mergeHits(own, found), attribution: ATTRIBUTION }
}

/** A picked result: our place counts the pick; a Photon or Nominatim one is saved only if that search really gave it. */
async function remember(query: string, hit: PlaceHit | undefined) {
  if (!hit || typeof hit.name !== "string" || !pointOf(hit)) return
  if (hit.id && /^[nwr]\d+$/.test(hit.id)) {
    await rest("rpc/note_place_pick", { method: "POST", body: JSON.stringify({ p_place: { id: hit.id } }) }).catch(() => undefined)
    return
  }
  const lists = await Promise.all([cachedResults(query), cachedResults(`n:${query}`.slice(0, 80))])
  const given = lists.flatMap((list, index) => (list ?? []).map((item) => ({ ...item, source: item.source ?? (index ? "nominatim" : "photon") })))
  const match = given.find((item) => item.name === hit.name && Math.abs(item.lat - hit.lat) < 1e-5 && Math.abs(item.lng - hit.lng) < 1e-5)
  if (!match) return
  await rest("rpc/note_place_pick", { method: "POST", body: JSON.stringify({ p_place: match }) }).catch(() => undefined)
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
  const input = (await request.json().catch(() => ({}))) as { action?: string; query?: string; from?: unknown; to?: unknown; hit?: PlaceHit; photon?: boolean }
  // Tests only: with the service key, { photon: false } answers from our own places alone.
  const usePhoton = !(input.photon === false && serviceKey && request.headers.get("authorization") === `Bearer ${serviceKey}`)
  try {
    if (input.action === "search") {
      if (tooMany(`s:${caller}`, 60)) return reply({ error: "Too many searches. Wait a minute" }, 429)
      const query = cleanQuery(input.query)
      if (query.length < MIN_QUERY) return reply({ results: [] })
      const found = await search(query, usePhoton)
      return found ? reply(found) : reply({ error: "Search is not available right now" }, 502)
    }
    if (input.action === "lookup") {
      if (tooMany(`l:${caller}`, 10)) return reply({ error: "Too many searches. Wait a minute" }, 429)
      const query = cleanQuery(input.query)
      if (query.length < MIN_QUERY) return reply({ results: [] })
      const found = await lookup(query)
      return found ? reply(found) : reply({ error: "Search is not available right now" }, 502)
    }
    if (input.action === "remember") {
      if (tooMany(`m:${caller}`, 30)) return reply({ ok: false }, 429)
      await remember(cleanQuery(input.query), input.hit)
      return reply({ ok: true })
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

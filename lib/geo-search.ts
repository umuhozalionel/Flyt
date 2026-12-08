import { dataSource, supabaseAnonKey, supabaseUrl } from "./config"
import { straightKm } from "./gps"
import type { LngLat } from "./map"
import { inRwanda } from "./rwanda-border"
import type { PlaceHit, RouteResult } from "./types"

// Step 13: search by name and road distance go through our server (the geo edge function), never straight from the
// browser to Photon or openrouteservice: the ORS key stays on the server and the server caches every search.
// Local data (no backend) uses the local Supabase when the app runs on this computer; elsewhere it has no server, so
// search covers our own places only and every distance is estimated.

const SEARCH_CACHE_MS = 10 * 60_000
const ROUTE_CACHE_MS = 30 * 60_000
/** A route still fits the picked points when both ends are within 50 m (app.road_route). */
const SAME_POINT_KM = 0.05
const TIMEOUT_MS = 6000

/** The geo function's address, or undefined when there is no server to ask. */
export function geoUrl(): string | undefined {
  if (dataSource === "supabase" || process.env.NEXT_PUBLIC_SUPABASE_URL) return `${supabaseUrl}/functions/v1/geo`
  if (typeof window !== "undefined" && /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname)) return `${supabaseUrl}/functions/v1/geo`
  return undefined
}

async function callGeo<T>(body: Record<string, unknown>, fetcher: typeof fetch): Promise<T | undefined> {
  const url = geoUrl()
  if (!url) return undefined
  const controller = typeof AbortController === "undefined" ? undefined : new AbortController()
  const timer = setTimeout(() => controller?.abort(), TIMEOUT_MS)
  try {
    const response = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(supabaseAnonKey ? { apikey: supabaseAnonKey } : {}) },
      body: JSON.stringify(body),
      signal: controller?.signal,
    })
    if (!response.ok) return undefined
    return (await response.json()) as T
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

/** The text as searched (same as cleanQuery in the geo function). */
export const searchKey = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase().slice(0, 80)

const searches = new Map<string, { at: number; hits: PlaceHit[] }>()

async function askPlaces(action: "search" | "lookup", text: string, fetcher: typeof fetch): Promise<PlaceHit[] | undefined> {
  const query = searchKey(text)
  if (query.length < 2) return []
  const key = `${action}:${query}`
  const cached = searches.get(key)
  if (cached && Date.now() - cached.at < SEARCH_CACHE_MS) return cached.hits
  const reply = await callGeo<{ results?: PlaceHit[] }>({ action, query }, fetcher)
  if (!reply || !Array.isArray(reply.results)) return undefined
  // Rwanda only, also checked here against the real border (the server checks the box and the country code).
  const hits = reply.results.filter((hit) => Number.isFinite(hit.lat) && Number.isFinite(hit.lng) && inRwanda([hit.lng, hit.lat]))
  searches.set(key, { at: Date.now(), hits })
  if (searches.size > 200) searches.delete(searches.keys().next().value as string)
  return hits
}

/**
 * Places in Rwanda whose name matches, as the person types: our own places (Rwanda's named places from
 * OpenStreetMap) first, Photon added on the server when ours are fewer than 3. Cached here 10 minutes.
 * undefined when the server can't be reached: the screen then shows our quick-pick places that match.
 */
export function searchPlaces(text: string, fetcher: typeof fetch = fetch): Promise<PlaceHit[] | undefined> {
  return askPlaces("search", text, fetcher)
}

/** The person pressed Search with no good result: our places plus one Nominatim search on the server. */
export function lookupPlaces(text: string, fetcher: typeof fetch = fetch): Promise<PlaceHit[] | undefined> {
  return askPlaces("lookup", text, fetcher)
}

/** A picked search result, kept on the server so the next search finds it at once. Never waits or fails loudly. */
export function rememberPlace(text: string, hit: PlaceHit, fetcher: typeof fetch = fetch) {
  if (!hit.source || !geoUrl()) return
  void callGeo({ action: "remember", query: searchKey(text), hit: { id: hit.id, name: hit.name, area: hit.area, district: hit.district, lat: hit.lat, lng: hit.lng } }, fetcher)
}

/** A result that fits what was typed: every word typed starts a word of the name ("kanombe hosp" fits). */
export function goodMatch(text: string, hits: Pick<PlaceHit, "name">[]) {
  const words = searchKey(text).split(" ").filter(Boolean)
  if (!words.length) return false
  return hits.some((hit) => {
    const nameWords = hit.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/)
    return words.every((word) => nameWords.some((part) => part.startsWith(word)))
  })
}

const routes: { at: number; from: LngLat; to: LngLat; result: RouteResult }[] = []
const near = (a: LngLat, b: LngLat) => straightKm(a, b) <= SAME_POINT_KM

/** A road route fetched in the last 30 minutes for these points, if any (local data prices from it, like Postgres). */
export function knownRoute(from: LngLat, to: LngLat): { km: number; minutes: number } | undefined {
  const found = routes.find((item) => Date.now() - item.at < ROUTE_CACHE_MS && near(item.from, from) && near(item.to, to) && item.result.source === "road")
  return found && found.result.source === "road" ? { km: found.result.km, minutes: found.result.minutes } : undefined
}

/**
 * Road km and minutes between two points (openrouteservice through our server, which stores them for the booking).
 * { source: "estimated" } when there is no key, no route or no server: fares then use straight km x the road factor.
 */
export async function getRoute(from: LngLat, to: LngLat, fetcher: typeof fetch = fetch): Promise<RouteResult> {
  if (!inRwanda(from) || !inRwanda(to)) return { source: "estimated" }
  const known = knownRoute(from, to)
  if (known) return { source: "road", ...known }
  const reply = await callGeo<{ source?: string; km?: number; minutes?: number }>({ action: "route", from: { lat: from[1], lng: from[0] }, to: { lat: to[1], lng: to[0] } }, fetcher)
  const result: RouteResult =
    reply?.source === "road" && typeof reply.km === "number" && reply.km > 0 && typeof reply.minutes === "number" ? { source: "road", km: reply.km, minutes: reply.minutes } : { source: "estimated" }
  if (result.source === "road") {
    routes.unshift({ at: Date.now(), from, to, result })
    routes.length = Math.min(routes.length, 50)
  }
  return result
}

/** For tests: forget cached searches and routes. */
export function resetGeoCache() {
  searches.clear()
  routes.length = 0
}

/** "Kimihurura, Gasabo": a search result's area and district, without repeats. */
export function hitDetail(hit: Pick<PlaceHit, "area" | "district" | "name">) {
  return [hit.area, hit.district].filter((part, index, all): part is string => !!part && part !== hit.name && all.indexOf(part) === index).join(", ")
}

/** What a picked search result puts in the address: "Kigali Heights, Kimihurura, Gasabo". */
export function hitAddress(hit: PlaceHit) {
  return [hit.name, hitDetail(hit)].filter(Boolean).join(", ").slice(0, 200)
}

/** Our own places, saved places and recent places that match the text (used with or without the server). */
export function matchLocal<T extends { name: string; area?: string; district?: string }>(text: string, items: T[]): T[] {
  const query = searchKey(text)
  if (query.length < 2) return []
  return items.filter((item) => [item.name, item.area, item.district].some((part) => part?.toLowerCase().includes(query)))
}

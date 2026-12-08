// Step 13: pure helpers for the geo function (no imports, so the edge function and the unit tests share them).

/** Rwanda's box for Photon (west, south, east, north). Results are also checked for country code RW. */
export const RWANDA_BBOX = "28.85,-2.85,30.9,-1.04"
export const MAX_RESULTS = 6
export const MIN_QUERY = 2

export interface PlaceHit {
  name: string
  area?: string
  district?: string
  lat: number
  lng: number
  /** Our own places (OpenStreetMap ids n.., w.., r.., or p:.. for picked ones). */
  id?: string
  kind?: string
  /** Where the hit came from: our database, Photon or Nominatim. */
  source?: "flyt" | "photon" | "nominatim"
}

/** Shown under the results: every list comes from OpenStreetMap data. */
export const ATTRIBUTION = "© OpenStreetMap contributors"
/** Search results kept on screen. */
export const MAX_MERGED = 8

type PhotonFeature = { geometry?: { coordinates?: unknown }; properties?: Record<string, unknown> }

/** The text as searched and as a cache key: trimmed, single spaces, lower case, at most 80 characters. */
export function cleanQuery(text: unknown): string {
  return String(text ?? "").replace(/\s+/g, " ").trim().toLowerCase().slice(0, 80)
}

const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined)

/** Inside Rwanda's box (the database and the fare check the real border again at booking). */
export function inRwandaBox(lat: number, lng: number) {
  return lat >= -2.85 && lat <= -1.04 && lng >= 28.85 && lng <= 30.9
}

/**
 * Photon results as places: name, area (sector, suburb or street), district (Photon's county or city). Only Rwanda
 * (country code RW, inside the box), no duplicates, at most 6.
 */
export function parsePhoton(reply: unknown): PlaceHit[] {
  const features = (reply as { features?: PhotonFeature[] } | undefined)?.features
  if (!Array.isArray(features)) return []
  const hits: PlaceHit[] = []
  const seen = new Set<string>()
  for (const feature of features) {
    const props = feature?.properties ?? {}
    const coords = feature?.geometry?.coordinates
    if (!Array.isArray(coords) || typeof coords[0] !== "number" || typeof coords[1] !== "number") continue
    const [lng, lat] = coords as [number, number]
    if (str(props.countrycode)?.toUpperCase() !== "RW" || !inRwandaBox(lat, lng)) continue
    const street = str(props.street) ? `${str(props.street)}${str(props.housenumber) ? ` ${str(props.housenumber)}` : ""}` : undefined
    const name = str(props.name) ?? street
    if (!name) continue
    const district = str(props.county) ?? str(props.city) ?? str(props.state)
    const area = [str(props.district), str(props.locality), name === street ? undefined : street, str(props.city)].find((part) => part && part !== name && part !== district)
    const key = `${name}|${district ?? ""}|${lat.toFixed(3)},${lng.toFixed(3)}`
    if (seen.has(key)) continue
    seen.add(key)
    hits.push({ name: name.slice(0, 120), ...(area ? { area: area.slice(0, 80) } : {}), ...(district ? { district: district.slice(0, 80) } : {}), lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), source: "photon" })
    if (hits.length >= MAX_RESULTS) break
  }
  return hits
}

/** Road km and minutes from an openrouteservice directions reply, or undefined when it has no route. */
export function parseRoute(reply: unknown): { km: number; minutes: number } | undefined {
  const summary = (reply as { routes?: { summary?: { distance?: unknown; duration?: unknown } }[] } | undefined)?.routes?.[0]?.summary
  const meters = Number(summary?.distance)
  const seconds = Number(summary?.duration)
  if (!Number.isFinite(meters) || meters <= 0 || !Number.isFinite(seconds) || seconds < 0) return undefined
  return { km: Math.round(meters / 100) / 10, minutes: Math.max(1, Math.round(seconds / 60)) }
}

/** A point from the request, or undefined when it is not a number pair inside Rwanda's box. */
export function pointOf(value: unknown): { lat: number; lng: number } | undefined {
  const point = value as { lat?: unknown; lng?: unknown } | undefined
  const lat = Number(point?.lat)
  const lng = Number(point?.lng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !inRwandaBox(lat, lng)) return undefined
  return { lat, lng }
}

/** Two hits for the same place: same name (any case) within 300 m. */
export function samePlace(a: PlaceHit, b: PlaceHit) {
  if (a.name.toLowerCase() !== b.name.toLowerCase()) return false
  const dLat = (a.lat - b.lat) * 111_320
  const dLng = (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180)
  return Math.hypot(dLat, dLng) < 300
}

/** Our own places first, then the others that are not the same place, at most 8. */
export function mergeHits(own: PlaceHit[], other: PlaceHit[]): PlaceHit[] {
  const out = [...own]
  for (const hit of other) if (!out.some((kept) => samePlace(kept, hit))) out.push(hit)
  return out.slice(0, MAX_MERGED)
}

type NominatimItem = { lat?: unknown; lon?: unknown; name?: unknown; display_name?: unknown; address?: Record<string, unknown> }

/** Nominatim search results as places (Rwanda only, inside the box, no duplicates, at most 6). */
export function parseNominatim(reply: unknown): PlaceHit[] {
  if (!Array.isArray(reply)) return []
  const hits: PlaceHit[] = []
  for (const item of reply as NominatimItem[]) {
    const lat = Number(item?.lat)
    const lng = Number(item?.lon)
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !inRwandaBox(lat, lng)) continue
    const address = item.address ?? {}
    if (str(address.country_code) && str(address.country_code)?.toLowerCase() !== "rw") continue
    const name = str(item.name) ?? str(item.display_name)?.split(",")[0]?.trim()
    if (!name) continue
    const district = str(address.county) ?? str(address.city_district) ?? str(address.state_district) ?? str(address.city)
    const area = [str(address.suburb), str(address.neighbourhood), str(address.quarter), str(address.village), str(address.road)].find((part) => part && part !== name && part !== district)
    const hit: PlaceHit = { name: name.slice(0, 120), ...(area ? { area: area.slice(0, 80) } : {}), ...(district ? { district: district.slice(0, 80) } : {}), lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), source: "nominatim" }
    if (hits.some((kept) => samePlace(kept, hit))) continue
    hits.push(hit)
    if (hits.length >= MAX_RESULTS) break
  }
  return hits
}

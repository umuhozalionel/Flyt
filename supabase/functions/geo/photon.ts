// Step 13: pure helpers for the geo function (no imports, so the edge function and the unit tests share them).

/** Rwanda's box for Photon (west, south, east, north). Results are also checked for country code RW. */
export const RWANDA_BBOX = "28.85,-2.85,30.9,-1.04"
export const MAX_RESULTS = 6
export const MIN_QUERY = 2

export interface PlaceHit { name: string; area?: string; district?: string; lat: number; lng: number }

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
    hits.push({ name: name.slice(0, 120), ...(area ? { area: area.slice(0, 80) } : {}), ...(district ? { district: district.slice(0, 80) } : {}), lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) })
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

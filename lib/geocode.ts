import { nearestPlace, type LngLat } from "./map"
import { straightKm } from "./gps"
import { placeName, places } from "./places"

// Step 4: an address for a point the customer picked. Public OpenStreetMap Nominatim (free; its rules: at most one
// request a second, results cached, OSM attribution shown, no lookups while typing). Only called once the pin stops.
// If it fails, is slow or is not allowed, the app shows "Near <place>" instead, from our own lists below.

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/reverse"
const MIN_GAP_MS = 1100
const TIMEOUT_MS = 4000
const CACHE_KEY = "flyt-addresses"
const CACHE_SIZE = 200

/** Towns across Rwanda (district centres), only to name a point far from our Kigali places ("Near Musanze"). */
const towns: { name: string; lng: number; lat: number }[] = [
  { name: "Musanze", lng: 29.6344, lat: -1.4996 },
  { name: "Rubavu", lng: 29.2564, lat: -1.702 },
  { name: "Huye", lng: 29.7394, lat: -2.5967 },
  { name: "Muhanga", lng: 29.7563, lat: -2.0845 },
  { name: "Rwamagana", lng: 30.4347, lat: -1.9487 },
  { name: "Nyagatare", lng: 30.3269, lat: -1.2978 },
  { name: "Rusizi", lng: 28.9075, lat: -2.4846 },
  { name: "Karongi", lng: 29.348, lat: -2.0603 },
  { name: "Nyanza", lng: 29.7509, lat: -2.3517 },
  { name: "Kayonza", lng: 30.5087, lat: -1.8986 },
  { name: "Gicumbi", lng: 30.0675, lat: -1.5763 },
  { name: "Bugesera", lng: 30.1517, lat: -2.2167 },
  { name: "Ngoma", lng: 30.5417, lat: -2.1567 },
  { name: "Kirehe", lng: 30.715, lat: -2.2667 },
  { name: "Nyamagabe", lng: 29.4833, lat: -2.4667 },
  { name: "Nyamasheke", lng: 29.1, lat: -2.3333 },
  { name: "Ngororero", lng: 29.6167, lat: -1.8667 },
  { name: "Rulindo", lng: 29.9833, lat: -1.7333 },
  { name: "Gakenke", lng: 29.7833, lat: -1.6833 },
  { name: "Burera", lng: 29.8333, lat: -1.4667 },
  { name: "Gatsibo", lng: 30.4333, lat: -1.5833 },
  { name: "Kamonyi", lng: 29.9, lat: -2.0333 },
  { name: "Ruhango", lng: 29.7833, lat: -2.2333 },
  { name: "Gisagara", lng: 29.85, lat: -2.6167 },
  { name: "Nyaruguru", lng: 29.5333, lat: -2.65 },
  { name: "Rutsiro", lng: 29.3333, lat: -1.9333 },
  { name: "Nyabihu", lng: 29.5167, lat: -1.6667 },
]

/** Further than this from all our Kigali places, a point is named after the nearest town instead. */
const PLACE_NAME_KM = 6

/** The fallback name: the nearest of our places, or of the towns above when far from Kigali. */
export function nearName(point: LngLat): string {
  const place = nearestPlace(point)
  const placeKm = straightKm(pointOfPlace(place) ?? point, point)
  if (placeKm <= PLACE_NAME_KM) return placeName(place)
  let best = towns[0]
  let bestKm = Infinity
  for (const town of towns) {
    const km = straightKm([town.lng, town.lat], point)
    if (km < bestKm) {
      best = town
      bestKm = km
    }
  }
  return bestKm < placeKm ? best.name : placeName(place)
}

function pointOfPlace(id: string): LngLat | undefined {
  const match = places.find((item) => item.id === id)
  return match?.lat != null && match.lng != null ? [match.lng, match.lat] : undefined
}

/** Short address text from a Nominatim reply: road (with number), then the area, then the town. At most 3 parts. */
export function addressText(reply: { name?: string; address?: Record<string, string> } | undefined): string | undefined {
  const address = reply?.address ?? {}
  const road = address.road ? `${address.road}${address.house_number ? ` ${address.house_number}` : ""}` : undefined
  const name = reply?.name && reply.name !== address.road ? reply.name : undefined
  const area = address.neighbourhood ?? address.suburb ?? address.quarter ?? address.village ?? address.hamlet
  const town = address.city ?? address.town ?? address.county ?? address.state_district
  const parts: string[] = []
  for (const part of [name, road, area, town]) {
    const clean = part?.trim()
    if (clean && !parts.includes(clean)) parts.push(clean)
  }
  const text = parts.slice(0, 3).join(", ")
  return text ? text.slice(0, 200) : undefined
}

const cacheKey = ([lng, lat]: LngLat) => `${lat.toFixed(4)},${lng.toFixed(4)}`
const memory = new Map<string, string>()
let loaded = false

function loadCache() {
  if (loaded || typeof window === "undefined") return
  loaded = true
  try {
    const saved = JSON.parse(window.localStorage.getItem(CACHE_KEY) ?? "[]") as [string, string][]
    for (const [key, value] of saved) memory.set(key, value)
  } catch {
    // Storage blocked or broken: start empty.
  }
}

function saveCache() {
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify([...memory.entries()].slice(-CACHE_SIZE)))
  } catch {
    // Storage full or blocked: the memory copy still works for this visit.
  }
}

let lastCall = 0
let queue: Promise<unknown> = Promise.resolve()

/**
 * The address of a point, or undefined when the lookup fails (the caller shows "Near <place>").
 * Cached (about 11 m), and at most one request a second however often it is called.
 */
export function reverseGeocode(point: LngLat, fetcher: typeof fetch = fetch): Promise<string | undefined> {
  loadCache()
  const key = cacheKey(point)
  const cached = memory.get(key)
  if (cached) return Promise.resolve(cached)
  const run = queue.then(async () => {
    const again = memory.get(key)
    if (again) return again
    const wait = lastCall + MIN_GAP_MS - Date.now()
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    lastCall = Date.now()
    const controller = typeof AbortController === "undefined" ? undefined : new AbortController()
    const timer = setTimeout(() => controller?.abort(), TIMEOUT_MS)
    try {
      const url = `${NOMINATIM_URL}?format=jsonv2&zoom=18&addressdetails=1&accept-language=en&lat=${point[1].toFixed(6)}&lon=${point[0].toFixed(6)}`
      const response = await fetcher(url, { signal: controller?.signal, headers: { Accept: "application/json" } })
      if (!response.ok) return undefined
      const text = addressText((await response.json()) as { name?: string; address?: Record<string, string> })
      if (text) {
        memory.set(key, text)
        saveCache()
      }
      return text
    } catch {
      return undefined
    } finally {
      clearTimeout(timer)
    }
  })
  queue = run.catch(() => undefined)
  return run
}

/** For tests: forget cached addresses and the rate limit. */
export function resetGeocodeCache() {
  memory.clear()
  lastCall = 0
  loaded = true
}

"use client"

import "maplibre-gl/dist/maplibre-gl.css"
import type { Map as MapLibreMap, Marker, StyleSpecification } from "maplibre-gl"
import { CarFront, LocateFixed, MapPin } from "lucide-react"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { brand } from "@/lib/brand"
import { mapStyleDarkUrl, mapStyleUrl } from "@/lib/config"
import { useT } from "@/lib/i18n"
import { bearing, between, boundsOf, isKigaliNight, KIGALI, KIGALI_ZOOM, placeLngLat, routeLine, toLngLat, type LngLat } from "@/lib/map"
import { placeName, places } from "@/lib/places"
import type { PlaceId } from "@/lib/types"
import { useNow } from "@/lib/use-now"
import { recordMapStatus } from "@/lib/map-status"

// The one map component. Screens never touch MapLibre directly, so the provider can be swapped here.
// Style URLs come from config (OpenFreeMap by default). If the style or its tiles fail to load, the map switches to
// a plain built-in style that draws only our places, so booking still works. Without WebGL it shows a static picture.

export interface MapCar {
  key: string
  position: LngLat
  state?: "free" | "on_trip"
  label?: string
}

/** Step 4: a place id, or a picked point. */
export type MapSpot = PlaceId | LngLat

/**
 * Step 4: picking a point. The map shows a pin fixed at its centre; the person moves the map under it.
 * onMove gets the centre each time the map stops. Changing `at` (or `version`) moves the map there.
 */
export interface MapPick {
  at: LngLat
  version: number
  /** The centre is outside Rwanda: the pin turns red. */
  outside?: boolean
  kind: "pickup" | "dropoff"
  onMove: (center: LngLat) => void
}

export interface MapViewProps {
  pickup?: MapSpot
  dropoff?: MapSpot
  pick?: MapPick
  /** The car on this trip: true puts it near the pickup, or pass its position. */
  car?: boolean | LngLat
  /** Step 7: with the car's live position, the line goes from the car to this stop instead of pickup to drop-off. */
  toward?: MapSpot
  /** Other cars to draw (free cars near the rider, or the fleet in Ops). */
  cars?: MapCar[]
  /** The person's own position, when they shared it. */
  me?: LngLat | null
  /** A pulse at the pickup while a driver is being found. */
  searching?: boolean
  /** Fill the parent (for map-first screens) instead of a rounded card. */
  full?: boolean
  /** Space kept clear of sheets and buttons when fitting the map, in pixels. */
  padding?: { top?: number; bottom?: number; left?: number; right?: number }
  /** Where to centre the map when there is no pickup or own position (for example the driver's zone). */
  center?: LngLat
  /** Change it to fit the map again (for example a "centre on me" button). */
  focus?: number
  /**
   * Step 19: keep the car (and the stop it is heading to) in view as it moves. Moving or zooming the map by hand stops
   * following and shows a "Re-centre" button that starts it again.
   */
  follow?: boolean
  /** Step 19: shown at the top left of the map (the live trip's "Live" or "Estimated position"). */
  badge?: ReactNode
  className?: string
  label?: string
}

// loading: MapLibre is not ready yet; drawing: the map exists (markers can be drawn) while the style loads.
type Mode = "loading" | "drawing" | "tiles" | "fallback" | "static"

const OSM_ATTRIBUTION = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>'
const MOVE_MS = 2900
/** Space kept clear above and below what the map fits (also where the picking pin sits: the middle of the rest). */
const PICK_TOP = 72
const PICK_BOTTOM = 48
const TILE_TIMEOUT_MS = 8000

/** The built-in style used when tiles cannot load: a plain background; our places are drawn on top. */
function fallbackStyle(dark: boolean): StyleSpecification {
  return { version: 8, sources: {}, layers: [{ id: "flyt-background", type: "background", paint: { "background-color": dark ? brand.dark.mapLand : brand.light.mapLand } }] }
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches

/** Dark map at night in Kigali, or when the app itself is dark. */
function useMapDark() {
  const now = useNow(60_000)
  const [themeDark, setThemeDark] = useState(false)
  useEffect(() => {
    const root = document.documentElement
    const read = () => setThemeDark(root.classList.contains("dark"))
    read()
    const observer = new MutationObserver(read)
    observer.observe(root, { attributes: true, attributeFilter: ["class"] })
    return () => observer.disconnect()
  }, [])
  return themeDark || isKigaliNight(now)
}

function element(className: string, html = "") {
  const node = document.createElement("div")
  node.className = className
  node.innerHTML = html
  return node
}

const carSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="2.5" width="12" height="19" rx="4.5" fill="currentColor"/><rect x="8" y="6" width="8" height="4" rx="1.4" style="fill:var(--background)" opacity=".85"/><rect x="8" y="15" width="8" height="3" rx="1.2" style="fill:var(--background)" opacity=".6"/></svg>'

/** Our layers: the route line, and in the built-in style the places too. Added again after each style change. */
const sameSpot = (a: MapSpot, b: MapSpot) => String(toLngLat(a)) === String(toLngLat(b))
const spotKey = (spot: MapSpot | undefined) => (spot === undefined ? "" : Array.isArray(spot) ? spot.map((value) => value.toFixed(5)).join(",") : spot)

function addLayers(map: MapLibreMap, lib: typeof import("maplibre-gl"), trip: { pickup?: MapSpot; dropoff?: MapSpot }, fallback: boolean): Marker[] {
  const { pickup: from, dropoff: to } = trip
  const route = from && to && !sameSpot(from, to) ? routeLine(from, to) : { type: "FeatureCollection" as const, features: [] }
  if (!map.getSource("flyt-route")) map.addSource("flyt-route", { type: "geojson", data: route })
  if (!map.getLayer("flyt-route-casing")) map.addLayer({ id: "flyt-route-casing", type: "line", source: "flyt-route", layout: { "line-cap": "round" }, paint: { "line-color": brand.routeCasing, "line-width": 9, "line-opacity": 0.9 } })
  if (!map.getLayer("flyt-route")) map.addLayer({ id: "flyt-route", type: "line", source: "flyt-route", layout: { "line-cap": "round" }, paint: { "line-color": brand.route, "line-width": 5 } })
  if (!fallback) return []
  return places.map((place) => {
    const node = element("flyt-place", `<span></span>${place.name}`)
    node.setAttribute("aria-hidden", "true")
    return new lib.Marker({ element: node, anchor: "top" }).setLngLat(placeLngLat(place.id)).addTo(map)
  })
}

export function MapView({ pickup: pickupProp, dropoff: dropoffProp, pick, car, toward, cars, me, searching = false, full = false, padding, focus = 0, center, className = "", label, follow = false, badge }: MapViewProps) {
  const t = useT()
  const dark = useMapDark()
  // While picking a point, the trip's pins and route are hidden: the centre pin is the point.
  const pickup = pick ? undefined : pickupProp
  const dropoff = pick ? undefined : dropoffProp
  const pickRef = useRef(pick)
  const holder = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const libRef = useRef<typeof import("maplibre-gl") | null>(null)
  const [mode, setMode] = useState<Mode>("loading")
  const fallbackRef = useRef(false)
  const darkRef = useRef(dark)
  const props = useRef({ pickup, dropoff })
  const pins = useRef<{ pickup?: Marker; dropoff?: Marker; me?: Marker; pulse?: Marker; places: Marker[] }>({ places: [] })
  const carMarkers = useRef(new Map<string, { marker: Marker; from: LngLat; to: LngLat; start: number }>())
  const frame = useRef(0)
  // Step 19: following the car until the person moves the map by hand.
  const [following, setFollowing] = useState(true)
  const [recentred, setRecentred] = useState(0)

  // The trip's car: near the pickup when no position is given (drivers share their zone, not GPS).
  const tripCar: MapCar | undefined = useMemo(() => {
    if (!car) return undefined
    const position = car === true ? between(toLngLat(pickup), toLngLat(dropoff ?? pickup), -0.12) : car
    return { key: "trip-car", position, state: "on_trip" }
  }, [car, pickup, dropoff])
  const allCars = useMemo(() => [...(cars ?? []), ...(tripCar ? [tripCar] : [])], [cars, tripCar])

  // The line: from the live car to its next stop (Step 7), else pickup to drop-off.
  const routeFrom = Array.isArray(car) && toward && !pick ? car : pickup
  const routeTo = Array.isArray(car) && toward && !pick ? toward : dropoff
  useEffect(() => {
    props.current = { pickup: routeFrom, dropoff: routeTo }
  }, [routeFrom, routeTo])
  useEffect(() => {
    pickRef.current = pick
  }, [pick])

  useEffect(() => {
    if (mode === "tiles" || mode === "fallback" || mode === "static") recordMapStatus(mode)
  }, [mode])

  // Create the map once.
  useEffect(() => {
    let cancelled = false
    let timer = 0
    const markers = carMarkers.current
    // Phase 11: the map library is large. Load it once the screen has painted, so the booking sheet shows first.
    const afterPaint = new Promise<void>((resolve) => {
      if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(() => resolve(), { timeout: 1200 })
      else setTimeout(resolve, 200)
    })
    void afterPaint
      .then(() => import("maplibre-gl"))
      .then((lib) => {
        if (cancelled || !holder.current) return
        libRef.current = lib
        // The worker file is copied into public/vendor by scripts/copy-map-worker.mjs.
        if (!lib.getWorkerUrl().startsWith(window.location.origin + "/vendor/")) lib.setWorkerUrl(`${window.location.origin}/vendor/maplibre-gl-worker.mjs`)
        let map: MapLibreMap
        try {
          map = new lib.Map({
            container: holder.current,
            style: darkRef.current ? mapStyleDarkUrl : mapStyleUrl,
            center: KIGALI,
            zoom: KIGALI_ZOOM,
            attributionControl: { compact: true, customAttribution: OSM_ATTRIBUTION },
            fadeDuration: reducedMotion() ? 0 : 250,
            dragRotate: false,
            pitchWithRotate: false,
          })
        } catch {
          setMode("static")
          return
        }
        mapRef.current = map
        setMode((current) => (current === "loading" ? "drawing" : current))
        map.touchZoomRotate.disableRotation()
        let tilesOk = false
        let errors = 0
        const switchToFallback = () => {
          if (fallbackRef.current || cancelled) return
          fallbackRef.current = true
          map.setStyle(fallbackStyle(darkRef.current))
        }
        // Step 19: a drag, pinch or wheel by the person (not our own moves) stops following the car.
        const byHand = (event: { originalEvent?: unknown }) => {
          if (event.originalEvent) setFollowing(false)
        }
        map.on("dragstart", byHand)
        map.on("zoomstart", byHand)
        // Step 4: tell the picker where the centre is each time the map stops.
        map.on("moveend", () => {
          const center = map.getCenter()
          pickRef.current?.onMove([Math.round(center.lng * 1e6) / 1e6, Math.round(center.lat * 1e6) / 1e6])
        })
        map.on("data", (event) => {
          if ("tile" in event && event.tile) tilesOk = true
        })
        map.on("error", (event) => {
          const message = String(event.error?.message ?? "")
          if (/webgl/i.test(message)) return setMode("static")
          if (!tilesOk && ++errors >= 2) switchToFallback()
        })
        timer = window.setTimeout(() => !tilesOk && switchToFallback(), TILE_TIMEOUT_MS)
        map.on("style.load", () => {
          for (const marker of pins.current.places) marker.remove()
          pins.current.places = addLayers(map, lib, props.current, fallbackRef.current)
          setMode(fallbackRef.current ? "fallback" : "tiles")
        })
      })
      .catch(() => setMode("static"))
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      window.cancelAnimationFrame(frame.current)
      markers.clear()
      mapRef.current?.remove()
      mapRef.current = null
    }
  }, [])

  // Dark at night or in dark mode: swap the style (our layers are added back on style.load).
  useEffect(() => {
    darkRef.current = dark
    const map = mapRef.current
    if (!map) return
    map.setStyle(fallbackRef.current ? fallbackStyle(dark) : dark ? mapStyleDarkUrl : mapStyleUrl)
  }, [dark])

  // The route line follows the car without fitting the map again.
  const routeKey = `${spotKey(routeFrom)}|${spotKey(routeTo)}`
  useEffect(() => {
    const map = mapRef.current
    if (!map || mode === "loading" || mode === "static") return
    const source = map.style ? (map.getSource("flyt-route") as import("maplibre-gl").GeoJSONSource | undefined) : undefined
    source?.setData(routeFrom && routeTo && !sameSpot(routeFrom, routeTo) ? routeLine(routeFrom, routeTo) : { type: "FeatureCollection", features: [] })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- routeKey stands for routeFrom and routeTo
  }, [routeKey, mode])

  // Pickup and drop-off pins, and fitting the map to them.
  const fitKey = `${pick ? `pick:${pick.version}` : ""}|${spotKey(pickup)}|${spotKey(dropoff)}|${me ? me.map((value) => value.toFixed(3)).join(",") : ""}|${focus}|${center ? center.map((value) => value.toFixed(2)).join(",") : ""}|${Math.round((padding?.bottom ?? 0) / 40)}`
  useEffect(() => {
    const map = mapRef.current
    const lib = libRef.current
    if (!map || !lib || mode === "loading" || mode === "static") return
    const place = (key: "pickup" | "dropoff", spot: MapSpot | undefined, className: string) => {
      pins.current[key]?.remove()
      pins.current[key] = spot ? new lib.Marker({ element: element(className), anchor: "center" }).setLngLat(toLngLat(spot)).addTo(map) : undefined
    }
    place("pickup", pickup, "flyt-pin flyt-pin-pickup")
    place("dropoff", dropoff, "flyt-pin flyt-pin-dropoff")
    pins.current.me?.remove()
    pins.current.me = me ? new lib.Marker({ element: element("flyt-me"), anchor: "center" }).setLngLat(me).addTo(map) : undefined
    const keep = { top: PICK_TOP + (padding?.top ?? 0), bottom: PICK_BOTTOM + (padding?.bottom ?? 0), left: 40 + (padding?.left ?? 0), right: 40 + (padding?.right ?? 0) }
    // A tall sheet can leave no room to fit both ends (MapLibre then does nothing): keep at least 96 px for the route.
    const height = map.getContainer().clientHeight
    if (!pick && height > 0 && keep.top + keep.bottom > height - 96) keep.bottom = Math.max(PICK_BOTTOM, height - 96 - keep.top)
    const duration = reducedMotion() ? 0 : 900
    const points = [pickup && toLngLat(pickup), dropoff && toLngLat(dropoff)].filter(Boolean) as LngLat[]
    const box = points.length === 2 ? boundsOf(points) : undefined
    try {
      if (pick) map.easeTo({ center: pick.at, zoom: Math.max(map.getZoom(), 15.5), padding: keep, duration })
      else if (box) {
        // fitBounds adds the map's current padding (left by easeTo) to its own: clear it first, or a tall sheet
        // leaves no room and the map does not move.
        map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 })
        map.fitBounds(box, { padding: keep, duration, maxZoom: 14.5 })
      }
      else if (points.length === 1) map.easeTo({ center: points[0], zoom: 14, padding: keep, duration })
      else if (me) map.easeTo({ center: me, zoom: 14, padding: keep, duration })
      else if (center) map.easeTo({ center, zoom: 13.4, padding: keep, duration })
      else map.easeTo({ center: KIGALI, zoom: KIGALI_ZOOM, padding: keep, duration })
    } catch {
      // A container with no size yet: the next change fits it.
    }
    // Only when the places or the person's position change, so panning by hand is not undone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, mode])

  // Step 19: follow the car: keep it and its next stop in view each time it moves (and when the sheet changes size).
  const carSpot = Array.isArray(car) ? car : undefined
  const followKey = follow && following && carSpot && !pick ? `${carSpot.map((value) => value.toFixed(5)).join(",")}|${spotKey(toward)}|${Math.round((padding?.bottom ?? 0) / 40)}|${recentred}` : ""
  useEffect(() => {
    const map = mapRef.current
    if (!followKey || !map || !carSpot || mode === "loading" || mode === "static") return
    const keep = { top: PICK_TOP + (padding?.top ?? 0), bottom: PICK_BOTTOM + (padding?.bottom ?? 0), left: 48 + (padding?.left ?? 0), right: 48 + (padding?.right ?? 0) }
    const height = map.getContainer().clientHeight
    if (height > 0 && keep.top + keep.bottom > height - 96) keep.bottom = Math.max(PICK_BOTTOM, height - 96 - keep.top)
    const duration = reducedMotion() ? 0 : 800
    const target = toward ? toLngLat(toward) : undefined
    try {
      map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 })
      if (target && !sameSpot(carSpot, target)) map.fitBounds(boundsOf([carSpot, target])!, { padding: keep, duration, maxZoom: 16 })
      else map.easeTo({ center: carSpot, zoom: Math.max(map.getZoom(), 15), padding: keep, duration })
    } catch {
      // A container with no size yet: the next position fits it.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- followKey stands for the car, the stop and the padding
  }, [followKey, mode])

  // The searching pulse at the pickup.
  useEffect(() => {
    const map = mapRef.current
    const lib = libRef.current
    pins.current.pulse?.remove()
    pins.current.pulse = undefined
    if (!map || !lib || !searching || !pickup || mode === "loading" || mode === "static") return
    pins.current.pulse = new lib.Marker({ element: element("flyt-pulse", "<span></span><span></span>"), anchor: "center" }).setLngLat(toLngLat(pickup)).addTo(map)
  }, [searching, pickup, mode])

  // Cars: add, move smoothly, turn to face where they go, and remove.
  useEffect(() => {
    const map = mapRef.current
    const lib = libRef.current
    if (!map || !lib || mode === "loading" || mode === "static") return
    const known = carMarkers.current
    const now = performance.now()
    const seen = new Set<string>()
    for (const item of allCars) {
      seen.add(item.key)
      const existing = known.get(item.key)
      if (!existing) {
        const node = element(`flyt-car ${item.state === "on_trip" ? "flyt-car-busy" : ""}`, carSvg)
        if (item.label) node.title = item.label
        node.setAttribute("aria-hidden", "true")
        known.set(item.key, { marker: new lib.Marker({ element: node, anchor: "center", rotationAlignment: "map" }).setLngLat(item.position).addTo(map), from: item.position, to: item.position, start: now })
        continue
      }
      const current = existing.marker.getLngLat()
      const from: LngLat = [current.lng, current.lat]
      if (from[0] !== item.position[0] || from[1] !== item.position[1]) existing.marker.setRotation(bearing(from, item.position))
      existing.marker.getElement().classList.toggle("flyt-car-busy", item.state === "on_trip")
      Object.assign(existing, { from, to: item.position, start: now })
    }
    for (const [key, entry] of known) {
      if (seen.has(key)) continue
      entry.marker.remove()
      known.delete(key)
    }
    if (reducedMotion()) {
      for (const entry of known.values()) entry.marker.setLngLat(entry.to)
      return
    }
    window.cancelAnimationFrame(frame.current)
    const step = () => {
      const time = performance.now()
      let moving = false
      for (const entry of known.values()) {
        const progress = Math.min(1, (time - entry.start) / MOVE_MS)
        entry.marker.setLngLat(between(entry.from, entry.to, progress))
        if (progress < 1) moving = true
      }
      if (moving) frame.current = window.requestAnimationFrame(step)
    }
    frame.current = window.requestAnimationFrame(step)
  }, [allCars, mode])

  const spotName = (spot: MapSpot) => (Array.isArray(spot) ? t("map.pickedPoint") : placeName(spot))
  const name = label ?? (pick ? t(pick.kind === "pickup" ? "map.pickPickup" : "map.pickDropoff") : pickup ? `${t("map.label")}: ${spotName(pickup)}${dropoff ? ` → ${spotName(dropoff)}` : ""}` : t("map.label"))
  const frameClass = full ? "absolute inset-0" : "relative min-h-48 overflow-hidden rounded-3xl border"
  return (
    <div className={`${frameClass} isolate bg-[var(--map-land)] ${className}`} role="region" aria-label={name} data-map-mode={mode}>
      {mode === "static" ? (
        <>
          <StaticMap pickup={pickup && spotName(pickup)} dropoff={dropoff && spotName(dropoff)} car={!!car} />
          {badge && <div className="absolute left-3 top-3 z-[5]">{badge}</div>}
        </>
      ) : (
        <>
          {/* Inline position: MapLibre's own CSS sets its container to position: relative. */}
          <div ref={holder} style={{ position: "absolute", inset: 0 }} />
          {(mode === "loading" || mode === "drawing") && <div className="map-grid pointer-events-none absolute inset-0 animate-pulse motion-reduce:animate-none" aria-hidden />}
          {pick && (
            // The centre pin, kept over the middle of the map above the sheet. Pointer events pass to the map.
            <div className="pointer-events-none absolute left-1/2 z-[4] -translate-x-1/2 -translate-y-full" style={{ top: `calc((100% + ${PICK_TOP + (padding?.top ?? 0)}px - ${PICK_BOTTOM + (padding?.bottom ?? 0)}px) / 2)` }} data-pick-pin={pick.outside ? "outside" : "inside"} aria-hidden>
              <MapPin className={`size-10 drop-shadow-lg ${pick.outside ? "fill-destructive text-white" : pick.kind === "pickup" ? "fill-primary text-white" : "fill-foreground text-background"}`} strokeWidth={1.5} />
            </div>
          )}
          {follow && !following && carSpot && (
            <button
              type="button"
              onClick={() => {
                setFollowing(true)
                setRecentred((value) => value + 1)
              }}
              className="absolute right-3 top-3 z-[5] flex min-h-11 items-center gap-2 rounded-full bg-background px-4 text-sm font-semibold shadow-lg"
              data-testid="map-recentre"
            >
              <LocateFixed className="size-4" aria-hidden /> {t("map.recentre")}
            </button>
          )}
          {(badge || mode === "fallback") && (
            <div className="pointer-events-none absolute left-3 top-3 z-[5] flex max-w-[60%] flex-col items-start gap-2">
              {badge}
              {mode === "fallback" && <p className="rounded-xl bg-background/90 px-3 py-1.5 text-[11px] leading-tight text-muted-foreground shadow">{t("map.simple")}</p>}
            </div>
          )}
        </>
      )}
    </div>
  )
}

/** A drawn map for browsers without WebGL. */
function StaticMap({ pickup, dropoff, car }: { pickup?: string; dropoff?: string; car: boolean }) {
  const t = useT()
  return (
    <div className="map-grid absolute inset-0 overflow-hidden" aria-hidden>
      <div className="absolute left-[18%] top-[35%] rounded-full border-4 border-white bg-primary p-2 shadow-lg">
        <MapPin className="size-4 text-primary-foreground" />
      </div>
      {dropoff && (
        <div className="absolute right-[24%] top-[58%] rounded-full border-4 border-white bg-foreground p-2 shadow-lg">
          <MapPin className="size-4 text-background" />
        </div>
      )}
      {car && (
        <div className="absolute left-[57%] top-[23%] grid size-10 place-items-center rounded-xl border-4 border-white bg-white shadow-lg">
          <CarFront className="size-5 text-foreground" />
        </div>
      )}
      <div className="absolute bottom-3 left-3 rounded-full bg-background/90 px-3 py-1.5 text-xs font-medium text-foreground shadow">
        {pickup ?? t("map.kigali")}
        {dropoff ? ` → ${dropoff}` : ` · ${t("map.rwanda")}`}
      </div>
    </div>
  )
}

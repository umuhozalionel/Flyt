"use client"

import { Clock3, Home, LocateFixed, Map as MapIcon, MapPin, MapPinOff, Search, Star, TriangleAlert, X } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import * as api from "@/lib/api"
import { useT } from "@/lib/i18n"
import type { LngLat } from "@/lib/map"
import { places } from "@/lib/places"
import type { PlaceHit, Rider } from "@/lib/types"
import type { LocationState } from "@/lib/use-location"

/** Typing waits this long before searching (Photon through our server; results are cached). */
const SEARCH_DELAY_MS = 350
const QUICK_PICKS = 5

type Row = PlaceHit & { key: string; kind: "saved" | "recent" | "place" | "search" }

/**
 * Step 4: the sheet under the map while the customer sets a pickup or drop-off point.
 * Step 13: search by name (place, area or district in Rwanda). Picking a result moves the map there and fills the
 * address; the pin can still be moved. Pickup starts with "Use my location"; drop-off with saved places, recent places,
 * quick picks and "Choose on map".
 */
export function PickScreen(props: {
  kind: "pickup" | "dropoff"
  /** The address of the point under the pin, or undefined while it is being looked up. */
  address?: string
  outside: boolean
  location: LocationState
  rider?: Rider
  /** Step 13: places from the customer's earlier trips, newest first. */
  recent?: PlaceHit[]
  onUseLocation: () => void
  onJump: (point: LngLat) => void
  /** Step 13: a place picked from the lists or the search results. */
  onPickPlace: (hit: PlaceHit) => void
  onConfirm: () => void
}) {
  const t = useT()
  const { kind, address, outside } = props
  const pickup = kind === "pickup"
  const locationOff = props.location === "denied" || props.location === "unavailable" || props.location === "outside"
  const [query, setQuery] = useState("")
  const [mapMode, setMapMode] = useState(false)
  const [found, setFound] = useState<{ query: string; hits?: PlaceHit[]; looked?: boolean }>()
  const [looking, setLooking] = useState(false)
  const typing = query.trim().length >= 2

  // Search after a short pause in typing. Older answers are ignored once the text changes.
  useEffect(() => {
    if (!typing) return
    let live = true
    const timer = setTimeout(() => {
      void api.searchPlaces(query).then((hits) => {
        if (live) setFound({ query, hits })
      })
    }, SEARCH_DELAY_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [query, typing])

  // Saved places and our places as rows (saved places point at one of our places).
  const saved = useMemo<Row[]>(
    () =>
      (props.rider?.savedPlaces ?? []).flatMap((item) => {
        const place = places.find((entry) => entry.id === item.placeId)
        if (place?.lat == null || place.lng == null) return []
        return [{ key: `saved-${item.id}`, kind: "saved" as const, name: item.label, area: place.name, lat: place.lat, lng: place.lng }]
      }),
    [props.rider?.savedPlaces],
  )
  const quick = useMemo<Row[]>(
    () =>
      places
        .filter((place) => !place.archivedAt && place.lat != null && place.lng != null)
        .slice(0, QUICK_PICKS)
        .map((place) => ({ key: place.id, kind: "place" as const, name: place.name, lat: place.lat!, lng: place.lng! })),
    [],
  )
  const recent = useMemo<Row[]>(() => (props.recent ?? []).slice(0, 5).map((hit, index) => ({ ...hit, key: `recent-${index}`, kind: "recent" as const })), [props.recent])
  const ours = useMemo<Row[]>(
    () => [...saved, ...recent, ...places.filter((place) => !place.archivedAt && place.lat != null && place.lng != null).map((place) => ({ key: place.id, kind: "place" as const, name: place.name, lat: place.lat!, lng: place.lng! }))],
    [saved, recent],
  )

  const current = found && found.query === query ? found : undefined
  const results: Row[] = useMemo(() => {
    if (!typing) return []
    const local = api.matchLocal(query, ours)
    const remote = (current?.hits ?? []).map((hit, index) => ({ ...hit, key: `search-${index}`, kind: "search" as const }))
    // Our own matches first, then the search results that are not the same place.
    const seen = new Set(local.map((row) => row.name.toLowerCase()))
    return [...local, ...remote.filter((row) => !seen.has(row.name.toLowerCase()))].slice(0, 8)
  }, [typing, query, ours, current])
  const searching = typing && !current
  const unavailable = typing && current && current.hits === undefined

  function pick(row: Row) {
    setMapMode(true)
    if (row.kind === "search") api.rememberPlace(query, row)
    props.onPickPlace({ name: row.name, area: row.area, district: row.district, lat: row.lat, lng: row.lng })
  }

  // Search pressed with no result that fits the words typed: one wider search (Nominatim, on the server).
  function lookFurther() {
    if (!typing || looking || current?.looked || api.goodMatch(query, results)) return
    const asked = query
    setLooking(true)
    void api.lookupPlaces(asked).then((hits) => {
      setLooking(false)
      setFound((before) => (hits && hits.length ? { query: asked, hits, looked: true } : before && before.query === asked ? { ...before, looked: true } : before))
    })
  }

  const rowButton = (row: Row) => {
    const Icon = row.kind === "saved" ? (/home|work/i.test(row.name) ? Home : Star) : row.kind === "recent" ? Clock3 : MapPin
    const detail = api.hitDetail(row)
    return (
      <li key={row.key}>
        <button onClick={() => pick(row)} className="flex min-h-12 w-full items-center gap-3 py-2 text-left" data-testid="place-row">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary">
            <Icon className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{row.name}</span>
            {detail && <span className="block truncate text-xs text-muted-foreground">{detail}</span>}
          </span>
        </button>
      </li>
    )
  }

  const showLists = !mapMode && !typing

  return (
    <div className="px-5 pb-4 pt-2">
      <h1 className="text-xl font-semibold">{t(pickup ? "pick.titlePickup" : "pick.titleDropoff")}</h1>
      <label className="mt-3 flex min-h-12 items-center gap-2 rounded-2xl border bg-card px-3 focus-within:ring-2 focus-within:ring-primary">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setMapMode(false)
          }}
          placeholder={t("search.placeholder")}
          aria-label={t(pickup ? "search.labelPickup" : "search.labelDropoff")}
          className="min-w-0 flex-1 bg-transparent py-3 text-base outline-none"
          enterKeyHint="search"
          autoComplete="off"
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault()
              lookFurther()
            }
          }}
          data-testid="place-search"
        />
        {query && (
          <button onClick={() => setQuery("")} aria-label={t("search.clear")} className="grid size-8 place-items-center rounded-full">
            <X className="size-4" />
          </button>
        )}
      </label>

      {typing && !mapMode && (
        <div className="mt-2" aria-live="polite">
          {results.length > 0 && <ul className="divide-y">{results.map(rowButton)}</ul>}
          {(searching || looking) && <p className="py-3 text-sm text-muted-foreground">{t("search.searching")}</p>}
          {!searching && !looking && !current?.looked && results.length > 0 && !api.goodMatch(query, results) && <p className="py-2 text-xs text-muted-foreground">{t("search.pressSearch")}</p>}
          {unavailable && results.length === 0 && <p className="py-3 text-sm text-muted-foreground">{t("search.unavailable")}</p>}
          {!searching && !looking && results.length === 0 && !unavailable && (
            <p className="py-3 text-sm" data-testid="search-empty">
              {t("search.none", { text: query.trim() })}
            </p>
          )}
          {!searching && (
            <button onClick={() => setMapMode(true)} className="mt-1 flex min-h-11 items-center gap-2 rounded-full bg-secondary px-4 text-sm font-semibold" data-testid="choose-on-map">
              <MapIcon className="size-4" /> {t("search.chooseOnMap")}
            </button>
          )}
        </div>
      )}

      {showLists && (
        <div className="mt-2">
          {pickup &&
            (locationOff ? (
              <p className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
                <MapPinOff className="size-4 shrink-0" /> {t("pick.locationOff")}
              </p>
            ) : (
              <button onClick={props.onUseLocation} disabled={props.location === "asking"} className="flex min-h-12 w-full items-center gap-3 py-2 text-left" data-testid="use-location">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
                  <LocateFixed className="size-4" />
                </span>
                <span className="text-sm font-semibold">{props.location === "asking" ? t("location.asking") : t("pick.useLocation")}</span>
              </button>
            ))}
          {saved.length > 0 && (
            <>
              <h2 className="mt-2 text-xs font-semibold uppercase text-muted-foreground">{t("search.saved")}</h2>
              <ul className="divide-y">{saved.map(rowButton)}</ul>
            </>
          )}
          {recent.length > 0 && (
            <>
              <h2 className="mt-2 text-xs font-semibold uppercase text-muted-foreground">{t("search.recent")}</h2>
              <ul className="divide-y">{recent.map(rowButton)}</ul>
            </>
          )}
          <h2 className="mt-2 text-xs font-semibold uppercase text-muted-foreground">{t("pick.quick")}</h2>
          <div className="-mx-5 mt-2 flex gap-2 overflow-x-auto px-5 pb-1">
            {quick.map((row) => (
              <button key={row.key} onClick={() => pick(row)} className="min-h-10 shrink-0 rounded-full border bg-card px-3 text-sm">
                {row.name}
              </button>
            ))}
          </div>
          {!pickup && (
            <button onClick={() => setMapMode(true)} className="mt-3 flex min-h-11 items-center gap-2 rounded-full bg-secondary px-4 text-sm font-semibold" data-testid="choose-on-map">
              <MapIcon className="size-4" /> {t("search.chooseOnMap")}
            </button>
          )}
        </div>
      )}

      {(mapMode || pickup || !typing) && (
        <>
          <p className="mt-3 text-sm text-muted-foreground">{t("pick.hint")}</p>
          <div className={`mt-2 flex min-h-14 items-center gap-3 rounded-2xl border p-3 ${outside ? "border-destructive bg-destructive/10" : "bg-card"}`} aria-live="polite">
            {outside ? <TriangleAlert className="size-5 shrink-0 text-destructive" /> : <MapPin className="size-5 shrink-0" />}
            <span className={`min-w-0 flex-1 text-sm font-medium ${outside ? "text-destructive" : ""}`} data-testid="pick-address">
              {outside ? t("pick.outside") : address ?? t("pick.looking")}
            </span>
          </div>
          <Button onClick={props.onConfirm} disabled={outside || !address} className="mt-4 min-h-14 w-full rounded-2xl text-base">
            {t(pickup ? "pick.confirmPickup" : "pick.confirmDropoff")}
          </Button>
        </>
      )}
      <p className="mt-2 text-center text-[11px] text-muted-foreground">{t("pick.attribution")}</p>
    </div>
  )
}

"use client"

import { LocateFixed, MapPin, MapPinOff, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useT } from "@/lib/i18n"
import type { LngLat } from "@/lib/map"
import { places } from "@/lib/places"
import type { Rider } from "@/lib/types"
import type { LocationState } from "@/lib/use-location"

/** Step 4: the sheet under the map while the customer moves the map to set a pickup or drop-off point. */
export function PickScreen(props: {
  kind: "pickup" | "dropoff"
  /** The address of the point under the pin, or undefined while it is being looked up. */
  address?: string
  outside: boolean
  location: LocationState
  rider?: Rider
  onUseLocation: () => void
  onJump: (point: LngLat) => void
  onConfirm: () => void
}) {
  const t = useT()
  const { kind, address, outside } = props
  const pickup = kind === "pickup"
  const locationOff = props.location === "denied" || props.location === "unavailable" || props.location === "outside"
  // Saved places first, then our places: tapping one moves the map there (the pin then sets the exact spot).
  const saved = (props.rider?.savedPlaces ?? []).map((item) => ({ key: `saved-${item.id}`, label: item.label, placeId: item.placeId }))
  const quick = [...saved, ...places.filter((place) => !place.archivedAt).map((place) => ({ key: place.id, label: place.name, placeId: place.id }))]

  return (
    <div className="px-5 pb-4 pt-2">
      <h1 className="text-xl font-semibold">{t(pickup ? "pick.titlePickup" : "pick.titleDropoff")}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{t("pick.hint")}</p>
      <div className={`mt-4 flex min-h-14 items-center gap-3 rounded-2xl border p-3 ${outside ? "border-destructive bg-destructive/10" : "bg-card"}`} aria-live="polite">
        {outside ? <TriangleAlert className="size-5 shrink-0 text-destructive" /> : <MapPin className={`size-5 shrink-0 ${pickup ? "text-foreground" : ""}`} />}
        <span className={`min-w-0 flex-1 text-sm font-medium ${outside ? "text-destructive" : ""}`} data-testid="pick-address">
          {outside ? t("pick.outside") : address ?? t("pick.looking")}
        </span>
      </div>
      {locationOff ? (
        <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
          <MapPinOff className="size-4 shrink-0" /> {t("pick.locationOff")}
        </p>
      ) : (
        <button onClick={props.onUseLocation} disabled={props.location === "asking"} className="mt-3 flex min-h-11 items-center gap-2 rounded-full bg-secondary px-4 text-sm font-semibold">
          <LocateFixed className="size-4" /> {props.location === "asking" ? t("location.asking") : t("pick.useLocation")}
        </button>
      )}
      <h2 className="mt-4 text-xs font-semibold uppercase text-muted-foreground">{t("pick.quick")}</h2>
      <div className="-mx-5 mt-2 flex gap-2 overflow-x-auto px-5 pb-1">
        {quick.map((item) => {
          const place = places.find((entry) => entry.id === item.placeId)
          if (place?.lat == null || place.lng == null) return null
          const point: LngLat = [place.lng, place.lat]
          return (
            <button key={item.key} onClick={() => props.onJump(point)} className="min-h-10 shrink-0 rounded-full border bg-card px-3 text-sm">
              {item.label}
            </button>
          )
        })}
      </div>
      <Button onClick={props.onConfirm} disabled={outside || !address} className="mt-4 min-h-14 w-full rounded-2xl text-base">
        {t(pickup ? "pick.confirmPickup" : "pick.confirmDropoff")}
      </Button>
      <p className="mt-2 text-center text-[11px] text-muted-foreground">{t("pick.attribution")}</p>
    </div>
  )
}

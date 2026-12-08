"use client"

import { ArrowRight, CarFront, Home, MapPin, Plus } from "lucide-react"
import { EmptyState } from "@/components/shared/empty-state"
import { Skeleton } from "@/components/shared/skeleton"
import { TripCard } from "@/components/shared/trip-card"
import { useT } from "@/lib/i18n"
import { placeName, tripPlaceLabel } from "@/lib/places"
import { kigaliHour, partOfDay } from "@/lib/time"
import type { PlaceId, Rider, Trip } from "@/lib/types"

const greetings = { morning: "rider.home.goodMorning", afternoon: "rider.home.goodAfternoon", evening: "rider.home.goodEvening" } as const

export function HomeScreen(props: {
  /** Missing when the rider has not signed in yet (map first). */
  rider?: Rider
  recentTrips?: Trip[]
  activeTrip?: Trip
  onBook: () => void
  onSavedPlace: (placeId: PlaceId) => void
  onOpenTrip: (trip: Trip) => void
  onOpenActive: () => void
  onSeeAll: () => void
  onAddPlace: () => void
  /** Step 10: company invites waiting for this customer. */
  invites?: React.ReactNode
}) {
  const t = useT()
  const { rider, recentTrips, activeTrip } = props
  return (
    <div className="pb-4">
      <div className="px-5 pb-3 pt-1">
        <p className="text-sm text-muted-foreground">
          {t(greetings[partOfDay(kigaliHour())])}
          {rider ? `, ${rider.name.split(" ")[0]}` : ""}
        </p>
      </div>
      <div className="px-4">
        <button onClick={props.onBook} className="flex min-h-16 w-full items-center gap-3 rounded-2xl bg-secondary px-4 text-left transition active:scale-[0.99]">
          <span className="grid size-10 place-items-center rounded-xl bg-primary text-primary-foreground">
            <MapPin className="size-5" />
          </span>
          <span className="flex-1 text-lg font-semibold">{t("rider.home.whereGoing")}</span>
          <ArrowRight className="size-5 text-muted-foreground" />
        </button>
      </div>
      {props.invites && <div className="mx-4 mt-3">{props.invites}</div>}
      {activeTrip && (
        <button onClick={props.onOpenActive} className="mx-4 mt-4 flex w-[calc(100%-32px)] items-center gap-3 rounded-2xl bg-primary p-4 text-left text-primary-foreground">
          <span className="grid size-10 place-items-center rounded-xl bg-white/15">
            <CarFront className="size-5" />
          </span>
          <span className="flex-1">
            <span className="block text-xs opacity-95">{activeTrip.status === "requested" ? t("rider.home.findingRide") : t("rider.home.activeRide")}</span>
            <span className="font-semibold">{t("common.route", { from: tripPlaceLabel(activeTrip, "pickup"), to: tripPlaceLabel(activeTrip, "dropoff") })}</span>
          </span>
          <ArrowRight className="size-5" />
        </button>
      )}
      {rider && (
      <>
      <section className="px-5 pt-6">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t("rider.home.savedPlaces")}</h2>
          <button onClick={props.onAddPlace} className="grid size-9 place-items-center rounded-full hover:bg-secondary" aria-label={t("rider.home.addSavedPlace")}>
            <Plus className="size-5" />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {rider.savedPlaces.length === 0 && (
            <button onClick={props.onAddPlace} className="col-span-2 min-h-14 rounded-2xl border border-dashed text-sm text-muted-foreground">
              {t("rider.home.addSavedPlace")}
            </button>
          )}
          {rider.savedPlaces.map((place, i) => (
            <button key={place.id} onClick={() => props.onSavedPlace(place.placeId)} className="flex min-w-0 items-center gap-3 rounded-2xl border bg-card p-3 text-left">
              <span className="grid size-10 place-items-center rounded-xl bg-secondary">{i === 0 ? <Home className="size-4" /> : <MapPin className="size-4" />}</span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{place.label}</span>
                <span className="block truncate text-xs text-muted-foreground">{placeName(place.placeId)}</span>
              </span>
            </button>
          ))}
        </div>
      </section>
      <section className="px-5 pt-6">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t("rider.home.recentTrips")}</h2>
          <button onClick={props.onSeeAll} className="-mr-2 min-h-11 px-2 text-sm font-semibold text-foreground">
            {t("rider.home.seeAll")}
          </button>
        </div>
        {!recentTrips ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-20" />
            <Skeleton className="h-20" />
          </div>
        ) : recentTrips.length ? (
          <div className="flex flex-col gap-2">
            {recentTrips.slice(0, 2).map((item) => (
              <TripCard key={item.id} trip={item} onClick={() => props.onOpenTrip(item)} />
            ))}
          </div>
        ) : (
          <EmptyState title={t("rider.home.emptyTitle")} detail={t("rider.home.emptyDetail")} action={{ label: t("rider.home.bookRide"), onClick: props.onBook }} />
        )}
      </section>
      </>
      )}
    </div>
  )
}

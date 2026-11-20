"use client"

import { HeartHandshake, Star } from "lucide-react"
import { useState } from "react"
import { TripCard } from "@/components/shared/trip-card"
import { driverTripLists } from "@/lib/driver"
import { formatMoney, formatTime } from "@/lib/format"
import { useT, type TranslationKey } from "@/lib/i18n"
import type { JobOffer, Tip, Trip } from "@/lib/types"

type List = "incoming" | "current" | "past"
const lists: List[] = ["incoming", "current", "past"]

/** The driver's Trips tab: Incoming (open offers and scheduled rides given to them), Current, and Past with fare, rating and tip. */
export function DriverTripsScreen({ trips, offers, tips, driverId, onOpen }: { trips: Trip[]; offers: JobOffer[]; tips: Tip[]; driverId: string; onOpen: (trip: Trip) => void }) {
  const t = useT()
  const pending = offers.filter((offer) => offer.status === "pending" && offer.driverId === driverId).map((offer) => offer.tripId)
  const { incoming, current, past } = driverTripLists(trips, driverId, pending)
  const [list, setList] = useState<List>(current ? "current" : incoming.length ? "incoming" : "past")
  const counts: Record<List, number> = { incoming: incoming.length, current: current ? 1 : 0, past: past.length }
  const rows = list === "incoming" ? incoming : list === "current" ? (current ? [current] : []) : past

  return (
    <div className="px-5 pb-8 pt-6">
      <h1 className="text-2xl font-semibold">{t("driver.trips.title")}</h1>
      <div role="tablist" aria-label={t("driver.trips.title")} className="mt-4 grid grid-cols-3 gap-1 rounded-2xl bg-secondary p-1">
        {lists.map((id) => (
          <button key={id} role="tab" aria-selected={list === id} onClick={() => setList(id)} className={`min-h-11 rounded-xl px-2 text-sm font-medium ${list === id ? "bg-background shadow-sm" : "text-muted-foreground"}`}>
            {t(`driver.trips.${id}` as TranslationKey)} <span className="tabular-nums">({counts[id]})</span>
          </button>
        ))}
      </div>
      <div role="tabpanel" className="mt-4 flex flex-col gap-2">
        {rows.length ? (
          rows.map((trip) => {
            const tip = tips.find((item) => item.tripId === trip.id)
            const extra =
              list === "past" ? (
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <Star className="size-3.5" aria-hidden /> {trip.riderRating != null ? t("driver.trips.rated", { stars: trip.riderRating }) : t("driver.trips.notRated")}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <HeartHandshake className="size-3.5" aria-hidden /> {tip ? t("driver.trips.tip", { amount: formatMoney(tip.amount) }) : t("driver.trips.noTip")}
                  </span>
                </span>
              ) : list === "incoming" ? (
                <span className="text-muted-foreground">{pending.includes(trip.id) ? t("driver.trips.offerOpen") : t("driver.trips.scheduledAt", { time: formatTime(trip.scheduledFor!) })}</span>
              ) : undefined
            return <TripCard key={trip.id} trip={trip} extra={extra} onClick={list === "past" ? () => onOpen(trip) : undefined} />
          })
        ) : (
          <p className="rounded-2xl border border-dashed p-4 text-sm text-muted-foreground">{t(`driver.trips.none.${list}` as TranslationKey)}</p>
        )}
      </div>
    </div>
  )
}

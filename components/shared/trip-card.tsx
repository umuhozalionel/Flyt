"use client"

import { CarFront } from "lucide-react"
import type { ReactNode } from "react"
import { formatDay, formatMoney } from "@/lib/format"
import { useT } from "@/lib/i18n"
import { tripPlaceLabel } from "@/lib/places"
import type { Trip } from "@/lib/types"
import { StatusBadge } from "./status-badge"

/** extra: one more line under the date (the driver's Trips tab shows the rating and tip there). */
export function TripCard({ trip, onClick, extra }: { trip: Trip; onClick?: () => void; extra?: ReactNode }) {
  const t = useT()
  return (
    <button onClick={onClick} className="flex w-full items-center gap-3 rounded-2xl border bg-card p-4 text-left transition hover:border-primary">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary">
        <CarFront className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 font-semibold">
          {tripPlaceLabel(trip, "pickup")} <span className="text-muted-foreground">{t("common.to")}</span> {tripPlaceLabel(trip, "dropoff")}
        </span>
        <span className="mt-1 block text-xs text-muted-foreground">
          {formatDay(trip.scheduledFor ?? trip.createdAt)} · {t("common.km", { km: trip.distanceKm })}
        </span>
        {extra && <span className="mt-1 block text-xs">{extra}</span>}
      </span>
      <span className="text-right">
        <span className="block font-bold">{formatMoney(trip.fare)}</span>
        <span className="mt-1 block">
          <StatusBadge status={trip.status} voided={Boolean(trip.voidedAt)} />
        </span>
      </span>
    </button>
  )
}

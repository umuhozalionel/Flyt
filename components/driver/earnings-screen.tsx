"use client"

import { Check, HeartHandshake, Info } from "lucide-react"
import { Button } from "@/components/ui/button"
import { TripCard } from "@/components/shared/trip-card"
import type { DriverEarnings } from "@/lib/driver"
import { formatDay, formatMoney, formatTime } from "@/lib/format"
import { useT } from "@/lib/i18n"
import { tripPlaceLabel } from "@/lib/places"
import type { Tip, Trip } from "@/lib/types"

/** Fares and tips, kept apart, for today, this week and this month; then the tip history, where the driver marks a tip received. */
export function EarningsScreen({ earnings, trips, tips, busy, onOpen, onReceived }: { earnings: DriverEarnings; trips: Trip[]; tips: Tip[]; busy: boolean; onOpen: (trip: Trip) => void; onReceived: (tip: Tip) => void }) {
  const t = useT()
  const done = trips.filter((trip) => trip.status === "completed")
  const rows = [
    ["driver.earnings.today", earnings.today],
    ["driver.earnings.week", earnings.week],
    ["driver.earnings.month", earnings.month],
  ] as const
  const history = [...tips].sort((a, b) => b.riderSentAt.localeCompare(a.riderSentAt))
  return (
    <div className="px-5 pb-8 pt-6">
      <h1 className="text-2xl font-semibold">{t("driver.earnings.title")}</h1>
      <div className="mt-4 grid grid-cols-1 gap-3">
        {rows.map(([key, period]) => (
          <div key={key} className="rounded-2xl border bg-card p-4">
            <span className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-medium">{t(key)}</span>
              <span className="text-xs text-muted-foreground">{t("driver.earnings.trips", { count: period.trips })}</span>
            </span>
            <span className="mt-2 grid grid-cols-2 gap-3">
              <span>
                <span className="block text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("driver.earnings.fares")}</span>
                <span className="text-2xl font-semibold tabular-nums">{formatMoney(period.fares)}</span>
              </span>
              <span>
                <span className="block text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("driver.earnings.tips")}</span>
                <span className="text-2xl font-semibold tabular-nums">{formatMoney(period.tips)}</span>
              </span>
            </span>
          </div>
        ))}
      </div>
      <p className="mt-3 flex items-start gap-2 rounded-xl bg-secondary p-3 text-sm">
        <Info className="mt-0.5 size-4 shrink-0" /> {t("driver.earnings.payoutNote")} {t("driver.earnings.tipsNote")}
      </p>

      <h2 className="mt-6 font-semibold">{t("driver.tips.history")}</h2>
      <ul className="mt-2 flex flex-col gap-2">
        {history.length ? (
          history.map((tip) => {
            const trip = trips.find((item) => item.id === tip.tripId)
            return (
              <li key={tip.id} className="flex items-center gap-3 rounded-2xl border bg-card p-3 text-sm">
                <HeartHandshake className="size-5 shrink-0 text-primary" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold tabular-nums">{formatMoney(tip.amount)}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {formatDay(tip.riderSentAt)} {formatTime(tip.riderSentAt)}
                    {trip ? ` · ${tripPlaceLabel(trip, "pickup")} ${t("common.to")} ${tripPlaceLabel(trip, "dropoff")}` : ""}
                  </span>
                </span>
                {tip.driverReceivedAt ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    <Check className="size-4" aria-hidden /> {t("driver.tips.received")}
                  </span>
                ) : (
                  <Button variant="outline" className="min-h-11" disabled={busy} onClick={() => onReceived(tip)}>
                    {t("driver.tips.markReceived")}
                  </Button>
                )}
              </li>
            )
          })
        ) : (
          <li className="text-sm text-muted-foreground">{t("driver.tips.none")}</li>
        )}
      </ul>

      <h2 className="mt-6 font-semibold">{t("driver.earnings.list")}</h2>
      <div className="mt-2 flex flex-col gap-2">
        {done.length ? done.map((trip) => <TripCard key={trip.id} trip={trip} onClick={() => onOpen(trip)} />) : <p className="text-sm text-muted-foreground">{t("ops.drivers.noTrips")}</p>}
      </div>
    </div>
  )
}

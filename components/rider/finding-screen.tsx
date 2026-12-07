"use client"

import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/shared/empty-state"
import * as api from "@/lib/api"
import { countdownText, OFFER_WARNING_SECONDS, secondsUntil } from "@/lib/auto-offer"
import { formatMoney } from "@/lib/format"
import { useT } from "@/lib/i18n"
import { tripPlaceLabel } from "@/lib/places"
import type { Trip } from "@/lib/types"
import { useLive } from "@/lib/use-live"
import { useNow } from "@/lib/use-now"
import { TripPinBar } from "./trip-pin-bar"

export function FindingScreen({ trip, onCancel, onEdit, onHome }: { trip?: Trip; onCancel: () => void; onEdit: () => void; onHome: () => void }) {
  const t = useT()
  const none = trip?.status === "no_driver_found"
  // An offer went to a driver who declined or did not answer: Flyt is asking the next one. The PIN stays the same.
  const another = !none && (trip?.autoOfferTries ?? 0) > 0
  const tripId = trip && !none ? trip.id : undefined
  const { counting, left } = useOfferCountdown(tripId, trip)
  return (
    <div className="flex flex-col px-5 pb-5 pt-2">
      <h1 className="text-2xl font-semibold">{none ? t("rider.finding.noCarsTitle") : another ? t("rider.finding.another") : t("rider.finding.title")}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{none ? t("rider.finding.noCarsDetail") : counting ? t("rider.finding.asking") : t("rider.finding.waitingDriver")}</p>
      {none ? (
        <>
          <EmptyState title={t("rider.finding.noDriversTitle")} detail={t("rider.finding.noDriversDetail")} action={{ label: t("rider.finding.edit"), onClick: onEdit }} />
          <Button variant="outline" className="mt-3 min-h-12" onClick={onHome}>
            {t("rider.finding.backHome")}
          </Button>
        </>
      ) : (
        <div className="mt-4 rounded-2xl border bg-card p-4">
          <div className="flex items-center justify-between">
            <span className="text-sm text-muted-foreground">{trip ? `${tripPlaceLabel(trip, "pickup")} → ${tripPlaceLabel(trip, "dropoff")}` : ""}</span>
            <span className="font-bold">{formatMoney(trip?.fare ?? 0)}</span>
          </div>
          {counting ? (
            <OfferCountdown left={left} />
          ) : (
            <p className="mt-4 text-center text-lg font-semibold">{t("rider.finding.title")}</p>
          )}
          <button onClick={onCancel} className="mt-4 min-h-11 w-full rounded-xl py-3 text-sm font-semibold">
            {t("rider.finding.cancel")}
          </button>
        </div>
      )}
      {trip && <TripPinBar trip={trip} />}
    </div>
  )
}

/** Step 6: seconds left on the open offer, from the end time the server holds; restarts for each new driver. */
export function useOfferCountdown(tripId: string | undefined, trip?: Trip) {
  const offerEnds = useLive(() => (tripId ? api.getOfferEndsAt(tripId) : Promise.resolve(undefined)), ["trips", "offers"], [tripId, trip?.driverId, trip?.autoOfferTries])
  const now = useNow(1000)
  const left = secondsUntil(offerEnds.data, now)
  return { counting: !!offerEnds.data && left > 0, left }
}

/** The m:ss line the customer sees while a driver is being asked (orange in the last 30 seconds). */
export function OfferCountdown({ left, testId = "finding-countdown" }: { left: number; testId?: string }) {
  const t = useT()
  return (
    <p
      data-testid={testId}
      role="timer"
      aria-label={t("rider.finding.countdownLabel", { time: countdownText(left) })}
      className={`mt-4 text-center text-lg font-semibold tabular-nums ${left <= OFFER_WARNING_SECONDS ? "text-orange-600 dark:text-orange-400" : ""}`}
    >
      {t("rider.finding.countdown", { time: countdownText(left) })}
    </p>
  )
}

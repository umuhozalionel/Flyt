"use client"

import { KeyRound } from "lucide-react"
import * as api from "@/lib/api"
import { useT } from "@/lib/i18n"
import { useLive } from "@/lib/use-live"
import type { Trip } from "@/lib/types"

/**
 * Step 5 (2026-12-07): the customer sees the PIN only once a driver has accepted (on the way, arrived), until the trip
 * starts. Never while Flyt is searching, while an offer waits for a driver's answer, or on a scheduled ride with no
 * accepted driver. The database gives the PIN to the customer only in these statuses too.
 */
export const pinStatuses: Trip["status"][] = ["driver_arriving", "driver_arrived"]

/** The trip's one PIN. It is made at booking and never changes, so the last value read stays shown during a reload. */
export function useTripPin(tripId: string | undefined) {
  return useLive(() => (tripId ? api.getTripPin(tripId) : Promise.resolve(undefined)), ["trips"], [tripId]).data
}

/** The customer's trip PIN, pinned to the bottom of the trip sheet while the accepted driver is on the way or waiting. */
export function TripPinBar({ trip }: { trip: Trip }) {
  const t = useT()
  const pin = useTripPin(pinStatuses.includes(trip.status) ? trip.id : undefined)
  if (!pinStatuses.includes(trip.status) || !pin) return null
  return (
    <div className="sticky bottom-0 z-10 -mx-5 mt-4 border-t bg-background/95 px-5 pb-3 pt-3 backdrop-blur" data-testid="trip-pin">
      <div className="flex items-center gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-3">
        <KeyRound className="size-5 shrink-0 text-primary" />
        <span className="min-w-0 flex-1 text-sm">
          <span className="block font-semibold">{t("pin.riderTitle")}</span>
          <span className="block text-xs text-muted-foreground">{t("pin.riderNote")}</span>
        </span>
        <span className="font-mono text-2xl font-bold tracking-[0.3em]" aria-label={t("pin.label", { pin: pin.split("").join(" ") })}>
          {pin}
        </span>
      </div>
    </div>
  )
}

/** A short PIN line for the current trip in the Trips list. */
export function TripPinLine({ trip }: { trip: Trip }) {
  const t = useT()
  const pin = useTripPin(pinStatuses.includes(trip.status) ? trip.id : undefined)
  if (!pin) return null
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary" data-testid="trip-pin-line">
      <KeyRound className="size-3.5" /> {t("pin.short", { pin })}
    </span>
  )
}

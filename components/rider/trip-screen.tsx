"use client"

import { BadgeCheck, MessageCircle, Phone, ShieldAlert, X } from "lucide-react"
import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ChatPanel } from "@/components/shared/chat-panel"
import { Skeleton } from "@/components/shared/skeleton"
import * as api from "@/lib/api"
import { emergencyNumber } from "@/lib/config"
import { haptic } from "@/lib/haptics"
import { formatMoney, initials } from "@/lib/format"
import { useT, type TranslationKey } from "@/lib/i18n"
import { driveMinutes, minutesLeft, pickupMinutes } from "@/lib/eta"
import { driverKmToPickup } from "@/lib/gps"
import { currentPauseSeconds, pauseText, totalPausedSeconds } from "@/lib/live-trip"
import { useLiveTrip } from "@/lib/use-live-trip"
import { tripPlaceLabel } from "@/lib/places"
import { useNow } from "@/lib/use-now"
import { OfferCountdown, useOfferCountdown } from "./finding-screen"
import { TripPinBar } from "./trip-pin-bar"
import { TripSteps } from "./trip-steps"
import type { TripAssignment } from "./types"

export function TripScreen(props: {
  assignment: TripAssignment
  busy: boolean
  onArrived: () => void
  onStart: () => void
  onEnd: () => void
  onCancel: () => void
  onSos: () => Promise<void>
  toast: (message: string) => void
}) {
  const t = useT()
  const [showSos, setShowSos] = useState(false)
  const [chatting, setChatting] = useState(false)
  const [sharing, setSharing] = useState(false)
  const { trip, driver, car, firm } = props.assignment
  const waitingForAccept = trip.status === "assigned"
  const offer = useOfferCountdown(waitingForAccept ? trip.id : undefined, trip)
  const canCancel = ["assigned", "driver_arriving", "driver_arrived"].includes(trip.status)
  // A short buzz when the driver arrives and when the trip starts (phones that support it).
  useEffect(() => {
    if (trip.status === "driver_arrived" || trip.status === "in_progress") haptic("success")
  }, [trip.status])

  const paused = !!trip.pausedAt
  const now = useNow(paused ? 1000 : 5000)
  // Step 7: with the driver's live GPS, minutes from where the car is now at its live speed. Without it: from their
  // zone, counting down from when they set off (see lib/eta.ts).
  const live = useLiveTrip(trip, driver, now)
  const toPickup = !driver
    ? undefined
    : live.eta && live.stop === "pickup"
      ? live.eta.minutes
      : minutesLeft(pickupMinutes(driverKmToPickup(driver, trip).km), trip.acceptedAt, now)
  const toDropoff = live.eta && live.stop === "dropoff" ? live.eta.minutes : trip.distanceKm > 0 ? minutesLeft(driveMinutes(trip.distanceKm) + Math.ceil(totalPausedSeconds(trip, now) / 60), trip.startedAt, now) : undefined

  const heading =
    trip.status === "driver_arrived"
      ? t("rider.trip.driverHere")
      : paused
        ? t("trip.paused.title")
        : trip.status === "in_progress"
        ? toDropoff
          ? t("rider.trip.dropoffIn", { min: toDropoff })
          : t("rider.trip.enjoy")
        : waitingForAccept && (trip.autoOfferTries ?? 0) > 1
          ? t("rider.finding.another")
          : waitingForAccept || toPickup == null
            ? t("rider.trip.waitingAccept")
            : t("rider.trip.arrivingIn", { min: toPickup })

  return (
    <div className="px-5 pb-6 pt-2">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm uppercase text-muted-foreground">{trip.status === "in_progress" ? t("rider.trip.onYourWay") : t("rider.trip.driverOnWay")}</p>
          <h1 className="mt-1 text-2xl font-semibold">{heading}</h1>
        </div>
        <button className="grid size-11 place-items-center rounded-full bg-secondary" onClick={() => setShowSos(true)} aria-label={t("rider.trip.safetyOptions")}>
          <ShieldAlert className="size-5 text-destructive" />
        </button>
      </div>
      {waitingForAccept && offer.counting && <OfferCountdown left={offer.left} testId="trip-offer-countdown" />}
      {paused && (
        <p data-testid="trip-paused" role="timer" className="mt-3 rounded-xl bg-orange-100 px-3 py-2 text-center text-sm font-semibold tabular-nums text-orange-800 dark:bg-orange-950 dark:text-orange-200">
          {t("trip.paused.timer", { time: pauseText(currentPauseSeconds(trip, now)) })}
        </p>
      )}
      {live.eta && !paused && (
        <p data-testid="trip-eta" className="mt-2 text-sm text-muted-foreground">
          {t(live.stop === "pickup" ? "trip.eta.toPickup" : "trip.eta.toDropoff", { min: live.eta.minutes, km: live.eta.km })}
        </p>
      )}
      <TripSteps status={trip.status} />
      {driver && car && firm ? (
        <div className="mt-4 rounded-2xl border bg-card p-4">
          <div className="flex items-center gap-3">
            <span className="grid size-12 place-items-center rounded-2xl bg-secondary text-sm font-bold">{initials(driver.name)}</span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{driver.name}</span>
              <span className="block text-xs text-muted-foreground">
                ★ {driver.rating.toFixed(1)} · {car.colour} {car.make} {car.model}
              </span>
            </span>
            <a href={`tel:${driver.phone.replace(/\s/g, "")}`} className="grid size-11 place-items-center rounded-full bg-primary text-primary-foreground" aria-label={t("rider.trip.callDriver")}>
              <Phone className="size-5" />
            </a>
          </div>
          <div className="mt-3 rounded-xl bg-secondary p-3">
            <div className="flex items-center justify-between">
              <p className="font-semibold">{car.plate}</p>
              <Badge variant="outline">{t(`tripType.${trip.type}` as TranslationKey)}</Badge>
            </div>
            <div className="mt-2 flex items-start gap-2">
              <BadgeCheck className="mt-0.5 size-4 shrink-0 text-primary" />
              <p className="text-xs leading-5">
                <span className="font-semibold">{firm.name}</span>
                <br />
                <span className="text-muted-foreground">{t("rider.trip.ruraLicence", { licence: firm.ruraLicenceNo })}</span>
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-col gap-2" aria-busy>
          <Skeleton className="h-28" />
        </div>
      )}
      <div className="mt-4 rounded-2xl border bg-card p-4">
        <div className="flex items-center gap-2">
          <span className="size-2 rounded-full bg-primary" />
          <p className="flex-1 text-sm">{tripPlaceLabel(trip, "pickup")}</p>
          <span className="text-xs text-muted-foreground">{t("rider.trip.pickup")}</span>
        </div>
        <div className="my-2 ml-1 h-4 border-l border-dashed" />
        <div className="flex items-center gap-2">
          <span className="size-2 rounded-full bg-foreground" />
          <p className="flex-1 text-sm">{tripPlaceLabel(trip, "dropoff")}</p>
          <span className="text-xs text-muted-foreground">{t("rider.trip.dropoff")}</span>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        {driver && (
          <Button variant="outline" className="col-span-2 min-h-12" onClick={() => setChatting(true)}>
            <MessageCircle className="size-4" /> {t("chat.open", { name: driver.name.split(" ")[0] })}
          </Button>
        )}
        <Button
          variant="outline"
          className="min-h-12 flex-1"
          disabled={sharing}
          onClick={() => {
            setSharing(true)
            void shareTrip(trip.id, t("share.text"))
              .then((how) => props.toast(how === "copied" ? t("share.copied") : t("share.shared")))
              .catch((error: unknown) => props.toast(error instanceof Error ? error.message : t("share.failed")))
              .finally(() => setSharing(false))
          }}
        >
          {t("rider.trip.share")}
        </Button>
        <Button variant="outline" className="min-h-12 flex-1" onClick={() => setShowSos(true)}>
          <ShieldAlert className="size-4" /> {t("rider.trip.safety")}
        </Button>
      </div>
      {canCancel && (
        <button onClick={props.onCancel} className="mt-3 min-h-11 w-full rounded-xl text-sm font-semibold text-destructive">
          {t("rider.trip.cancelRide")}
        </button>
      )}
      <p className="mt-4 text-center text-xs text-muted-foreground">{t("rider.trip.fareTax", { fare: formatMoney(trip.fare) })}</p>
      <TripPinBar trip={trip} />
      {chatting && driver && (
        <ChatPanel tripId={trip.id} channel="rider_driver" me={{ sender: "rider", senderId: trip.riderId }} open otherName={driver.name.split(" ")[0]} onClose={() => setChatting(false)} toast={props.toast} />
      )}
      {showSos &&
        createPortal(
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 p-4 sm:items-center">
          <section role="dialog" aria-modal="true" aria-labelledby="sos-heading" className="w-full max-w-sm rounded-3xl bg-background p-5">
            <div className="flex items-center justify-between">
              <h2 id="sos-heading" className="text-xl font-semibold">
                {t("rider.sos.title")}
              </h2>
              <button onClick={() => setShowSos(false)} aria-label={t("common.close")} className="grid size-10 place-items-center rounded-full bg-secondary">
                <X className="size-5" />
              </button>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">{t("rider.sos.detail")}</p>
            {emergencyNumber && (
              <a href={`tel:${emergencyNumber.replace(/\s/g, "")}`} className="mt-4 flex min-h-12 items-center justify-center gap-2 rounded-xl border font-semibold">
                <Phone className="size-4" /> {t("rider.sos.call", { number: emergencyNumber })}
              </a>
            )}
            <Button
              className={`${emergencyNumber ? "mt-2" : "mt-4"} min-h-12 w-full`}
              disabled={props.busy}
              onClick={() => {
                void props.onSos().then(() => setShowSos(false))
              }}
            >
              {t("rider.sos.notify")}
            </Button>
          </section>
        </div>,
          document.body,
        )}
    </div>
  )
}

/** Make a live trip-sharing link (read-only, stops working when the trip ends) and share or copy it. */
async function shareTrip(tripId: string, text: string): Promise<"shared" | "copied"> {
  const token = await api.createTripShare(tripId)
  const url = `${window.location.origin}/share#${token}`
  if (navigator.share) {
    try {
      await navigator.share({ title: "Flyt", text, url })
      return "shared"
    } catch {
      // Closed the share sheet: copy instead.
    }
  }
  await navigator.clipboard.writeText(url)
  return "copied"
}

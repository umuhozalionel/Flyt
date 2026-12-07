"use client"

import { MapPin, Star, UserRound } from "lucide-react"
import { motion } from "motion/react"
import { useEffect } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { DriverJob } from "@/lib/api"
import { countdownText, OFFER_WARNING_SECONDS } from "@/lib/auto-offer"
import { pickupMinutes } from "@/lib/eta"
import { driverKmToPickup } from "@/lib/gps"
import { formatMoney } from "@/lib/format"
import { haptic } from "@/lib/haptics"
import { playOfferSound } from "@/lib/push"
import { useT, type TranslationKey } from "@/lib/i18n"
import { tripPlaceLabel } from "@/lib/places"
import type { Driver } from "@/lib/types"

/** Full-screen job offer with its countdown (m:ss, from the end time the server holds; last 30 seconds in orange). */
export function OfferScreen({ job, driver, secondsLeft, totalSeconds, busy, onAccept, onDecline }: { job: DriverJob; driver: Driver; secondsLeft: number; totalSeconds: number; busy: boolean; onAccept: () => void; onDecline: () => void }) {
  const t = useT()
  const { trip, rider } = job
  const km = driverKmToPickup(driver, trip).km
  const hire = trip.type === "hourly" || trip.type === "daily"
  // A chime and a vibration when the offer appears (the phone may block sound until the app was tapped once).
  useEffect(() => {
    playOfferSound()
    haptic("offer")
  }, [trip.id])
  return (
    <div className="fixed inset-0 z-40 flex justify-center bg-background">
      <motion.section initial={{ opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 380, damping: 32 }} role="dialog" aria-modal="true" aria-labelledby="offer-heading" className="flex w-full max-w-[430px] flex-col px-5 pb-6 pt-8">
        <div className="flex items-center justify-between">
          <h1 id="offer-heading" className="text-2xl font-semibold">
            {t("driver.offer.title")}
          </h1>
          <span
            data-testid="offer-countdown"
            className={`grid size-20 place-items-center rounded-full border-4 text-xl font-bold tabular-nums ${secondsLeft <= OFFER_WARNING_SECONDS ? "border-orange-500 text-orange-600 dark:text-orange-400" : "border-primary text-primary"}`}
            aria-label={t("driver.offer.timeLeft", { time: countdownText(secondsLeft) })}
          >
            {countdownText(secondsLeft)}
          </span>
        </div>
        <p className="mt-1 text-base font-semibold" data-testid="offer-trip">
          {t("driver.job.tripFor", { id: trip.id, name: rider.firstName })}
        </p>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-secondary">
          <div className={`h-full transition-all duration-1000 ${secondsLeft <= OFFER_WARNING_SECONDS ? "bg-orange-500" : "bg-primary"}`} style={{ width: `${Math.min(100, (secondsLeft / Math.max(1, totalSeconds)) * 100)}%` }} />
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <Badge variant="outline">{t(`tripType.${trip.type}` as TranslationKey)}</Badge>
          <span className="ml-auto text-3xl font-bold tabular-nums">{formatMoney(trip.fare)}</span>
        </div>
        <ol className="mt-5 flex flex-col gap-4 rounded-3xl border bg-card p-5 text-lg">
          <li className="flex items-start gap-3">
            <MapPin className="mt-1 size-5 shrink-0 text-primary" />
            <span>
              <span className="block text-xs uppercase text-muted-foreground">{t("driver.offer.pickup")}</span>
              {tripPlaceLabel(trip, "pickup")}
              <span className="block text-sm text-muted-foreground">{t("driver.offer.toPickup", { km, min: pickupMinutes(km) })}</span>
            </span>
          </li>
          <li className="flex items-start gap-3">
            <MapPin className="mt-1 size-5 shrink-0" />
            <span>
              <span className="block text-xs uppercase text-muted-foreground">{t("driver.offer.dropoff")}</span>
              {tripPlaceLabel(trip, "dropoff")}
              <span className="block text-sm text-muted-foreground">{hire ? t(trip.type === "hourly" ? "rider.detail.hours" : "rider.detail.days", { count: trip.hireQuantity ?? 1 }) : t("common.km", { km: trip.distanceKm })}</span>
            </span>
          </li>
        </ol>
        <p className="mt-4 flex items-center gap-2 text-base">
          <UserRound className="size-5" /> {rider.firstName}
          <span className="ml-2 inline-flex items-center gap-1 text-sm text-muted-foreground">
            <Star className="size-4 fill-amber-400 text-amber-400" /> {rider.rating != null ? rider.rating.toFixed(1) : t("driver.offer.newRider")}
          </span>
          <span className="text-sm text-muted-foreground">· {t(`payment.method.${trip.paymentMethod}` as TranslationKey)}</span>
        </p>
        <div className="mt-auto grid grid-cols-[1fr_1.6fr] gap-3 pt-6">
          <Button variant="outline" className="min-h-16 text-lg" disabled={busy} onClick={onDecline}>
            {t("driver.offer.decline")}
          </Button>
          <Button className="min-h-16 text-lg" disabled={busy || secondsLeft <= 0} onClick={onAccept}>
            {busy ? t("common.saving") : t("driver.offer.accept")}
          </Button>
        </div>
      </motion.section>
    </div>
  )
}

"use client"

import { CarFront, Clock3, Link2Off, MapPin } from "lucide-react"
import Link from "next/link"
import { useEffect, useState } from "react"
import { LiveBadge } from "@/components/shared/live-badge"
import { Logo } from "@/components/shared/logo"
import { MapSheet } from "@/components/shared/map-sheet"
import { MapView } from "@/components/shared/map-view"
import { Skeleton } from "@/components/shared/skeleton"
import { StatusBadge } from "@/components/shared/status-badge"
import * as api from "@/lib/api"
import { formatTime } from "@/lib/format"
import { useT, type TranslationKey } from "@/lib/i18n"
import { tripPlaceLabel } from "@/lib/places"
import type { SharedTripView } from "@/lib/types"
import { tripEnd } from "@/lib/map"
import { currentPauseSeconds, pauseText } from "@/lib/live-trip"
import { liveTripFrom } from "@/lib/use-live-trip"
import { useNow } from "@/lib/use-now"

function readToken() {
  if (typeof window === "undefined") return ""
  return window.location.hash.replace(/^#/, "").trim()
}

/**
 * Read-only live view of a shared trip. No sign-in, no phone numbers, no fare. The link stops working
 * when the trip ends or the rider stops sharing.
 */
export function SharedTripPage() {
  const t = useT()
  const [token, setToken] = useState<string>()
  const [state, setState] = useState<{ token?: string; trip?: SharedTripView; done: boolean }>({ done: false })
  useEffect(() => {
    const update = () => setToken(readToken())
    update()
    window.addEventListener("hashchange", update)
    return () => window.removeEventListener("hashchange", update)
  }, [])
  // People who open the link are not signed in, so the page asks again every 10 seconds (Step 19: the car moves).
  useEffect(() => {
    if (token === undefined) return
    let alive = true
    const load = () =>
      (token ? api.getSharedTrip(token) : Promise.resolve(undefined)).then(
        (trip) => alive && setState({ token, trip, done: true }),
        () => alive && setState({ token, done: true }),
      )
    void load()
    const timer = window.setInterval(load, 10_000)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [token])
  const loading = token === undefined || state.token !== token || !state.done
  const view = { loading }
  const trip = state.token === token ? state.trip : undefined
  // Steps 7 and 19: the same live view as the customer: the car (live GPS, or an estimated position with the reason),
  // the line to its next stop, the ETA and km left; the map follows the car until the person moves it.
  const now = useNow(trip?.pausedAt ? 1000 : 3000)
  const live = liveTripFrom(trip ? { ...trip, distanceKm: trip.distanceKm ?? 0 } : undefined, undefined, trip?.position, now)
  const stop = live.stop
  const eta = live.eta
  const [sheetHeight, setSheetHeight] = useState(0)

  const header = (
    <header className="flex h-14 shrink-0 items-center justify-between px-5">
      <Link href="/" aria-label={t("common.homeLink")}>
        <Logo small />
      </Link>
      <span className="text-xs font-semibold uppercase text-muted-foreground">{t("share.pageTag")}</span>
    </header>
  )

  if (trip)
    return (
      <main className="h-dvh bg-secondary/45 text-foreground">
        <div className="mx-auto flex h-dvh w-full max-w-[430px] flex-col border-x bg-background shadow-sm">
          {header}
          <div className="relative min-h-0 flex-1 overflow-hidden" data-testid="share-map">
            <MapView full pickup={tripEnd(trip, "pickup")} dropoff={tripEnd(trip, "dropoff")} car={live.car} toward={live.toward} follow={!!live.car} badge={live.car ? <LiveBadge source={live.source} ageSeconds={live.ageSeconds} /> : undefined} padding={{ bottom: sheetHeight }} />
            <MapSheet label={t("share.pageTag")} peek={196} maxShare={0.7} startLowered onHeight={setSheetHeight}>
              <div className="px-5 pb-6 pt-1">
                <p className="text-sm text-muted-foreground">{t("share.someone")}</p>
                <h1 className="mt-1 text-xl font-semibold">
                  {tripPlaceLabel(trip, "pickup")} → {tripPlaceLabel(trip, "dropoff")}
                </h1>
                {trip.pausedAt ? (
                  <p className="mt-2 flex items-center gap-2 text-sm font-semibold text-warning-foreground" data-testid="share-paused">
                    <Clock3 className="size-4" /> {t("share.paused", { time: pauseText(currentPauseSeconds(trip, now)) })}
                  </p>
                ) : eta ? (
                  <p className="mt-2 flex items-center gap-2 text-sm" data-testid="share-eta">
                    <Clock3 className="size-4 text-foreground" /> {t(stop === "pickup" ? "trip.eta.toPickup" : "trip.eta.toDropoff", { min: eta.minutes, km: eta.km })}
                  </p>
                ) : null}
                <div className="mt-3">
                  <StatusBadge status={trip.status} />
                </div>
                {trip.car && (
                  <div className="mt-4 flex items-center gap-3 rounded-2xl border bg-card p-4">
                    <CarFront className="size-6 text-foreground" />
                    <span className="text-sm">
                      <span className="block font-semibold">{t("share.driver", { name: trip.driverFirstName ?? "" })}</span>
                      <span className="text-muted-foreground">
                        {trip.car.colour} {trip.car.make} {trip.car.model} · <span className="font-semibold text-foreground">{trip.car.plate}</span>
                      </span>
                    </span>
                  </div>
                )}
                <ul className="mt-4 flex flex-col gap-2 rounded-2xl border bg-card p-4 text-sm">
                  <li className="flex items-center gap-2">
                    <MapPin className="size-4 text-foreground" /> {t("share.type", { type: t(`tripType.${trip.type}` as TranslationKey) })}
                  </li>
                  {!eta && trip.status === "driver_arriving" && trip.pickupEtaMinutes != null && (
                    <li className="flex items-center gap-2">
                      <Clock3 className="size-4 text-foreground" /> {t("share.eta", { min: trip.pickupEtaMinutes })}
                    </li>
                  )}
                  {trip.arrivedAt && <li>{t("share.arrivedAt", { time: formatTime(trip.arrivedAt) })}</li>}
                  {trip.startedAt && <li>{t("share.startedAt", { time: formatTime(trip.startedAt) })}</li>}
                </ul>
                <p className="mt-4 text-xs text-muted-foreground">{t("share.privacy")}</p>
              </div>
            </MapSheet>
          </div>
        </div>
      </main>
    )

  return (
    <main className="min-h-screen bg-secondary/45 text-foreground">
      <div className="mx-auto min-h-screen w-full max-w-[430px] border-x bg-background pb-10 shadow-sm">
        {header}
        {!token || !view.loading ? (
          <div className="mx-5 mt-10 flex flex-col items-center gap-3 rounded-3xl border border-dashed p-8 text-center">
            <Link2Off className="size-8 text-muted-foreground" />
            <h1 className="text-xl font-semibold">{t("share.endedTitle")}</h1>
            <p className="text-sm text-muted-foreground">{t("share.endedDetail")}</p>
          </div>
        ) : (
          <div className="mx-5 mt-4 flex flex-col gap-3" aria-busy>
            <Skeleton className="h-10 w-2/3" />
            <Skeleton className="h-56" />
            <Skeleton className="h-24" />
          </div>
        )}
      </div>
    </main>
  )
}

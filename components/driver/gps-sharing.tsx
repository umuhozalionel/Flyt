"use client"

import { LocateFixed, MapPinOff } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import * as api from "@/lib/api"
import { GPS_INTERVAL_MS } from "@/lib/gps"
import { useT } from "@/lib/i18n"
import type { LngLat } from "@/lib/map"
import type { Driver } from "@/lib/types"

export type GpsState = "off" | "asking" | "on" | "denied" | "unavailable" | "outside"

/**
 * Phase 10: while the driver is online or on a trip, the phone's position goes to Flyt about every 10 seconds.
 * Going offline stops it (and the server forgets the last position). On the web this works only while the
 * Flyt tab is open and the screen is on; the banner says so.
 */
export function useGpsSharing(driver: Pick<Driver, "id" | "status"> | undefined) {
  const sharing = !!driver && driver.status !== "offline"
  const [reading, setReading] = useState<{ state: Exclude<GpsState, "off">; position?: LngLat }>({ state: "asking" })
  const latest = useRef<GeolocationPosition | undefined>(undefined)
  const driverId = driver?.id

  useEffect(() => {
    if (!sharing || !driverId) return
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      queueMicrotask(() => setReading({ state: "unavailable" }))
      return
    }
    let stopped = false
    const send = () => {
      const found = latest.current
      if (!found || stopped) return
      const { latitude: lat, longitude: lng, accuracy, heading, speed } = found.coords
      api
        .reportPosition(driverId, { lat, lng, accuracy, heading: heading ?? undefined, speed: speed ?? undefined })
        .then(() => setReading({ state: "on", position: [lng, lat] }))
        .catch((error: unknown) => {
          // Outside Rwanda (a bad reading or a desktop far away): say so, keep trying.
          if (error instanceof Error && /outside Rwanda/i.test(error.message)) setReading({ state: "outside" })
        })
    }
    const watch = navigator.geolocation.watchPosition(
      (found) => {
        const first = !latest.current
        latest.current = found
        if (first) send()
      },
      (error) => setReading({ state: error.code === error.PERMISSION_DENIED ? "denied" : "unavailable" }),
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 20_000 },
    )
    const timer = window.setInterval(send, GPS_INTERVAL_MS)
    return () => {
      stopped = true
      navigator.geolocation.clearWatch(watch)
      window.clearInterval(timer)
      latest.current = undefined
    }
  }, [sharing, driverId])

  return sharing ? reading : { state: "off" as GpsState, position: undefined }
}

/** A one-line note over the driver's map: sharing, or why not. Shown only while online or on a trip. */
export function GpsBanner({ state }: { state: GpsState }) {
  const t = useT()
  if (state === "off") return null
  const ok = state === "on" || state === "asking"
  return (
    <p role="status" className={`flex items-start gap-2 rounded-2xl px-3 py-2 text-xs shadow ${ok ? "bg-background/95 text-muted-foreground" : "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100"}`}>
      {ok ? <LocateFixed className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /> : <MapPinOff className="mt-0.5 size-4 shrink-0" aria-hidden />}
      <span>{t(`gps.${state}`)}</span>
    </p>
  )
}

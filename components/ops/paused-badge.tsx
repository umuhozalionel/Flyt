"use client"

import { useEffect, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { useT } from "@/lib/i18n"
import { currentPauseSeconds, pauseAlertDue, pauseText } from "@/lib/live-trip"
import type { Trip } from "@/lib/types"

/** Step 7: "Paused 4:12" next to a trip's status in Dispatch, Trips and trip detail. Red-edged once the 15-minute alert is due. */
export function PausedBadge({ trip }: { trip: Pick<Trip, "status" | "pausedAt"> }) {
  const t = useT()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!trip.pausedAt) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [trip.pausedAt])
  if (!trip.pausedAt) return null
  const long = pauseAlertDue(trip, now)
  return (
    <Badge
      data-testid="paused-badge"
      variant="outline"
      className={`border-warning bg-warning-soft tabular-nums text-warning-foreground ${long ? "ring-2 ring-destructive" : ""}`}
    >
      {t("ops.trips.paused")} {pauseText(currentPauseSeconds(trip, now))}
    </Badge>
  )
}

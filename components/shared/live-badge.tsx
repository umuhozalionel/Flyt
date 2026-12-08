"use client"

import { useT } from "@/lib/i18n"
import type { CarSource } from "@/lib/live-trip"

/** "17 s", "4 min": how long ago the driver's last GPS position came. */
export function ageText(seconds: number) {
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min`
}

/**
 * Step 19: how the car's place on the map is known. "Live" while the driver's GPS is fresh; otherwise "Estimated
 * position" with the reason, so nobody takes an estimate for the real place.
 */
export function LiveBadge({ source, ageSeconds, className = "" }: { source: CarSource; ageSeconds?: number; className?: string }) {
  const t = useT()
  if (source === "live")
    return (
      <p data-testid="live-badge" data-source="live" role="status" className={`flex w-fit items-center gap-2 rounded-full bg-background/95 px-3 py-1.5 text-xs font-semibold shadow-lg ${className}`}>
        <span className="relative flex size-2.5">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60 motion-reduce:animate-none" />
          <span className="relative inline-flex size-2.5 rounded-full bg-success" />
        </span>
        {t("trip.source.live")}
      </p>
    )
  return (
    <div data-testid="live-badge" data-source="estimated" role="status" className={`w-fit max-w-[260px] rounded-2xl bg-background/95 px-3 py-1.5 text-xs shadow-lg ${className}`}>
      <p className="flex items-center gap-2 font-semibold">
        <span className="size-2.5 shrink-0 rounded-full bg-warning" />
        {t("trip.source.estimated")}
      </p>
      <p className="mt-0.5 text-muted-foreground">{ageSeconds != null && ageSeconds < 3600 ? t("trip.source.reasonAge", { time: ageText(ageSeconds) }) : t("trip.source.reason")}</p>
    </div>
  )
}

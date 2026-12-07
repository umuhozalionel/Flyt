"use client"

import { minutesUnseen } from "@/lib/auto-offer"
import { useT, type TranslationKey } from "@/lib/i18n"
import type { Driver } from "@/lib/types"
import { useNow } from "@/lib/use-now"

/**
 * Step 6: an online driver whose app was not seen for 2 minutes gets no automatic offers. Ops sees "Online · not seen
 * for X min" (Dispatch suggestions, the drivers list and the driver page). Nothing shows for anyone else.
 */
export function NotSeen({ driver, now }: { driver: Pick<Driver, "status" | "lastSeenAt">; now?: number }) {
  const t = useT()
  const clock = useNow(15_000)
  const minutes = minutesUnseen(driver, now ?? clock)
  if (minutes == null) return null
  return (
    <span className="block text-xs font-medium text-orange-600 dark:text-orange-400" data-testid="not-seen">
      {Number.isFinite(minutes) ? t("ops.drivers.notSeen", { minutes }) : t("ops.drivers.neverSeen")}
    </span>
  )
}

/** The driver's status for Ops tables: "Online · not seen for X min" replaces plain "Online" when the app went quiet. */
export function Presence({ driver }: { driver: Pick<Driver, "status" | "lastSeenAt"> }) {
  const t = useT()
  const clock = useNow(15_000)
  if (minutesUnseen(driver, clock) != null) return <NotSeen driver={driver} now={clock} />
  return <>{t(`ops.presence.${driver.status}` as TranslationKey)}</>
}

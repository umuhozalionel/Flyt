"use client"

import { Badge } from "@/components/ui/badge"
import { useT, type TranslationKey } from "@/lib/i18n"
import type { DocumentStatus, TripStatus } from "@/lib/types"

/** voided: a trip a platform admin voided shows "Voided" instead of its status. */
export function StatusBadge({ status, voided }: { status: TripStatus | DocumentStatus; voided?: boolean }) {
  const t = useT()
  if (voided) return <Badge variant="destructive">{t("status.voided")}</Badge>
  const variant = status === "completed" || status === "valid" ? "secondary" : status.startsWith("cancelled") || status === "expired" || status === "missing" || status === "rejected" ? "destructive" : "outline"
  return <Badge variant={variant}>{t(`status.${status}` as TranslationKey)}</Badge>
}

/** Badge for a compliance document, with the expiry date when there is one. */
export function DocumentBadge({ status }: { status: DocumentStatus }) {
  return <StatusBadge status={status} />
}

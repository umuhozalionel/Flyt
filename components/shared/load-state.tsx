"use client"

import { RotateCw } from "lucide-react"
import { Skeleton } from "@/components/shared/skeleton"
import { Button } from "@/components/ui/button"
import { useT } from "@/lib/i18n"
import { retryLoads } from "@/lib/use-live"

/** Placeholder while a screen's data loads. */
export function LoadingBlocks({ rows = 2, className = "" }: { rows?: number; className?: string }) {
  return (
    <div className={`flex flex-col gap-3 ${className}`} aria-busy role="status">
      <Skeleton className="h-24" />
      {Array.from({ length: Math.max(rows - 1, 0) }, (_, index) => (
        <Skeleton key={index} className={index === 0 ? "h-48" : "h-24"} />
      ))}
    </div>
  )
}

/** A short error with "Try again", which loads every screen's data again. */
export function LoadFailed({ className = "" }: { className?: string }) {
  const t = useT()
  return (
    <div role="alert" className={`flex flex-wrap items-center gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-sm ${className}`}>
      <span className="min-w-0 flex-1 basis-48 text-destructive">{t("load.failed")}</span>
      <Button variant="outline" className="min-h-11 bg-card" onClick={retryLoads}>
        <RotateCw className="size-4" aria-hidden /> {t("load.tryAgain")}
      </Button>
    </div>
  )
}

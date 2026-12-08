"use client"

import { ArrowRight, MapPin, ReceiptText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { formatDate } from "@/lib/format"
import { useT } from "@/lib/i18n"
import { tripPlaceLabel } from "@/lib/places"
import { FareSplit } from "@/components/shared/fare-split"
import type { TripAssignment } from "./types"

export function ReceiptScreen({ assignment, companyName, onDone, toast }: { assignment: TripAssignment; companyName?: string; onDone: () => void; toast: (message: string) => void }) {
  const t = useT()
  const { trip, firm } = assignment
  return (
    <div className="px-5 pb-8 pt-6">
      <p className="text-center text-xs font-semibold tracking-widest text-muted-foreground">{t("rider.receipt.heading")}</p>
      <h1 className="mt-2 text-center text-2xl font-semibold">{firm?.name ?? "—"}</h1>
      <p className="mt-1 text-center text-sm text-muted-foreground">{t(firm?.type === "flyt_direct" ? "rider.receipt.issuedBySole" : "rider.receipt.issuedBy", { firm: firm?.name ?? "—" })}</p>
      <div className="my-5 border-t border-dashed" />
      <div className="space-y-3 text-sm">
        <div className="flex justify-between">
          <span className="text-muted-foreground">{t("rider.receipt.number")}</span>
          <span className="font-mono">{trip.receiptNo ?? t("rider.receipt.pending")}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">{t("rider.receipt.tin")}</span>
          <span>{firm?.tin ?? "—"}</span>
        </div>
        {/* Step 20: Flyt Ltd's own record has no RURA licence to show until RURA answers (Ops > Settings > Compliance). */}
        {firm?.type !== "flyt_direct" && (
          <div className="flex justify-between">
            <span className="text-muted-foreground">{t("rider.receipt.licence")}</span>
            <span className="text-right">{firm?.ruraLicenceNo ?? "—"}</span>
          </div>
        )}
        <div className="flex justify-between">
          <span className="text-muted-foreground">{t("rider.receipt.date")}</span>
          <span>{formatDate(trip.completedAt ?? trip.createdAt)}</span>
        </div>
      </div>
      <div className="my-5 border-t border-dashed" />
      <div className="flex gap-3">
        <span className="grid size-8 place-items-center rounded-full bg-primary-soft">
          <MapPin className="size-4 text-foreground" />
        </span>
        <div>
          <p className="text-xs uppercase text-muted-foreground">{t("rider.receipt.route", { km: trip.distanceKm })}</p>
          <p className="mt-1 font-medium">
            {tripPlaceLabel(trip, "pickup")} → {tripPlaceLabel(trip, "dropoff")}
          </p>
        </div>
      </div>
      <div className="mt-5 border-t pt-4">
        <FareSplit trip={trip} firm={firm} companyName={companyName} />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{t("rider.receipt.taxNote")}</p>
      <div className="mt-6 grid grid-cols-2 gap-2">
        <Button variant="outline" className="min-h-12" onClick={() => window.print()}>
          <ReceiptText className="size-4" /> {t("rider.receipt.download")}
        </Button>
        <Button variant="outline" className="min-h-12" onClick={() => toast(t("rider.receipt.shareCopied"))}>
          <ArrowRight className="size-4" /> {t("rider.receipt.share")}
        </Button>
      </div>
      <Button className="mt-4 min-h-14 w-full" onClick={onDone}>
        {t("common.done")}
      </Button>
    </div>
  )
}

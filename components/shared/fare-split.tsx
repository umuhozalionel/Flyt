"use client"

import * as api from "@/lib/api"
import { companyPart, customerPart } from "@/lib/benefits"
import { formatMoney } from "@/lib/format"
import { useT } from "@/lib/i18n"
import { receiptVat } from "@/lib/tax"
import type { Firm, Trip } from "@/lib/types"
import { useFeatures } from "@/lib/use-features"
import { useLive } from "@/lib/use-live"

/**
 * Step 10: who pays what on a trip, then the VAT inside the fare when the firm is VAT registered and fares
 * include VAT. The company part is on the company's monthly invoice; the customer pays their part to the firm.
 */
export function FareSplit({ trip, firm, companyName, total = true }: { trip: Trip; firm?: Pick<Firm, "vatRegistered">; companyName?: string; total?: boolean }) {
  const t = useT()
  const settings = useLive(() => api.getSettings(), ["extras"])
  const company = companyPart(trip)
  const customer = customerPart(trip)
  // Step 20: no VAT line of any kind until RRA's answer on passenger transport VAT is Approved and switched on.
  const vatLinesOn = useFeatures().receiptVat
  const vat = settings.data ? receiptVat(trip.fare, settings.data, firm?.vatRegistered, vatLinesOn) : undefined
  return (
    <div className="space-y-2 text-sm" data-testid="fare-split">
      {company > 0 && (
        <>
          <div className="flex justify-between">
            <span className="text-muted-foreground">{t("split.fare")}</span>
            <span className="tabular-nums">{formatMoney(trip.fare)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">{t("split.companyPaysName", { company: companyName ?? t("rider.complete.yourCompany") })}</span>
            <span className="tabular-nums">{formatMoney(company)}</span>
          </div>
        </>
      )}
      {total && (
        <div className="flex justify-between border-t pt-2 text-base font-bold">
          <span>{company > 0 ? t("split.youPay") : t("rider.receipt.total")}</span>
          <span className="tabular-nums">{formatMoney(customer)}</span>
        </div>
      )}
      {vat ? (
        <p className="text-xs text-muted-foreground">{t("tax.ofWhich", { rate: vat.rate, amount: formatMoney(vat.amount), fare: formatMoney(trip.fare) })}</p>
      ) : vatLinesOn && settings.data && firm?.vatRegistered && !settings.data.vatIncluded ? (
        <p className="text-xs text-muted-foreground">{t("tax.addedByFirm")}</p>
      ) : null}
    </div>
  )
}

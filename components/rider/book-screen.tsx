"use client"

import { CalendarDays, CarFront, Check, ChevronRight, Clock3, Minus, Navigation2, Plus, Users, WifiOff } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/shared/skeleton"
import { formatMoney } from "@/lib/format"
import { useT, type TranslationKey } from "@/lib/i18n"
import { touchesAirport } from "@/lib/pricing"
import type { Company, DistanceSource, GeoPoint, PaymentMethod, TripType } from "@/lib/types"
import type { BookingDraft } from "./types"

export type OptionQuote = { fare: number; distanceKm: number; rate?: number; /** Step 13: road km or estimated. */ source?: DistanceSource } | { error: string }

const rideOptions: { type: TripType; label: TranslationKey; detail: TranslationKey; icon: typeof CarFront }[] = [
  { type: "private", label: "rider.book.private", detail: "rider.book.privateDetail", icon: CarFront },
  { type: "shared_commute", label: "rider.book.shared", detail: "rider.book.sharedDetail", icon: Users },
  { type: "airport", label: "rider.book.airport", detail: "rider.book.airportDetail", icon: Navigation2 },
  { type: "hourly", label: "rider.book.hourly", detail: "rider.book.hourlyDetail", icon: Clock3 },
  { type: "daily", label: "rider.book.daily", detail: "rider.book.dailyDetail", icon: CalendarDays },
]

const paymentOptions: { id: PaymentMethod; label: TranslationKey; mark: string }[] = [
  { id: "momo", label: "payment.momo", mark: "M" },
  { id: "airtel", label: "payment.airtelShort", mark: "A" },
  { id: "company_account", label: "payment.companyShort", mark: "▧" },
]

export function BookScreen(props: {
  draft: BookingDraft
  setDraft: (update: Partial<BookingDraft>) => void
  /** Step 4: open the map to set the pickup or drop-off point. */
  onPick: (kind: "pickup" | "dropoff") => void
  quotes?: Partial<Record<TripType, OptionQuote>>
  /** Minutes until the nearest free car reaches the pickup, per ride type. Missing type: no free car now. */
  etas?: Partial<Record<TripType, number>>
  company?: Company
  routeName?: string
  /** Step 10: the route found is public (any customer, customer pays). */
  publicRoute?: boolean
  /** Step 10: shared commute can be booked (company staff, or public routes are open). */
  sharedAvailable?: boolean
  /** Step 10: seats left on the departure nearest to the booking time. */
  seatsLeft?: number
  /** Step 10: who pays what for the selected ride, from the customer's staff group (fixed when they book). */
  split?: { companyPays: number; customerPays: number }
  /** Step 10: the company pays the whole ride, so "Company account" can be picked. */
  companyAccountOk?: boolean
  offline: boolean
  busy: boolean
  /** Not signed in yet: booking asks for the phone number first. */
  onConfirm: () => void
}) {
  const t = useT()
  const { draft, setDraft, quotes, company, busy } = props
  const airport = touchesAirport([draft.pickupAt.lng, draft.pickupAt.lat], [draft.dropoffAt.lng, draft.dropoffAt.lat])
  // Shared commute is only for company staff; airport only when one end is at the airport.
  const options = rideOptions.filter((option) => (option.type !== "airport" || airport) && (option.type !== "shared_commute" || !!props.sharedAvailable))
  // A seat on a company route is paid by the company; a seat on a public route by the customer.
  const shared = draft.type === "shared_commute" && !props.publicRoute
  // Step 21: "Company account" is shown only to a customer whose company pays this ride (or a company route).
  const shownPayments = paymentOptions.filter((method) => method.id !== "company_account" || shared || (company && props.companyAccountOk))
  const selected = quotes?.[draft.type]
  const isHire = draft.type === "hourly" || draft.type === "daily"

  // Step 4: each end is a point picked on the map; the row shows its address and opens the map picker.
  const pointRow = (label: TranslationKey, kind: "pickup" | "dropoff", point: GeoPoint, dot: string, bordered: boolean) => (
    <button onClick={() => props.onPick(kind)} className={`flex w-full items-center gap-3 text-left ${bordered ? "border-b pb-3" : "pt-3"}`}>
      <span className={`size-2.5 shrink-0 rounded-full ${dot}`} />
      <span className="w-16 shrink-0 text-xs uppercase text-muted-foreground">{t(label)}</span>
      <span className="min-w-0 flex-1 truncate py-2 text-sm font-medium" data-testid={`book-${kind}`}>
        {point.address ?? t(kind === "pickup" ? "rider.book.setPickup" : "rider.book.setDropoff")}
      </span>
      <span className="sr-only">{t("rider.book.change")}</span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  )

  return (
    <div className="px-5 pt-3">
      <h1 className="text-2xl font-semibold">{t("rider.book.title")}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{t("rider.book.fixedNote")}</p>
      <div className="mt-5 rounded-2xl border bg-card p-4">
        {pointRow("rider.book.pickup", "pickup", draft.pickupAt, "bg-primary", true)}
        {pointRow("rider.book.dropoff", "dropoff", draft.dropoffAt, "bg-foreground", false)}
      </div>
      <div className="mt-6 flex items-center justify-between">
        <h2 className="font-semibold">{t("rider.book.chooseRide")}</h2>
        <span className="text-xs text-muted-foreground">{t("rider.book.carsOnly")}</span>
      </div>
      <div className="mt-3 flex flex-col gap-2">
        {!quotes && [0, 1, 2].map((i) => <Skeleton key={i} className="h-[76px]" />)}
        {quotes && options.map(({ type, label, detail, icon: Icon }) => {
          const quote = quotes?.[type]
          return (
            <button
              key={type}
              onClick={() => setDraft({ type })}
              className={`flex min-h-[76px] items-center gap-3 rounded-2xl border p-3 text-left transition ${draft.type === type ? "border-primary bg-primary-soft ring-1 ring-primary" : "bg-card"}`}
            >
              <span className="grid size-11 place-items-center rounded-xl bg-secondary">
                <Icon className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{t(label)}</span>
                <span className="block text-xs text-muted-foreground">
                  {t(detail, { rate: quote && "rate" in quote && quote.rate ? formatMoney(quote.rate) : "", company: company?.name ?? "" })} · {!props.etas ? "…" : props.etas[type] != null ? t("rider.book.eta", { min: props.etas[type]! }) : t("rider.book.noCarNow")}
                </span>
              </span>
              <span className="text-right font-bold">{!quote ? "…" : "error" in quote ? <span className="text-xs font-medium text-muted-foreground">{quote.error}</span> : formatMoney(quote.fare)}</span>
              <span className={`grid size-5 place-items-center rounded-full border ${draft.type === type ? "border-primary bg-primary text-primary-foreground" : "border-input"}`}>
                {draft.type === type && <Check className="size-3" />}
              </span>
            </button>
          )
        })}
      </div>
      {draft.type === "shared_commute" && (
        <p className="mt-2 text-xs text-muted-foreground">
          {props.routeName ? t("rider.book.sharedRoute", { route: props.routeName }) : t("rider.book.sharedNoRoute")}
          {props.routeName && props.seatsLeft != null && <span className="ml-1 font-semibold text-foreground" data-testid="seats-left">{props.seatsLeft > 0 ? t("seats.left", { count: props.seatsLeft }) : t("seats.full")}</span>}
        </p>
      )}
      {isHire && (
        <div className="mt-3 flex min-h-12 items-center justify-between rounded-xl border bg-card px-4 text-sm">
          <span>{draft.type === "hourly" ? t("rider.book.hours") : t("rider.book.days")}</span>
          <span className="flex items-center gap-3">
            <button className="grid size-10 place-items-center rounded-full bg-secondary disabled:opacity-40" disabled={draft.hireQuantity <= 1} onClick={() => setDraft({ hireQuantity: draft.hireQuantity - 1 })} aria-label={t("rider.book.less")}>
              <Minus className="size-4" />
            </button>
            <span className="w-6 text-center font-semibold" aria-live="polite">
              {draft.hireQuantity}
            </span>
            <button className="grid size-10 place-items-center rounded-full bg-secondary disabled:opacity-40" disabled={draft.hireQuantity >= (draft.type === "hourly" ? 12 : 7)} onClick={() => setDraft({ hireQuantity: draft.hireQuantity + 1 })} aria-label={t("rider.book.more")}>
              <Plus className="size-4" />
            </button>
          </span>
        </div>
      )}
      <button onClick={() => setDraft({ schedule: !draft.schedule })} className="mt-5 flex min-h-12 w-full items-center gap-3 rounded-xl border bg-card px-4 text-sm">
        <CalendarDays className="size-4" />
        <span className="flex-1 text-left">{draft.schedule ? t("rider.book.scheduleThis") : t("rider.book.now")}</span>
        <span className="text-foreground">{draft.schedule ? t("rider.book.on") : t("rider.book.schedule")}</span>
      </button>
      {draft.schedule && (
        <input aria-label={t("rider.book.scheduledTime")} type="datetime-local" value={draft.scheduledFor} onChange={(event) => setDraft({ scheduledFor: event.target.value })} className="mt-2 min-h-12 w-full rounded-xl border bg-card px-4 text-sm" />
      )}
      <h2 className="mt-6 font-semibold">{t("rider.book.payWith")}</h2>
      <div className={`mt-3 grid gap-2 ${shownPayments.length === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
        {shownPayments.map((method) => (
          <button
            key={method.id}
            onClick={() => setDraft({ payment: method.id })}
            aria-pressed={(shared ? "company_account" : draft.payment) === method.id}
            disabled={(method.id === "company_account" && !(company && props.companyAccountOk) && !shared) || (shared && method.id !== "company_account") || (draft.type === "shared_commute" && !shared && method.id === "company_account")}
            className={`min-h-[64px] rounded-xl border px-2 text-xs font-semibold ${(shared ? "company_account" : draft.payment) === method.id ? "border-primary bg-primary-soft" : "bg-card"} disabled:cursor-not-allowed disabled:opacity-40`}
          >
            <span className="block">{method.mark}</span>
            {t(method.label)}
          </button>
        ))}
      </div>
      {(shared || (draft.payment === "company_account" && props.companyAccountOk) || (props.split && props.split.companyPays > 0 && props.split.customerPays === 0)) && company && <p className="mt-2 text-xs text-muted-foreground">{t("rider.book.billedTo", { company: company.name })}</p>}
      {!shared && props.split && props.split.companyPays > 0 && props.split.customerPays > 0 && company && (
        <p className="mt-2 rounded-xl bg-primary-soft px-3 py-2 text-sm font-medium" data-testid="booking-split">
          {t("split.line", { company: company.name, part: formatMoney(props.split.companyPays), you: formatMoney(props.split.customerPays) })}
        </p>
      )}
      <div className="mt-5 rounded-xl bg-secondary px-4 py-3">
        <div className="flex justify-between text-sm">
          <span data-testid="book-km">
            {selected && !("error" in selected)
              ? t(selected.source === "road" ? "rider.book.estimateRoad" : selected.source === "estimated" ? "rider.book.estimateEstimated" : "rider.book.estimate", { km: selected.distanceKm })
              : t("rider.book.estimateNoKm")}
          </span>
          <span className="font-bold">{selected && !("error" in selected) ? formatMoney(selected.fare) : "—"}</span>
        </div>
        {selected && !("error" in selected) && selected.source === "estimated" && !isHire && <p className="mt-1 text-xs text-muted-foreground">{t("rider.book.estimatedNote")}</p>}
        <p className="mt-1 text-xs text-muted-foreground">{t("rider.book.fixedTax")}</p>
      </div>
      {props.offline && (
        <p role="alert" className="mt-4 flex items-center gap-2 rounded-xl bg-destructive/10 p-3 text-sm text-destructive">
          <WifiOff className="size-4 shrink-0" /> {t("common.offlineBook")}
        </p>
      )}
      <div className="sticky bottom-0 -mx-5 mt-4 border-t bg-background/95 px-5 pb-4 pt-3 backdrop-blur">
        <Button onClick={props.onConfirm} disabled={busy || props.offline || !selected || "error" in selected || (draft.type === "shared_commute" && props.seatsLeft != null && props.seatsLeft <= 0)} className="min-h-14 w-full rounded-2xl text-base">
          {busy ? t("rider.book.finding") : selected && !("error" in selected) ? t("rider.book.confirm", { fare: formatMoney(props.split && !shared && props.split.customerPays > 0 ? props.split.customerPays : selected.fare) }) : t("rider.book.confirmPlain")}
        </Button>
        <p className="mt-2 text-center text-xs text-muted-foreground">{t("rider.book.payDirect")}</p>
      </div>
    </div>
  )
}

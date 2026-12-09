"use client"

import { DayInput, DayTimeInput } from "@/components/ui/day-input"
import { useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Field, Input, Select } from "@/components/ui/input"
import { Table, TBody, Td, Th, THead, Tr } from "@/components/ui/table"
import * as api from "@/lib/api"
import { platformFeeChoices } from "@/lib/config"
import { formatMoney } from "@/lib/format"
import { useT } from "@/lib/i18n"
import { distanceBetween, placeName, places } from "@/lib/places"
import { activePlan, distanceFare, EMPTY_TARIFF, fareSplit, sharedSeatFare } from "@/lib/pricing"
import type { AirportZone, Firm, PlatformFeePercent, PricingConfig, PricingPlan } from "@/lib/types"
import { errorText, useOps } from "./ops-context"
import { useOpsData } from "./ops-data"
import { Card, LoadError, Loading, PageHeader } from "./ops-ui"
import { TipsSwitch } from "./additions-settings"
import { ReasonAction, ReasonDialog, withReason } from "./record-actions"
import { useLive } from "@/lib/use-live"
import { fromKigaliInput, kigaliInputValue } from "@/lib/time"
import { formatDate } from "@/lib/format"

function useRun() {
  const t = useT()
  const { toast } = useOps()
  const [busy, setBusy] = useState(false)
  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true)
    try {
      await action()
      toast(done)
      return true
    } catch (caught) {
      toast(errorText(caught, t("ops.actionFailed")))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, run }
}

export function PricingScreen() {
  const t = useT()
  const { isPlatform } = useOps()
  const { data, error } = useOpsData()
  if (error && !data) return <LoadError error={error} />
  if (!data) return <Loading />
  // Firm admins see their own firm only: the fee Flyt charges (read-only) and their own hire rates.
  if (!isPlatform) return <FirmPricing firm={data.firms[0]} />
  const pricing = data.pricing
  return (
    <>
      <PageHeader title={t("ops.pricing.title")} detail={t("ops.pricing.detail")} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <TariffCard key={JSON.stringify(pricing.tariff ?? null)} pricing={pricing} />
        {pricing.plans.map((plan) => (
          <PlanCard key={`${plan.name}-${plan.firstKm}-${plan.perKm}-${plan.sharedSeatPercent}`} plan={plan} />
        ))}
        <PriceChanges />
        <FarePreview pricing={pricing} />
        <FirmFees firms={data.firms} />
        <AirportZones key={JSON.stringify(pricing.airportZones) + activePlan(pricing).name} pricing={pricing} />
      </div>
    </>
  )
}

/**
 * Step 13: the RURA taxi tariff the prices follow: its name and date, the airport prices and the waiting rule.
 * "Tariff not confirmed with RURA" until the tariff question in Settings > Compliance is Approved.
 */
function TariffCard({ pricing }: { pricing: PricingConfig }) {
  const t = useT()
  const { busy, run } = useRun()
  const compliance = useLive(() => api.getComplianceItems(), ["compliance"])
  const confirmed = compliance.data?.find((item) => item.id === "rura-tariff")?.status === "approved"
  const tariff = pricing.tariff ?? EMPTY_TARIFF
  const text = (value: number | undefined) => (value == null ? "" : String(value))
  const [values, setValues] = useState({
    name: tariff.name,
    decidedOn: tariff.decidedOn ?? "",
    airportFirstKm: text(tariff.airportFirstKm),
    airportPerKm: text(tariff.airportPerKm),
    waitingFreeMinutes: text(tariff.waitingFreeMinutes),
    waitingBlockMinutes: text(tariff.waitingBlockMinutes),
    waitingBlockRwf: text(tariff.waitingBlockRwf),
  })
  const set = (key: keyof typeof values) => (event: { target: { value: string } }) => setValues((current) => ({ ...current, [key]: event.target.value }))
  const changed = JSON.stringify(values) !== JSON.stringify({ name: tariff.name, decidedOn: tariff.decidedOn ?? "", airportFirstKm: text(tariff.airportFirstKm), airportPerKm: text(tariff.airportPerKm), waitingFreeMinutes: text(tariff.waitingFreeMinutes), waitingBlockMinutes: text(tariff.waitingBlockMinutes), waitingBlockRwf: text(tariff.waitingBlockRwf) })
  const number = (value: string) => (value.trim() === "" ? undefined : Number(value))
  const plan = activePlan(pricing)
  return (
    <Card
      className="lg:col-span-2"
      title={t("tariff.title")}
      action={compliance.data && (confirmed ? <Badge>{t("tariff.confirmed")}</Badge> : <Badge variant="destructive" data-testid="tariff-unconfirmed">{t("tariff.notConfirmed")}</Badge>)}
    >
      <p className="text-sm text-muted-foreground">{t("tariff.detail")}</p>
      <p className="mt-2 text-sm font-medium" data-testid="tariff-shown">
        {tariff.name ? `${tariff.name}${tariff.decidedOn ? ` · ${new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${tariff.decidedOn}T00:00:00Z`))}` : ""}` : t("tariff.none")}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        {t("ops.pricing.plan", { name: plan.name })}: {formatMoney(plan.firstKm)} · {formatMoney(plan.perKm)}/km
        {tariff.airportFirstKm != null && tariff.airportPerKm != null && ` · ${t("tariff.airportShort")}: ${formatMoney(tariff.airportFirstKm)} · ${formatMoney(tariff.airportPerKm)}/km`}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">{t("tariff.waitingRule", { free: tariff.waitingFreeMinutes, price: formatMoney(tariff.waitingBlockRwf), block: tariff.waitingBlockMinutes })}</p>
      <p className="mt-1 text-xs text-muted-foreground">{t("tariff.waitingLater")}</p>
      {!confirmed && compliance.data && <p className="mt-1 text-xs text-muted-foreground">{t("tariff.notConfirmedDetail")}</p>}
      <form
        className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4"
        onSubmit={(event) => {
          event.preventDefault()
          void run(
            () =>
              api.setTariff({
                name: values.name,
                decidedOn: values.decidedOn || undefined,
                airportFirstKm: number(values.airportFirstKm),
                airportPerKm: number(values.airportPerKm),
                waitingFreeMinutes: Number(values.waitingFreeMinutes),
                waitingBlockMinutes: Number(values.waitingBlockMinutes),
                waitingBlockRwf: Number(values.waitingBlockRwf),
              }),
            t("tariff.saved"),
          )
        }}
      >
        <Field id="tariff-name" label={t("tariff.name")} className="sm:col-span-3">
          <Input id="tariff-name" required maxLength={160} value={values.name} onChange={set("name")} />
        </Field>
        <Field id="tariff-date" label={t("tariff.date")}>
          <DayInput id="tariff-date" value={values.decidedOn} onChange={set("decidedOn")} />
        </Field>
        <Field id="tariff-airport-first" label={t("tariff.airportFirstKm")}>
          <Input id="tariff-airport-first" type="number" min={0} step={1} inputMode="numeric" value={values.airportFirstKm} onChange={set("airportFirstKm")} />
        </Field>
        <Field id="tariff-airport-per" label={t("tariff.airportPerKm")}>
          <Input id="tariff-airport-per" type="number" min={0} step={1} inputMode="numeric" value={values.airportPerKm} onChange={set("airportPerKm")} />
        </Field>
        <Field id="tariff-wait-free" label={t("tariff.waitingFree")}>
          <Input id="tariff-wait-free" type="number" min={0} max={120} step={1} required inputMode="numeric" value={values.waitingFreeMinutes} onChange={set("waitingFreeMinutes")} />
        </Field>
        <Field id="tariff-wait-block" label={t("tariff.waitingBlock")}>
          <Input id="tariff-wait-block" type="number" min={1} max={60} step={1} required inputMode="numeric" value={values.waitingBlockMinutes} onChange={set("waitingBlockMinutes")} />
        </Field>
        <Field id="tariff-wait-rwf" label={t("tariff.waitingRwf")}>
          <Input id="tariff-wait-rwf" type="number" min={0} step={1} required inputMode="numeric" value={values.waitingBlockRwf} onChange={set("waitingBlockRwf")} />
        </Field>
        <div className="flex items-end justify-end sm:col-span-3">
          <Button type="submit" className="min-h-11" disabled={busy || !changed}>
            {busy ? t("common.saving") : t("tariff.save")}
          </Button>
        </div>
      </form>
    </Card>
  )
}

function PlanCard({ plan }: { plan: PricingPlan }) {
  const t = useT()
  const { busy, run } = useRun()
  const [values, setValues] = useState({ firstKm: String(plan.firstKm), perKm: String(plan.perKm), sharedSeatPercent: String(plan.sharedSeatPercent) })
  const [confirming, setConfirming] = useState(false)
  const [scheduling, setScheduling] = useState(false)
  const [startsAt, setStartsAt] = useState("")
  const { toast } = useOps()
  const set = (key: keyof typeof values) => (event: { target: { value: string } }) => setValues((current) => ({ ...current, [key]: event.target.value }))
  const changed = values.firstKm !== String(plan.firstKm) || values.perKm !== String(plan.perKm) || values.sharedSeatPercent !== String(plan.sharedSeatPercent)
  return (
    <Card
      title={t("ops.pricing.plan", { name: plan.name })}
      action={
        plan.isActive ? (
          <Badge>{t("ops.pricing.active")}</Badge>
        ) : (
          <Button size="sm" variant="outline" className="min-h-11" onClick={() => setConfirming(true)}>
            {t("ops.pricing.makeActive")}
          </Button>
        )
      }
    >
      <form
        className="grid grid-cols-1 gap-3 sm:grid-cols-3"
        onSubmit={(event) => {
          event.preventDefault()
          // Step 9: a price change has a start time and a reason; trips already booked keep their price.
          setStartsAt(kigaliInputValue(new Date()))
          setScheduling(true)
        }}
      >
        <Field id={`${plan.name}-first`} label={t("ops.pricing.firstKm")}>
          <Input id={`${plan.name}-first`} type="number" min={0} step={1} required inputMode="numeric" value={values.firstKm} onChange={set("firstKm")} />
        </Field>
        <Field id={`${plan.name}-per`} label={t("ops.pricing.perKm")}>
          <Input id={`${plan.name}-per`} type="number" min={0} step={1} required inputMode="numeric" value={values.perKm} onChange={set("perKm")} />
        </Field>
        <Field id={`${plan.name}-seat`} label={t("ops.pricing.seatPercent")}>
          <Input id={`${plan.name}-seat`} type="number" min={1} max={100} step={1} required inputMode="numeric" value={values.sharedSeatPercent} onChange={set("sharedSeatPercent")} />
        </Field>
        <p className="text-xs text-muted-foreground sm:col-span-3">{t("ops.pricing.example", { fare: formatMoney(distanceFare(5, plan)), seat: formatMoney(sharedSeatFare(5, plan)) })}</p>
        <div className="flex justify-end sm:col-span-3">
          <Button type="submit" className="min-h-11" disabled={busy || !changed}>
            {busy ? t("common.saving") : t("ops.pricing.save")}
          </Button>
        </div>
      </form>
      {scheduling && (
        <ReasonDialog
          title={t("ops.pricing.plan", { name: plan.name })}
          detail={t("admin.price.line", { plan: plan.name, first: formatMoney(Number(values.firstKm)), per: formatMoney(Number(values.perKm)), seat: values.sharedSeatPercent })}
          confirmLabel={t("ops.pricing.save")}
          onClose={() => setScheduling(false)}
          onConfirm={async (reason) => {
            const when = fromKigaliInput(startsAt)
            if (!when) throw new Error(t("admin.price.startsHint"))
            const change = await api.schedulePlanChange(plan.name, { firstKm: Number(values.firstKm), perKm: Number(values.perKm), sharedSeatPercent: Number(values.sharedSeatPercent) }, when, reason)
            toast(t("admin.price.scheduled", { time: formatDate(change.startsAt) }))
          }}
        >
          <Field id={`${plan.name}-starts`} label={t("admin.price.startsAt")} hint={t("admin.price.startsHint")}>
            <DayTimeInput id={`${plan.name}-starts`} required value={startsAt} onChange={(event) => setStartsAt(event.target.value)} />
          </Field>
        </ReasonDialog>
      )}
      {confirming && (
        <Dialog title={t("ops.pricing.confirmTitle", { name: plan.name })} description={t("ops.pricing.confirmDetail")} onClose={() => setConfirming(false)} closeLabel={t("common.close")}>
          <div className="flex justify-end gap-2">
            <Button variant="outline" className="min-h-11" onClick={() => setConfirming(false)}>
              {t("ops.form.cancel")}
            </Button>
            <Button className="min-h-11" disabled={busy} onClick={() => void run(() => api.setActivePlan(plan.name), t("ops.pricing.activated", { name: plan.name })).then(() => setConfirming(false))}>
              {t("ops.pricing.makeActive")}
            </Button>
          </div>
        </Dialog>
      )}
    </Card>
  )
}

function FarePreview({ pricing }: { pricing: PricingConfig }) {
  const t = useT()
  const [km, setKm] = useState("5")
  const [fee, setFee] = useState("12")
  const distance = Number(km)
  const valid = Number.isFinite(distance) && distance > 0 && distance <= 200
  return (
    <Card title={t("ops.pricing.preview")}>
      <div className="grid grid-cols-2 gap-3">
        <Field id="preview-km" label={t("ops.pricing.previewKm")}>
          <Input id="preview-km" type="number" min={0.5} max={200} step={0.5} inputMode="decimal" value={km} onChange={(event) => setKm(event.target.value)} />
        </Field>
        <Field id="preview-fee" label={t("ops.pricing.previewFee")}>
          <Select id="preview-fee" value={fee} onChange={(event) => setFee(event.target.value)}>
            {platformFeeChoices.map((choice) => (
              <option key={choice} value={choice}>
                {choice}%
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {valid ? (
        <Table className="mt-3 min-w-0">
          <THead>
            <tr>
              <Th>{t("ops.pricing.previewPlan")}</Th>
              <Th className="text-right">{t("ops.pricing.previewPrivate")}</Th>
              <Th className="text-right">{t("ops.pricing.previewSeat")}</Th>
              <Th className="text-right">{t("ops.pricing.previewFlyt")}</Th>
              <Th className="text-right">{t("ops.pricing.previewFirm")}</Th>
            </tr>
          </THead>
          <TBody>
            {pricing.plans.map((plan) => {
              const fare = distanceFare(distance, plan)
              const split = fareSplit(fare, Number(fee))
              return (
                <Tr key={plan.name}>
                  <Td className="font-medium">
                    {plan.name}
                    {plan.isActive && <span className="ml-1 text-xs text-muted-foreground">({t("ops.pricing.active")})</span>}
                  </Td>
                  <Td className="text-right tabular-nums">{formatMoney(fare)}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(sharedSeatFare(distance, plan))}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(split.platformFee)}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(split.firmKeeps)}</Td>
                </Tr>
              )
            })}
          </TBody>
        </Table>
      ) : (
        <p className="mt-3 text-sm text-destructive">{t("ops.pricing.previewInvalid")}</p>
      )}
      <p className="mt-2 text-xs text-muted-foreground">{t("common.taxNote")}</p>
    </Card>
  )
}

function FirmFees({ firms }: { firms: { id: string; name: string; feePercent: PlatformFeePercent }[] }) {
  const t = useT()
  const { toast } = useOps()
  const [pending, setPending] = useState<{ id: string; name: string; percent: PlatformFeePercent }>()
  return (
    <Card title={t("ops.pricing.fees")}>
      <p className="mb-3 text-xs text-muted-foreground">{t("ops.pricing.feesDetail")}</p>
      <ul className="divide-y text-sm">
        {firms.map((firm) => (
          <li key={firm.id} className="flex items-center gap-3 py-2">
            <label htmlFor={`fee-${firm.id}`} className="min-w-0 flex-1 font-medium">
              {firm.name}
            </label>
            <Select id={`fee-${firm.id}`} className="w-24" value={firm.feePercent} onChange={(event) => setPending({ id: firm.id, name: firm.name, percent: Number(event.target.value) as PlatformFeePercent })}>
              {platformFeeChoices.map((choice) => (
                <option key={choice} value={choice}>
                  {choice}%
                </option>
              ))}
            </Select>
          </li>
        ))}
      </ul>
      {pending && (
        <ReasonDialog
          title={t("admin.feeTitle", { name: pending.name, percent: pending.percent })}
          detail={t("ops.pricing.feesDetail")}
          confirmLabel={t("ops.pricing.save")}
          onClose={() => setPending(undefined)}
          onConfirm={async (reason) => {
            await withReason(reason, () => api.setFirmFee(pending.id, pending.percent))
            toast(t("ops.pricing.feeSaved", { name: pending.name, percent: pending.percent }))
          }}
        />
      )}
    </Card>
  )
}

function AirportZones({ pricing }: { pricing: PricingConfig }) {
  const t = useT()
  const { busy, run } = useRun()
  const plan = activePlan(pricing)
  const zonePlaces = places.filter((place) => place.id !== "airport")
  const [prices, setPrices] = useState<Record<string, string>>(() => Object.fromEntries(zonePlaces.map((place) => [place.id, String(pricing.airportZones.find((zone) => zone.placeId === place.id)?.price ?? "")])))
  return (
    <Card title={t("ops.pricing.zones")}>
      <p className="mb-3 text-xs text-muted-foreground">{t("ops.pricing.zonesDetail", { plan: plan.name })}</p>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          const zones: AirportZone[] = zonePlaces.map((place) => (prices[place.id]?.trim() ? { placeId: place.id, price: Number(prices[place.id]) } : { placeId: place.id }))
          void run(() => api.updateAirportZones(zones), t("ops.pricing.zonesSaved"))
        }}
      >
        <ul className="divide-y text-sm">
          {zonePlaces.map((place) => (
            <li key={place.id} className="flex items-center gap-3 py-2">
              <label htmlFor={`zone-${place.id}`} className="min-w-0 flex-1">
                <span className="font-medium">{placeName(place.id)}</span>
                <span className="block text-xs text-muted-foreground">{t("ops.pricing.formula", { fare: formatMoney(distanceFare(distanceBetween(place.id, "airport"), plan)), km: distanceBetween(place.id, "airport") })}</span>
              </label>
              <Input id={`zone-${place.id}`} type="number" min={1} step={1} inputMode="numeric" placeholder={t("ops.pricing.usesFormula")} className="w-32" value={prices[place.id] ?? ""} onChange={(event) => setPrices((current) => ({ ...current, [place.id]: event.target.value }))} />
            </li>
          ))}
        </ul>
        <div className="mt-3 flex justify-end">
          <Button type="submit" className="min-h-11" disabled={busy}>
            {busy ? t("common.saving") : t("ops.pricing.saveZones")}
          </Button>
        </div>
      </form>
    </Card>
  )
}

function FirmPricing({ firm }: { firm?: Firm }) {
  const t = useT()
  const { busy, run } = useRun()
  const [values, setValues] = useState({ hourlyRate: firm?.hourlyRate != null ? String(firm.hourlyRate) : "", dailyRate: firm?.dailyRate != null ? String(firm.dailyRate) : "" })
  if (!firm) return <PageHeader title={t("ops.pricing.title")} detail={t("ops.pricing.noFirm")} />
  const asRate = (value: string) => (value.trim() ? Number(value) : undefined)
  const changed = asRate(values.hourlyRate) !== firm.hourlyRate || asRate(values.dailyRate) !== firm.dailyRate
  const set = (key: keyof typeof values) => (event: { target: { value: string } }) => setValues((current) => ({ ...current, [key]: event.target.value }))
  const example = fareSplit(10000, firm.feePercent)
  return (
    <>
      <PageHeader title={t("ops.pricing.title")} detail={t("ops.pricing.firmDetail", { name: firm.name })} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={t("ops.pricing.firmFee")}>
          <p className="text-3xl font-semibold tabular-nums">{firm.feePercent}%</p>
          <p className="mt-2 text-sm text-muted-foreground">{t("ops.pricing.firmFeeDetail", { fare: formatMoney(example.fare), fee: formatMoney(example.platformFee), keeps: formatMoney(example.firmKeeps) })}</p>
          <p className="mt-2 text-xs text-muted-foreground">{t("ops.pricing.firmFeeReadOnly")}</p>
        </Card>
        <Card title={t("ops.pricing.rates")}>
          <form
            className="grid grid-cols-1 gap-3 sm:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault()
              void run(() => api.setFirmRates(firm.id, { hourlyRate: asRate(values.hourlyRate), dailyRate: asRate(values.dailyRate) }), t("ops.pricing.ratesSaved"))
            }}
          >
            <Field id="firm-hourly" label={t("ops.pricing.hourlyRate")}>
              <Input id="firm-hourly" type="number" min={1} step={1} inputMode="numeric" placeholder={t("ops.pricing.notOffered")} value={values.hourlyRate} onChange={set("hourlyRate")} />
            </Field>
            <Field id="firm-daily" label={t("ops.pricing.dailyRate")}>
              <Input id="firm-daily" type="number" min={1} step={1} inputMode="numeric" placeholder={t("ops.pricing.notOffered")} value={values.dailyRate} onChange={set("dailyRate")} />
            </Field>
            <p className="text-xs text-muted-foreground sm:col-span-2">{t("ops.pricing.ratesDetail")}</p>
            <div className="flex justify-end sm:col-span-2">
              <Button type="submit" className="min-h-11" disabled={busy || !changed}>
                {busy ? t("common.saving") : t("ops.pricing.saveRates")}
              </Button>
            </div>
          </form>
        </Card>
        <div className="lg:col-span-2">
          <TipsSwitch firm={firm} />
        </div>
      </div>
    </>
  )
}

/** Step 9: price changes with their start time. A change waiting to start can be cancelled. */
function PriceChanges() {
  const t = useT()
  const { toast } = useOps()
  const changes = useLive(() => api.getPricingChanges(), ["pricing"])
  const list = (changes.data ?? []).slice(0, 10)
  return (
    <Card title={t("admin.price.upcoming")} className="lg:col-span-2">
      {list.length ? (
        <ul className="divide-y text-sm" data-testid="price-changes">
          {list.map((change) => (
            <li key={change.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className="font-medium">{t("admin.price.line", { plan: change.planName, first: formatMoney(change.firstKm), per: formatMoney(change.perKm), seat: change.sharedSeatPercent })}</span>
              <span className="text-muted-foreground">
                {change.cancelledAt ? t("admin.price.cancelled") : change.appliedAt ? t("admin.price.applied", { time: formatDate(change.appliedAt) }) : t("admin.price.waiting", { time: formatDate(change.startsAt) })}
              </span>
              <span className="w-full text-xs text-muted-foreground">{change.reason}</span>
              {!change.appliedAt && !change.cancelledAt && (
                <ReasonAction
                  label={t("admin.price.cancel")}
                  title={t("admin.price.cancelTitle", { plan: change.planName, time: formatDate(change.startsAt) })}
                  destructive
                  run={async (reason) => {
                    await api.cancelPlanChange(change.id, reason)
                    toast(t("admin.done"))
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t("admin.price.none")}</p>
      )}
    </Card>
  )
}

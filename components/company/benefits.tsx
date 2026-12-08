"use client"

import { Pencil, Plus } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Field, Input, Select } from "@/components/ui/input"
import { errorText } from "@/components/ops/ops-context"
import * as api from "@/lib/api"
import { formatMoney } from "@/lib/format"
import { useT, type TranslationKey } from "@/lib/i18n"
import type { BenefitKind, CompanyBenefit, TripType } from "@/lib/types"

const rideTypes: TripType[] = ["private", "airport", "hourly", "daily"]
const dayKeys: TranslationKey[] = ["benefit.day.1", "benefit.day.2", "benefit.day.3", "benefit.day.4", "benefit.day.5", "benefit.day.6", "benefit.day.7"]

/** One line on what a staff group gets, e.g. "50% of each ride · up to Rwf 30,000 and 20 trips a month · Mon to Fri 06:00 to 21:00". */
export function describeBenefit(t: ReturnType<typeof useT>, benefit: CompanyBenefit) {
  const parts = [
    benefit.kind === "full" ? t("benefit.full") : benefit.kind === "percent" ? t("benefit.percent", { value: benefit.value }) : t("benefit.amount", { amount: formatMoney(benefit.value) }),
  ]
  if (benefit.monthlyLimitRwf) parts.push(t("benefit.limitRwf", { amount: formatMoney(benefit.monthlyLimitRwf) }))
  if (benefit.monthlyLimitTrips) parts.push(t("benefit.limitTrips", { count: benefit.monthlyLimitTrips }))
  if (benefit.rideTypes?.length) parts.push(benefit.rideTypes.map((type) => t(`tripType.${type}` as TranslationKey)).join(", "))
  if (benefit.days?.length) parts.push(benefit.days.map((day) => t(dayKeys[day - 1])).join(" "))
  if (benefit.hoursFrom != null && benefit.hoursTo != null) parts.push(t("benefit.hours", { from: String(benefit.hoursFrom).padStart(2, "0"), to: String(benefit.hoursTo).padStart(2, "0") }))
  return parts.join(" · ")
}

/** A company's staff groups, with "New group" and Edit for company admins of an active company. */
export function BenefitList({ companyId, benefits, canEdit, onSaved }: { companyId: string; benefits: CompanyBenefit[]; canEdit: boolean; onSaved: (message: string) => void }) {
  const t = useT()
  const [editing, setEditing] = useState<CompanyBenefit | "new">()
  return (
    <>
      {benefits.length ? (
        <ul className="divide-y text-sm">
          {benefits.map((benefit) => (
            <li key={benefit.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">
                  {benefit.name}
                  {!benefit.active && <span className="ml-2 rounded-full bg-secondary px-2 py-0.5 text-[11px] font-normal">{t("benefit.off")}</span>}
                </span>
                <span className="block text-xs text-muted-foreground">{describeBenefit(t, benefit)}</span>
              </span>
              {canEdit && (
                <Button size="sm" variant="outline" className="min-h-11" onClick={() => setEditing(benefit)} aria-label={t("benefit.editLabel", { name: benefit.name })}>
                  <Pencil className="size-4" /> {t("common.edit")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t("benefit.none")}</p>
      )}
      {canEdit && (
        <Button variant="outline" className="mt-3 min-h-11" onClick={() => setEditing("new")}>
          <Plus className="size-4" /> {t("benefit.new")}
        </Button>
      )}
      {editing && <BenefitDialog companyId={companyId} benefit={editing === "new" ? undefined : editing} onClose={() => setEditing(undefined)} onSaved={onSaved} />}
    </>
  )
}

function BenefitDialog({ companyId, benefit, onClose, onSaved }: { companyId: string; benefit?: CompanyBenefit; onClose: () => void; onSaved: (message: string) => void }) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [form, setForm] = useState({
    name: benefit?.name ?? "",
    kind: (benefit?.kind ?? "percent") as BenefitKind,
    value: benefit && benefit.kind !== "full" ? String(benefit.value) : "50",
    limitRwf: benefit?.monthlyLimitRwf ? String(benefit.monthlyLimitRwf) : "",
    limitTrips: benefit?.monthlyLimitTrips ? String(benefit.monthlyLimitTrips) : "",
    rideTypes: benefit?.rideTypes ?? [],
    hoursFrom: benefit?.hoursFrom != null ? String(benefit.hoursFrom) : "",
    hoursTo: benefit?.hoursTo != null ? String(benefit.hoursTo) : "",
    days: benefit?.days ?? [],
    active: benefit?.active ?? true,
  })
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((current) => ({ ...current, [key]: event.target.value }))
  const toggle = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((value) => value !== item) : [...list, item])
  const whole = (text: string) => (text.trim() === "" ? undefined : Number(text))

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError("")
    try {
      const saved = await api.saveBenefit({
        id: benefit?.id,
        companyId,
        name: form.name,
        kind: form.kind,
        value: form.kind === "full" ? 0 : Number(form.value),
        monthlyLimitRwf: whole(form.limitRwf),
        monthlyLimitTrips: whole(form.limitTrips),
        rideTypes: form.rideTypes,
        hoursFrom: whole(form.hoursFrom),
        hoursTo: whole(form.hoursTo),
        days: [...form.days].sort(),
        active: form.active,
      })
      onSaved(t("benefit.saved", { name: saved.name }))
      onClose()
    } catch (caught) {
      setError(errorText(caught, t("ops.actionFailed")))
      setBusy(false)
    }
  }

  return (
    <Dialog title={benefit ? t("benefit.editTitle", { name: benefit.name }) : t("benefit.new")} description={t("benefit.dialogDetail")} onClose={onClose} closeLabel={t("common.close")} wide>
      <form className="grid grid-cols-1 gap-3 sm:grid-cols-2" onSubmit={(event) => void submit(event)}>
        <Field id="benefit-name" label={t("benefit.name")} className="sm:col-span-2">
          <Input id="benefit-name" required maxLength={60} value={form.name} onChange={set("name")} placeholder={t("benefit.namePlaceholder")} />
        </Field>
        <Field id="benefit-kind" label={t("benefit.kind")}>
          <Select id="benefit-kind" value={form.kind} onChange={set("kind")}>
            <option value="full">{t("benefit.kind.full")}</option>
            <option value="percent">{t("benefit.kind.percent")}</option>
            <option value="amount">{t("benefit.kind.amount")}</option>
          </Select>
        </Field>
        {form.kind !== "full" && (
          <Field id="benefit-value" label={form.kind === "percent" ? t("benefit.valuePercent") : t("benefit.valueAmount")}>
            <Input id="benefit-value" type="number" inputMode="numeric" min={1} max={form.kind === "percent" ? 100 : undefined} required value={form.value} onChange={set("value")} />
          </Field>
        )}
        <Field id="benefit-limit-rwf" label={t("benefit.limitRwfLabel")} hint={t("benefit.emptyNoLimit")}>
          <Input id="benefit-limit-rwf" type="number" inputMode="numeric" min={1} value={form.limitRwf} onChange={set("limitRwf")} />
        </Field>
        <Field id="benefit-limit-trips" label={t("benefit.limitTripsLabel")} hint={t("benefit.emptyNoLimit")}>
          <Input id="benefit-limit-trips" type="number" inputMode="numeric" min={1} value={form.limitTrips} onChange={set("limitTrips")} />
        </Field>
        <fieldset className="sm:col-span-2">
          <legend className="text-sm font-medium">{t("benefit.rideTypes")}</legend>
          <p className="text-xs text-muted-foreground">{t("benefit.rideTypesHint")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {rideTypes.map((type) => (
              <label key={type} className="flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm">
                <input type="checkbox" checked={form.rideTypes.includes(type)} onChange={() => setForm((current) => ({ ...current, rideTypes: toggle(current.rideTypes, type) }))} />
                {t(`tripType.${type}` as TranslationKey)}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="sm:col-span-2">
          <legend className="text-sm font-medium">{t("benefit.days")}</legend>
          <p className="text-xs text-muted-foreground">{t("benefit.daysHint")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {dayKeys.map((key, i) => (
              <label key={key} className="flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm">
                <input type="checkbox" checked={form.days.includes(i + 1)} onChange={() => setForm((current) => ({ ...current, days: toggle(current.days, i + 1) }))} />
                {t(key)}
              </label>
            ))}
          </div>
        </fieldset>
        <Field id="benefit-from" label={t("benefit.hoursFrom")} hint={t("benefit.hoursHint")}>
          <Input id="benefit-from" type="number" inputMode="numeric" min={0} max={23} value={form.hoursFrom} onChange={set("hoursFrom")} />
        </Field>
        <Field id="benefit-to" label={t("benefit.hoursTo")}>
          <Input id="benefit-to" type="number" inputMode="numeric" min={1} max={24} value={form.hoursTo} onChange={set("hoursTo")} />
        </Field>
        {benefit && (
          <label className="flex min-h-11 items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={form.active} onChange={(event) => setForm((current) => ({ ...current, active: event.target.checked }))} />
            {t("benefit.active")}
          </label>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive sm:col-span-2">
            {error}
          </p>
        )}
        <div className="mt-2 flex justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t("ops.form.cancel")}
          </Button>
          <Button type="submit" className="min-h-11" disabled={busy}>
            {busy ? t("common.saving") : t("common.save")}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

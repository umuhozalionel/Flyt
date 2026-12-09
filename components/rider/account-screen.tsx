"use client"

import { ArrowRight, BadgeCheck, FileCheck2, Gift, Globe2, Headphones, LogOut, MapPin, Phone, ShieldCheck, WalletCards } from "lucide-react"
import { useState } from "react"
import { ThemeToggle } from "@/components/shared/theme"
import * as api from "@/lib/api"
import { SUPPORT_EMAIL } from "@/lib/config"
import { useLive } from "@/lib/use-live"
import { PhoneChangeCard } from "@/components/shared/phone-change"
import { formatPhone, initials } from "@/lib/format"
import { languages, useT } from "@/lib/i18n"
import type { Company, Language, Rider } from "@/lib/types"
import { describeBenefit } from "@/components/company/benefits"
import { benefitFor } from "@/lib/benefits"
import { CompanyInvites } from "./company-invites"

export function AccountScreen(props: {
  rider: Rider
  company?: Company
  /** Change the name on the account. */
  onSaveName: (name: string) => Promise<unknown> | void
  onPlaces: () => void
  onContacts: () => void
  onLanguage: (language: Language) => void
  onSignOut: () => void
  toast: (message: string) => void
}) {
  const t = useT()
  const { rider, company, toast } = props
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(rider.name)
  const points = useLive(() => api.getRewardPoints(rider.id), ["trips", "extras"], [rider.id])
  const settings = useLive(() => api.getSettings(), ["extras"])
  const benefits = useLive(() => api.getBenefits(), ["companies", "riders"])
  const myBenefit = company ? benefitFor(rider, benefits.data ?? []) : undefined
  const [leaving, setLeaving] = useState(false)
  const rows = [
    { icon: MapPin, label: t("rider.account.places"), detail: t("rider.account.placesCount", { count: rider.savedPlaces.length }), action: props.onPlaces },
    { icon: WalletCards, label: t("rider.account.payment"), detail: t("rider.account.paymentDetail"), action: () => toast(t("rider.account.paymentNote")) },
    { icon: Phone, label: t("rider.account.emergency"), detail: t("rider.account.contactsCount", { count: rider.emergencyContacts.length }), action: props.onContacts },
    { icon: Headphones, label: t("rider.account.help"), action: () => toast(t("rider.account.helpNote", { email: SUPPORT_EMAIL })) },
    { icon: FileCheck2, label: t("rider.account.terms"), action: () => toast(t("rider.account.terms")) },
    { icon: LogOut, label: t("rider.account.signOut"), action: props.onSignOut },
  ]
  return (
    <div className="px-5 pb-8 pt-6">
      <h1 className="text-2xl font-semibold">{t("rider.account.title")}</h1>
      <div className="mt-5 flex items-center gap-4 rounded-2xl border bg-card p-4">
        <span className="grid size-14 shrink-0 place-items-center rounded-full bg-primary-soft text-lg font-bold text-foreground">{initials(rider.name)}</span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 font-semibold">
            {rider.name}
            {company?.status === "active" && (
              <span className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-semibold text-foreground">
                <BadgeCheck className="size-3.5" /> {t("verified.badge")}
              </span>
            )}
          </span>
          <span className="block text-sm text-muted-foreground">{formatPhone(rider.phone)}</span>
          {rider.email && <span className="block truncate text-sm text-muted-foreground">{rider.email}</span>}
        </span>
        <button
          onClick={() => {
            setName(rider.name)
            setEditing((value) => !value)
          }}
          className="min-h-11 shrink-0 rounded-lg px-3 py-2 text-sm font-medium text-foreground"
        >
          {t("common.edit")}
        </button>
      </div>
      {editing && (
        <form
          className="mt-3 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (!name.trim()) return
            void Promise.resolve(props.onSaveName(name.trim())).then(() => setEditing(false))
          }}
        >
          <label htmlFor="account-name" className="sr-only">
            {t("auth.name")}
          </label>
          <input id="account-name" autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} className="min-h-11 flex-1 rounded-xl border bg-card px-3 text-sm outline-none" />
          <button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">
            {t("common.save")}
          </button>
        </form>
      )}
      <PhoneChangeCard app="customer" id={rider.id} phone={rider.phone} toast={toast} />
      <div className="mt-4">
        <CompanyInvites rider={rider} toast={toast} />
      </div>
      {company && (
        <div className="mt-4 rounded-2xl border bg-card p-4">
          <p className="text-xs uppercase text-muted-foreground">{t("rider.account.companyAccount")}</p>
          <p className="mt-1 font-semibold">{company.name}</p>
          <p className="mt-1 text-sm text-muted-foreground">{myBenefit ? `${myBenefit.name}: ${describeBenefit(t, myBenefit)}` : t("rider.account.companyNote")}</p>
          {company.status !== "active" && <p className="mt-1 text-sm text-muted-foreground">{t("company.notActiveCustomer")}</p>}
          {leaving ? (
            <div className="mt-3 rounded-xl bg-secondary p-3 text-sm">
              <p>{t("company.leaveDetail", { company: company.name })}</p>
              <div className="mt-2 flex gap-2">
                <button className="min-h-11 flex-1 rounded-xl border bg-card px-3 font-semibold" onClick={() => setLeaving(false)}>
                  {t("ops.form.cancel")}
                </button>
                <button
                  className="min-h-11 flex-1 rounded-xl bg-destructive px-3 font-semibold text-white"
                  onClick={() =>
                    void api
                      .leaveCompany()
                      .then(() => toast(t("company.left", { company: company.name })))
                      .catch((caught: unknown) => toast(caught instanceof Error ? caught.message : t("ops.actionFailed")))
                      .finally(() => setLeaving(false))
                  }
                >
                  {t("company.leave")}
                </button>
              </div>
            </div>
          ) : (
            <button className="mt-3 min-h-11 text-sm font-semibold underline underline-offset-4" onClick={() => setLeaving(true)}>
              {t("company.leave")}
            </button>
          )}
        </div>
      )}
      <div className="mt-4 rounded-2xl border bg-card p-4">
        <p className="flex items-center gap-2 text-xs uppercase text-muted-foreground">
          <Gift className="size-4 text-foreground" /> {t("points.title")}
        </p>
        <p className="mt-1 text-2xl font-semibold tabular-nums">{points.data ? t("points.total", { points: points.data.total }) : "…"}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t("points.note", { rate: settings.data?.pointsPer1000Rwf ?? 1 })}</p>
      </div>
      <div className="mt-5 flex flex-col divide-y rounded-2xl border bg-card">
        {rows.map(({ icon: Icon, label, detail, action }) => (
          <button key={label} onClick={action} className="flex min-h-14 items-center gap-3 px-4 text-left">
            <Icon className="size-4 text-muted-foreground" />
            <span className="flex-1 text-sm font-medium">
              {label}
              {detail && <span className="block text-xs font-normal text-muted-foreground">{detail}</span>}
            </span>
            <ArrowRight className="size-4 text-muted-foreground" />
          </button>
        ))}
        <label className="flex min-h-14 items-center gap-3 px-4">
          <Globe2 className="size-4 text-muted-foreground" />
          <span className="flex-1 text-sm font-medium">{t("rider.account.languageLabel")}</span>
          <select aria-label={t("rider.account.languageLabel")} value={rider.language} onChange={(event) => props.onLanguage(event.target.value as Language)} className="min-h-11 rounded-lg border bg-background px-2 text-sm">
            {languages.map((language) => (
              <option key={language.id} value={language.id}>
                {language.label}
              </option>
            ))}
          </select>
        </label>
        <div className="flex min-h-14 items-center gap-3 px-4">
          <span className="flex-1 text-sm font-medium">{t("theme.appearance")}</span>
          <ThemeToggle />
        </div>
      </div>
      {rider.language !== "en" && <p className="mt-2 text-xs text-muted-foreground">{t("rider.account.languageNote")}</p>}
      <div className="mt-5 rounded-2xl border border-dashed p-4 text-xs leading-5 text-muted-foreground">
        <ShieldCheck className="mb-2 size-5 text-foreground" />
        {t("rider.account.trustNote")}
      </div>
    </div>
  )
}

"use client"

import { DayInput } from "@/components/ui/day-input"
import { PhoneVerifiedBadge } from "@/components/shared/phone-change"
import { BellRing, Download, Flag, Pencil, Plus, Power, RotateCcw } from "lucide-react"
import { useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Field, Input, Select } from "@/components/ui/input"
import { Table, TBody, Td, Th, THead, Tr } from "@/components/ui/table"
import * as api from "@/lib/api"
import { featureFlags } from "@/lib/config"
import { downloadCsv } from "@/lib/csv"
import { eventsCsv } from "@/lib/exports"
import { formatPhone } from "@/lib/format"
import { useT, type TranslationKey } from "@/lib/i18n"
import type { AdminRole, AdminUser, Firm } from "@/lib/types"
import { kigaliDay } from "@/lib/time"
import { useLive } from "@/lib/use-live"
import { errorText, useOps } from "./ops-context"
import { AdditionsSettings } from "./additions-settings"
import { ComplianceCard } from "./compliance-screen"
import { useOpsData } from "./ops-data"
import { Card, LoadError, Loading, PageHeader, PlatformOnly } from "./ops-ui"
import { ArchiveAction, ArchivedBadge, useShowArchived } from "./record-actions"

const roles: AdminRole[] = ["platform_admin", "firm_admin", "company_admin"]

/** Team members and roles, notification settings and feature flags. Platform admins only. */
export function SettingsScreen() {
  const t = useT()
  const { isPlatform, admin: me, toast } = useOps()
  const { data, error } = useOpsData()
  const team = useLive(api.getAdmins, ["admins"])
  const [editing, setEditing] = useState<AdminUser | "new">()
  const archived = useShowArchived("team")
  const [switching, setSwitching] = useState<AdminUser>()
  const [busy, setBusy] = useState(false)
  if (!isPlatform) return <PlatformOnly />
  if ((error && !data) || team.error) return <LoadError error={error ?? team.error} />
  if (!data || !team.data) return <Loading />
  const where = (row: AdminUser) => (row.firmId ? data.allFirms.find((firm) => firm.id === row.firmId)?.name : row.companyId ? data.companies.find((company) => company.id === row.companyId)?.name : t("ops.settings.allOfFlyt"))
  const sorted = team.data.filter(archived.visible).sort((a, b) => Number(b.active !== false) - Number(a.active !== false) || a.name.localeCompare(b.name))

  async function act(action: () => Promise<unknown>, done: string, close: () => void) {
    setBusy(true)
    try {
      await action()
      toast(done)
      close()
    } catch (caught) {
      toast(errorText(caught, t("ops.actionFailed")))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader
        title={t("ops.settings.title")}
        detail={t("ops.settings.detail")}
        action={
          <Button className="min-h-11" onClick={() => setEditing("new")}>
            <Plus className="size-4" /> {t("team.invite")}
          </Button>
        }
      />
      <Card title={t("ops.settings.team", { count: team.data.filter((row) => row.active !== false).length })} action={archived.toggle}>
        <Table className="min-w-[640px]">
          <THead>
            <tr>
              <Th>{t("ops.settings.name")}</Th>
              <Th>{t("ops.settings.role")}</Th>
              <Th>{t("ops.settings.scope")}</Th>
              <Th>{t("team.status")}</Th>
              <Th className="text-right">{t("ops.settings.action")}</Th>
            </tr>
          </THead>
          <TBody>
            {sorted.map((row) => {
              const off = row.active === false
              return (
                <Tr key={row.id} className={off ? "opacity-70" : ""}>
                  <Td>
                    <span className="font-semibold">{row.name}</span> <ArchivedBadge at={row.archivedAt} />
                    {row.id === me?.id && <span className="ml-2 text-xs text-muted-foreground">{t("ops.settings.you")}</span>}
                    <span className="block text-xs text-muted-foreground">{[row.email, row.phone ? formatPhone(row.phone) : ""].filter(Boolean).join(" · ")}</span>
                    {row.phone && !row.phoneVerified && <PhoneVerifiedBadge />}
                  </Td>
                  <Td>
                    <Badge variant={row.role === "platform_admin" ? "default" : "outline"}>{t(`ops.settings.roles.${row.role}` as TranslationKey)}</Badge>
                  </Td>
                  <Td>{where(row)}</Td>
                  <Td>{off ? <Badge variant="destructive">{t("team.off")}</Badge> : <Badge variant="secondary">{t("team.active")}</Badge>}</Td>
                  <Td className="text-right">
                    {row.id !== me?.id && (
                      <span className="inline-flex flex-wrap justify-end gap-2">
                        <Button size="sm" variant="outline" className="min-h-11" onClick={() => setEditing(row)} aria-label={t("team.editLabel", { name: row.name })}>
                          <Pencil className="size-4" /> {t("common.edit")}
                        </Button>
                        <Button size="sm" variant="outline" className="min-h-11" onClick={() => setSwitching(row)} aria-label={t(off ? "team.turnOnLabel" : "team.turnOffLabel", { name: row.name })}>
                          <Power className="size-4" /> {t(off ? "team.turnOn" : "team.turnOff")}
                        </Button>
                        <ArchiveAction kind="admin" id={row.id} name={row.name} archivedAt={row.archivedAt} />
                      </span>
                    )}
                  </Td>
                </Tr>
              )
            })}
          </TBody>
        </Table>
        <p className="mt-3 text-xs text-muted-foreground">{t("ops.settings.rolesNote")}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t("team.signInNote")}</p>
      </Card>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <ComplianceCard />
        <PushSettingsCard />
        <OfferTimingCard />
        <RoadFactorCard />
        <TaxCard />
        <EventsCard />
        {api.isLocalData && <SystemCard />}
        <FeatureFlagsCard />
      </div>
      <AdditionsSettings firms={data.allFirms} />
      {editing && <MemberDialog member={editing === "new" ? undefined : editing} firms={data.allFirms} companies={data.companies} byAdminId={me?.id} onClose={() => setEditing(undefined)} />}
      {switching && (
        <Dialog
          title={t(switching.active === false ? "team.turnOnTitle" : "team.turnOffTitle", { name: switching.name })}
          description={t(switching.active === false ? "team.turnOnDetail" : "team.turnOffDetail")}
          onClose={() => setSwitching(undefined)}
          closeLabel={t("common.close")}
        >
          <div className="flex justify-end gap-2">
            <Button variant="outline" className="min-h-11" onClick={() => setSwitching(undefined)}>
              {t("ops.form.cancel")}
            </Button>
            <Button
              variant={switching.active === false ? "default" : "destructive"}
              className="min-h-11"
              disabled={busy}
              onClick={() => void act(() => api.setAdminActive(switching.id, switching.active === false, me?.id), t(switching.active === false ? "team.turnedOn" : "team.turnedOff", { name: switching.name }), () => setSwitching(undefined))}
            >
              {t(switching.active === false ? "team.turnOn" : "team.turnOff")}
            </Button>
          </div>
        </Dialog>
      )}
    </>
  )
}

/** Invite a team member by email, or change their name, role, firm or company. */
function MemberDialog({ member, firms, companies, byAdminId, onClose }: { member?: AdminUser; firms: { id: string; name: string }[]; companies: { id: string; name: string }[]; byAdminId?: string; onClose: () => void }) {
  const t = useT()
  const { toast } = useOps()
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ name: member?.name ?? "", email: member?.email ?? "", phone: member?.phone ? formatPhone(member.phone) : "", role: member?.role ?? ("firm_admin" as AdminRole), firmId: member?.firmId ?? firms[0]?.id ?? "", companyId: member?.companyId ?? companies[0]?.id ?? "" })
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value }))

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      const scope = { role: form.role, firmId: form.role === "firm_admin" ? form.firmId : undefined, companyId: form.role === "company_admin" ? form.companyId : undefined }
      if (member) {
        await api.updateAdmin(member.id, { name: form.name, phone: form.phone, ...scope }, byAdminId)
        toast(t("team.saved", { name: form.name.trim() }))
      } else {
        const added = await api.inviteAdmin({ name: form.name, email: form.email, phone: form.phone, ...scope }, byAdminId)
        toast(t("team.invited", { name: added.name, email: added.email ?? "" }))
      }
      onClose()
    } catch (caught) {
      toast(errorText(caught, t("ops.actionFailed")))
      setBusy(false)
    }
  }

  return (
    <Dialog title={member ? t("team.editTitle", { name: member.name }) : t("team.invite")} description={member ? undefined : t("team.inviteDetail")} onClose={onClose} closeLabel={t("common.close")}>
      <form className="flex flex-col gap-3" onSubmit={(event) => void submit(event)}>
        <Field id="member-name" label={t("ops.settings.name")}>
          <Input id="member-name" required value={form.name} onChange={set("name")} />
        </Field>
        {!member && (
          <Field id="member-email" label={t("admin.signin.email")}>
            <Input id="member-email" type="email" inputMode="email" required placeholder="name@company.rw" value={form.email} onChange={set("email")} />
          </Field>
        )}
        <Field id="member-phone" label={t("phone.title")} hint={t("team.phoneHint")}>
          <Input id="member-phone" type="tel" inputMode="tel" placeholder="0788 123 456" value={form.phone} onChange={set("phone")} />
        </Field>
        <Field id="member-role" label={t("ops.settings.role")}>
          <Select id="member-role" value={form.role} onChange={set("role")}>
            {roles.map((role) => (
              <option key={role} value={role}>
                {t(`ops.settings.roles.${role}` as TranslationKey)}
              </option>
            ))}
          </Select>
        </Field>
        {form.role === "firm_admin" && (
          <Field id="member-firm" label={t("ops.settings.firm")}>
            <Select id="member-firm" value={form.firmId} onChange={set("firmId")}>
              {firms.map((firm) => (
                <option key={firm.id} value={firm.id}>
                  {firm.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {form.role === "company_admin" && (
          <Field id="member-company" label={t("ops.settings.company")}>
            <Select id="member-company" value={form.companyId} onChange={set("companyId")}>
              {companies.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {form.role === "platform_admin" && <p className="rounded-xl bg-secondary p-3 text-xs text-muted-foreground">{t("team.platformNote")}</p>}
        <div className="mt-2 flex justify-end gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t("ops.form.cancel")}
          </Button>
          <Button type="submit" className="min-h-11" disabled={busy}>
            {busy ? t("common.saving") : member ? t("team.save") : t("team.sendInvite")}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** Browser notifications: where the push function is, and its shared secret (never shown again once saved). */
function PushSettingsCard() {
  const t = useT()
  const { toast } = useOps()
  const settings = useLive(api.getPushSettings, ["extras"])
  const [editing, setEditing] = useState(false)
  const [url, setUrl] = useState("")
  const [secret, setSecret] = useState("")
  const [busy, setBusy] = useState(false)
  const value = settings.data

  async function save(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      await api.setPushSettings(url, secret || undefined)
      toast(t("pushSettings.saved"))
      setEditing(false)
    } catch (caught) {
      toast(errorText(caught, t("ops.actionFailed")))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card
      title={t("pushSettings.title")}
      action={
        <Button
          size="sm"
          variant="outline"
          className="min-h-11"
          onClick={() => {
            setUrl(value?.functionUrl ?? "")
            setSecret("")
            setEditing(true)
          }}
        >
          <Pencil className="size-4" /> {t("common.edit")}
        </Button>
      }
    >
      <p className="flex items-center gap-2 text-sm">
        <BellRing className="size-4 text-foreground" aria-hidden />
        {value ? (value.functionUrl && value.secretSet ? t("pushSettings.on", { count: value.subscriptions }) : t("pushSettings.off")) : t("common.loading")}
      </p>
      {value?.functionUrl && <p className="mt-2 break-all text-xs text-muted-foreground">{value.functionUrl}</p>}
      <p className="mt-2 text-xs text-muted-foreground">{t("pushSettings.note")}</p>
      {editing && (
        <Dialog title={t("pushSettings.title")} description={t("pushSettings.editDetail")} onClose={() => setEditing(false)} closeLabel={t("common.close")}>
          <form className="flex flex-col gap-3" onSubmit={(event) => void save(event)}>
            <Field id="push-url" label={t("pushSettings.url")} hint={t("pushSettings.urlHint")}>
              <Input id="push-url" type="url" placeholder="https://abc.supabase.co/functions/v1/push" value={url} onChange={(event) => setUrl(event.target.value)} />
            </Field>
            <Field id="push-secret" label={t("pushSettings.secret")} hint={value?.secretSet ? t("pushSettings.secretKeep") : t("pushSettings.secretHint")}>
              <Input id="push-secret" type="password" autoComplete="off" value={secret} onChange={(event) => setSecret(event.target.value)} />
            </Field>
            <div className="mt-2 flex justify-end gap-2">
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setEditing(false)}>
                {t("ops.form.cancel")}
              </Button>
              <Button type="submit" className="min-h-11" disabled={busy}>
                {busy ? t("common.saving") : t("pushSettings.save")}
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </Card>
  )
}

/** Features not in version 1. Read-only here: turning one on is a decision for Flyt's owner and a code change. */
function FeatureFlagsCard() {
  const t = useT()
  return (
    <Card title={t("flags.title")}>
      <ul className="divide-y text-sm">
        {(Object.entries(featureFlags) as [keyof typeof featureFlags, boolean][]).map(([name, on]) => (
          <li key={name} className="flex items-center justify-between gap-3 py-2">
            <span className="flex items-center gap-2">
              <Flag className="size-4 text-muted-foreground" aria-hidden /> {t(`flags.${name}` as TranslationKey)}
            </span>
            <Badge variant={on ? "default" : "outline"}>{on ? t("flags.on") : t("flags.off")}</Badge>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">{t("flags.note")}</p>
    </Card>
  )
}

/**
 * Step 6: how long an offer lasts and how many drivers are tried, and the switch that sets unseen drivers offline.
 * Platform admins only (this page, and the database checks it). Every change is in the audit log.
 */
function OfferTimingCard() {
  const t = useT()
  const { toast } = useOps()
  const settings = useLive(() => api.getSettings(), ["extras"])
  const [seconds, setSeconds] = useState<string>()
  const [tries, setTries] = useState<string>()
  const [busy, setBusy] = useState(false)
  const current = settings.data
  const shownSeconds = seconds ?? (current ? String(current.offerSeconds) : "")
  const shownTries = tries ?? (current ? String(current.autoOfferMaxTries) : "")
  const s = Number(shownSeconds)
  const n = Number(shownTries)
  const secondsOk = /^\d+$/.test(shownSeconds) && s >= 20 && s <= 600
  const triesOk = /^\d+$/.test(shownTries) && n >= 1 && n <= 20
  const changed = !!current && (s !== current.offerSeconds || n !== current.autoOfferMaxTries)
  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true)
    try {
      await action()
      toast(done)
    } catch (caught) {
      toast(errorText(caught, t("ops.actionFailed")))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card title={t("ops.offerSettings.title")}>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (!secondsOk || !triesOk || !current) return
          void run(async () => {
            if (s !== current.offerSeconds) await api.setSetting("offerSeconds", s)
            if (n !== current.autoOfferMaxTries) await api.setSetting("autoOfferMaxTries", n)
            setSeconds(undefined)
            setTries(undefined)
          }, t("ops.offerSettings.saved"))
        }}
      >
        <Field id="offer-seconds" label={t("ops.offerSettings.seconds")} className="w-40">
          <Input id="offer-seconds" inputMode="numeric" value={shownSeconds} disabled={!current} onChange={(event) => setSeconds(event.target.value)} aria-invalid={!secondsOk} />
        </Field>
        <Field id="offer-tries" label={t("ops.offerSettings.tries")} className="w-28">
          <Input id="offer-tries" inputMode="numeric" value={shownTries} disabled={!current} onChange={(event) => setTries(event.target.value)} aria-invalid={!triesOk} />
        </Field>
        <Button type="submit" className="min-h-11" disabled={busy || !secondsOk || !triesOk || !changed}>
          {busy ? t("common.saving") : t("pushSettings.save")}
        </Button>
      </form>
      <p className="mt-2 text-xs text-muted-foreground">{t("ops.offerSettings.secondsHint")}</p>
      <p className="mt-1 text-xs text-muted-foreground">{t("ops.offerSettings.triesHint")}</p>
      <label className="mt-4 flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm">
        <input
          type="checkbox"
          role="switch"
          className="size-4 accent-[var(--primary)]"
          checked={!!current?.offlineWhenUnseen}
          disabled={busy || !current}
          onChange={(event) => void run(() => api.setSetting("offlineWhenUnseen", event.target.checked), t(event.target.checked ? "ops.offerSettings.offlineOn" : "ops.offerSettings.offlineOff"))}
        />
        <span className="font-medium">{t("ops.offerSettings.offline")}</span>
        <span className="ml-auto text-muted-foreground">{t(current?.offlineWhenUnseen ? "ops.bonus.on" : "ops.bonus.off")}</span>
      </label>
      <p className="mt-2 text-xs text-muted-foreground">{t("ops.offerSettings.offlineHint")}</p>
    </Card>
  )
}

/** Phase 10: straight-line GPS km x this factor = road km to a pickup. An Ops setting, tuned after the pilot. */
function RoadFactorCard() {
  const t = useT()
  const { toast } = useOps()
  const settings = useLive(() => api.getSettings(), ["extras"])
  const [value, setValue] = useState<string>()
  const [busy, setBusy] = useState(false)
  const current = settings.data?.gpsRoadFactor
  const shown = value ?? (current != null ? current.toFixed(2) : "")
  const parsed = Number(shown)
  const valid = shown !== "" && Number.isFinite(parsed) && parsed >= 1 && parsed <= 2
  return (
    <Card title={t("gps.roadFactor")}>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={async (event) => {
          event.preventDefault()
          if (!valid) return
          setBusy(true)
          try {
            await api.setSetting("gpsRoadFactor", Math.round(parsed * 100) / 100)
            setValue(undefined)
            toast(t("gps.roadFactorSaved"))
          } catch (caught) {
            toast(errorText(caught, t("ops.actionFailed")))
          } finally {
            setBusy(false)
          }
        }}
      >
        <Field id="road-factor" label={t("gps.roadFactor")} className="w-32">
          <Input id="road-factor" inputMode="decimal" value={shown} disabled={!settings.data} onChange={(event) => setValue(event.target.value)} aria-invalid={!valid} />
        </Field>
        <Button type="submit" className="min-h-11" disabled={busy || !valid || parsed === current}>
          {busy ? t("common.saving") : t("pushSettings.save")}
        </Button>
      </form>
      <p className="mt-2 text-xs text-muted-foreground">{t("gps.roadFactorHint")}</p>
    </Card>
  )
}

/**
 * Step 10: Ops > Settings > Tax. VAT rate, whether fares include VAT, and which firms are VAT registered
 * (Flyt Ltd's own firm too: it issues sole drivers' receipts). Receipts show "of which VAT" only for registered firms.
 */
function TaxCard() {
  const t = useT()
  const { toast } = useOps()
  const settings = useLive(() => api.getSettings(), ["extras"])
  const firmList = useLive(() => api.getTaxFirms(), ["firms"])
  const firms: Firm[] = firmList.data ?? []
  const [rate, setRate] = useState<string>()
  const [busy, setBusy] = useState(false)
  const current = settings.data?.vatRate
  const shown = rate ?? (current != null ? String(current) : "")
  const parsed = Number(shown)
  const valid = /^\d{1,2}$/.test(shown) && parsed >= 0 && parsed <= 50
  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true)
    try {
      await action()
      toast(done)
    } catch (caught) {
      toast(errorText(caught, t("ops.actionFailed")))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card title={t("tax.title")}>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (valid) void run(async () => { await api.setSetting("vatRate", parsed); setRate(undefined) }, t("tax.saved"))
        }}
      >
        <Field id="vat-rate" label={t("tax.rate")} className="w-32">
          <Input id="vat-rate" inputMode="numeric" value={shown} disabled={!settings.data} onChange={(event) => setRate(event.target.value)} aria-invalid={!valid} />
        </Field>
        <Button type="submit" className="min-h-11" disabled={busy || !valid || parsed === current}>
          {busy ? t("common.saving") : t("pushSettings.save")}
        </Button>
      </form>
      <label className="mt-3 flex min-h-11 items-center gap-3 text-sm">
        <input type="checkbox" checked={!!settings.data?.vatIncluded} disabled={busy || !settings.data} onChange={(event) => void run(() => api.setSetting("vatIncluded", event.target.checked), t("tax.saved"))} />
        {t("tax.included")}
      </label>
      <p className="text-xs text-muted-foreground">{t(settings.data?.vatIncluded === false ? "tax.excludedHint" : "tax.includedHint")}</p>
      <p className="mt-4 text-sm font-medium">{t("tax.registered")}</p>
      <ul className="mt-1 divide-y text-sm">
        {firms.filter((firm) => !firm.archivedAt).map((firm) => (
          <li key={firm.id}>
            <label className="flex min-h-11 items-center gap-3">
              <input type="checkbox" checked={!!firm.vatRegistered} disabled={busy} onChange={(event) => void run(() => api.setFirmVat(firm.id, event.target.checked), t("tax.firmSaved", { name: firm.name }))} />
              <span className="flex-1">{firm.type === "flyt_direct" ? t("tax.flytLtd", { name: firm.name }) : firm.name}</span>
            </label>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">{t("tax.registeredHint")}</p>
    </Card>
  )
}

/** Local data only (never with Supabase): put every record in this browser back to the start data. */
function SystemCard() {
  const t = useT()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  async function reset() {
    setBusy(true)
    try {
      await api.resetLocalData()
      window.location.reload()
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card title={t("settings.system")}>
      <p className="text-sm text-muted-foreground">{t("settings.system.detail")}</p>
      <Button variant="outline" className="mt-3 min-h-11" onClick={() => setAsking(true)}>
        <RotateCcw className="size-4" aria-hidden /> {t("settings.resetData")}
      </Button>
      {asking && (
        <Dialog title={t("settings.resetData")} description={t("settings.resetConfirm")} onClose={() => setAsking(false)} closeLabel={t("common.close")}>
          <Button variant="destructive" className="min-h-12 w-full" disabled={busy} onClick={() => void reset()}>
            <RotateCcw className="size-4" aria-hidden /> {busy ? t("settings.resetting") : t("settings.resetData")}
          </Button>
        </Dialog>
      )}
    </Card>
  )
}

/** Phase 13: how long the events log is kept, and its anonymised export. Platform admins only (this screen is). */
function EventsCard() {
  const t = useT()
  const { toast } = useOps()
  const settings = useLive(() => api.getSettings(), ["extras"])
  const events = useLive(() => api.getEvents(), ["events"])
  const [value, setValue] = useState<string>()
  const [busy, setBusy] = useState(false)
  const today = kigaliDay()
  const [from, setFrom] = useState(() => kigaliDay(new Date(Date.now() - 30 * 86_400_000)))
  const [to, setTo] = useState(today)
  const current = settings.data?.eventsKeepDays
  const shown = value ?? (current != null ? String(current) : "")
  const parsed = Number(shown)
  const valid = Number.isInteger(parsed) && parsed >= 30 && parsed <= 730
  return (
    <Card title={t("events.title")}>
      <p className="text-sm text-muted-foreground">{t("events.detail")}</p>
      {events.data && <p className="mt-1 text-sm">{t("events.count", { count: events.data.length >= 1000 ? "1,000+" : events.data.length })}</p>}
      <form
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={async (event) => {
          event.preventDefault()
          if (!valid) return
          setBusy(true)
          try {
            await api.setSetting("eventsKeepDays", parsed)
            setValue(undefined)
            toast(t("events.saved"))
          } catch (caught) {
            toast(errorText(caught, t("ops.actionFailed")))
          } finally {
            setBusy(false)
          }
        }}
      >
        <Field id="events-keep" label={t("events.keepDays")} className="w-40">
          <Input id="events-keep" inputMode="numeric" value={shown} disabled={!settings.data} onChange={(event) => setValue(event.target.value)} aria-invalid={!valid} />
        </Field>
        <Button type="submit" className="min-h-11" disabled={busy || !valid || parsed === current}>
          {busy ? t("common.saving") : t("pushSettings.save")}
        </Button>
      </form>
      <p className="mt-2 text-xs text-muted-foreground">{t("events.keepHint")}</p>
      <form
        className="mt-4 flex flex-wrap items-end gap-2"
        onSubmit={async (event) => {
          event.preventDefault()
          setBusy(true)
          try {
            const rows = await api.exportEvents(from, to)
            if (!rows.length) return toast(t("events.none"))
            const table = eventsCsv(rows)
            downloadCsv(`flyt-events-${from}-to-${to}.csv`, table.header, table.rows)
            toast(t("events.exported", { count: rows.length }))
          } catch (caught) {
            toast(errorText(caught, t("ops.actionFailed")))
          } finally {
            setBusy(false)
          }
        }}
      >
        <Field id="events-from" label={t("events.from")}>
          <DayInput id="events-from" max={to} value={from} onChange={(event) => setFrom(event.target.value)} />
        </Field>
        <Field id="events-to" label={t("events.to")}>
          <DayInput id="events-to" min={from} max={today} value={to} onChange={(event) => setTo(event.target.value)} />
        </Field>
        <Button type="submit" variant="outline" className="min-h-11" disabled={busy || !from || !to || to < from}>
          <Download className="size-4" aria-hidden /> {t("events.export")}
        </Button>
      </form>
      <p className="mt-2 text-xs text-muted-foreground">{t("events.exportHint")}</p>
    </Card>
  )
}

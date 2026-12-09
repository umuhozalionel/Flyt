"use client"

import { DayInput } from "@/components/ui/day-input"
import { ArrowLeft, FileText, Lock, Pencil, Upload } from "lucide-react"
import Link from "next/link"
import { useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Field, Input, Select, Textarea } from "@/components/ui/input"
import * as api from "@/lib/api"
import { COMPLIANCE_STATUSES, REGULATED_FEATURES, type Authority, type ComplianceItem, type ComplianceStatus, type FeatureSwitch, type RegulatedFeature } from "@/lib/compliance"
import { useT, type TranslationKey } from "@/lib/i18n"
import { useLive } from "@/lib/use-live"
import { errorText, useOps } from "./ops-context"
import { Card, LoadError, Loading, PageHeader, PlatformOnly } from "./ops-ui"

/** "1 Dec 2026" for a yyyy-mm-dd day. */
const askedText = (day: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(new Date(`${day}T12:00:00Z`))

const authorities: Authority[] = ["RURA", "RRA", "NCSA"]
const statusVariant: Record<ComplianceStatus, "default" | "secondary" | "destructive" | "outline"> = { not_asked: "outline", asked: "secondary", answer_received: "secondary", approved: "default", refused: "destructive" }

export function StatusBadge({ status }: { status: ComplianceStatus }) {
  const t = useT()
  return (
    <Badge variant={statusVariant[status]} data-testid="compliance-status" data-status={status}>
      {t(`compliance.status.${status}` as TranslationKey)}
    </Badge>
  )
}

const featureName = (t: ReturnType<typeof useT>, feature: RegulatedFeature) => t(`compliance.feature.${feature}` as TranslationKey)

/**
 * Step 20: Ops > Settings > Compliance (platform admins only; the database checks it too). One row per question to
 * RURA, RRA and NCSA, and the features locked until their question is Approved. Every change is in the audit log.
 */
export function ComplianceScreen() {
  const t = useT()
  const { isPlatform, toast } = useOps()
  const items = useLive(() => (isPlatform ? api.getComplianceItems() : Promise.resolve([])), ["compliance"], [isPlatform])
  const switches = useLive(() => (isPlatform ? api.getFeatureSwitchRows() : Promise.resolve([])), ["compliance"], [isPlatform])
  const [editing, setEditing] = useState<ComplianceItem>()
  const [switching, setSwitching] = useState<{ row: FeatureSwitch; on: boolean }>()
  const [busy, setBusy] = useState(false)
  if (!isPlatform) return <PlatformOnly />
  if (items.error || switches.error) return <LoadError error={items.error ?? switches.error} />
  if (!items.data || !switches.data) return <Loading />
  const list = items.data
  const unlocks = (itemId: string) => REGULATED_FEATURES.filter((row) => row.itemId === itemId).map((row) => featureName(t, row.feature))

  async function run(action: () => Promise<unknown>, done: string, close: () => void) {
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
      <Link href="/ops/settings" className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> {t("compliance.back")}
      </Link>
      <PageHeader title={t("compliance.title")} detail={t("compliance.detail")} />
      <Card title={t("compliance.features")}>
        <p className="mb-2 text-xs text-muted-foreground">{t("compliance.featuresDetail")}</p>
        <ul className="divide-y text-sm">
          {switches.data.map((row) => {
            const item = list.find((entry) => entry.id === row.itemId)
            const approved = item?.status === "approved"
            const on = row.enabled && approved
            return (
              <li key={row.feature} className="flex flex-wrap items-center justify-between gap-3 py-3" data-testid={`feature-${row.feature}`}>
                <span className="min-w-0 flex-1 basis-60">
                  <span className="flex items-center gap-2 font-medium">
                    {!approved && <Lock className="size-4 shrink-0 text-muted-foreground" aria-hidden />} {featureName(t, row.feature)}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {t("compliance.waitsFor", { question: `${item?.authority ?? ""}: ${item?.question ?? row.itemId}` })}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  {item && <StatusBadge status={item.status} />}
                  <Badge variant={on ? "default" : "outline"} data-testid="feature-state">{on ? t("compliance.on") : approved ? t("compliance.off") : t("compliance.locked")}</Badge>
                  <Button size="sm" variant="outline" className="min-h-11" disabled={!approved || busy} onClick={() => setSwitching({ row, on: !on })} data-testid="feature-toggle">
                    {on ? t("compliance.switchOff") : t("compliance.switchOn")}
                  </Button>
                </span>
              </li>
            )
          })}
        </ul>
      </Card>
      {authorities.map((authority) => (
        <Card key={authority} title={t(`compliance.authority.${authority}` as TranslationKey)} className="mt-4">
          <ul className="divide-y">
            {list.filter((item) => item.authority === authority).map((item) => (
              <li key={item.id} className="flex flex-col gap-2 py-3 text-sm sm:flex-row sm:items-start sm:justify-between" data-testid={`compliance-${item.id}`}>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{item.question}</p>
                  <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span>{t("compliance.askedOn")}: {item.askedOn ? askedText(item.askedOn) : "—"}</span>
                    <span>{t("compliance.reference")}: {item.reference ?? "—"}</span>
                    <span>
                      {t("compliance.letter")}: {item.letterName ? <LetterLink item={item} /> : t("compliance.noLetter")}
                    </span>
                  </p>
                  {item.note && <p className="mt-1 whitespace-pre-line text-xs">{item.note}</p>}
                  {unlocks(item.id).length > 0 && <p className="mt-1 text-xs text-muted-foreground">{t("compliance.unlocks", { features: unlocks(item.id).join(", ") })}</p>}
                </div>
                <span className="flex shrink-0 items-center gap-2">
                  <StatusBadge status={item.status} />
                  <Button size="sm" variant="outline" className="min-h-11" onClick={() => setEditing(item)} aria-label={`${t("compliance.edit")}: ${item.question}`}>
                    <Pencil className="size-4" /> {t("compliance.edit")}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ))}
      {editing && <ItemDialog item={editing} unlocks={unlocks(editing.id)} onClose={() => setEditing(undefined)} />}
      {switching && (() => {
        const item = list.find((entry) => entry.id === switching.row.itemId)
        const name = featureName(t, switching.row.feature)
        return (
          <Dialog
            title={t(switching.on ? "compliance.confirmOnTitle" : "compliance.confirmOffTitle", { feature: name })}
            description={switching.on ? t("compliance.confirmOnDetail", { authority: item?.authority ?? "", question: item?.question ?? "" }) : t("compliance.confirmOffDetail")}
            onClose={() => setSwitching(undefined)}
            closeLabel={t("common.close")}
          >
            <div className="flex justify-end gap-2">
              <Button variant="outline" className="min-h-11" onClick={() => setSwitching(undefined)}>
                {t("ops.form.cancel")}
              </Button>
              <Button
                className="min-h-11"
                variant={switching.on ? "default" : "destructive"}
                disabled={busy}
                data-testid="feature-confirm"
                onClick={() => void run(() => api.setFeatureSwitch(switching.row.feature, switching.on), t(switching.on ? "compliance.switchedOn" : "compliance.switchedOff", { feature: name }), () => setSwitching(undefined))}
              >
                {switching.on ? t("compliance.switchOn") : t("compliance.switchOff")}
              </Button>
            </div>
          </Dialog>
        )
      })()}
    </>
  )
}

function LetterLink({ item }: { item: ComplianceItem }) {
  const t = useT()
  const { toast } = useOps()
  if (api.isLocalData) return <span>{t("compliance.letterLocal", { name: item.letterName ?? "" })}</span>
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2"
      onClick={async () => {
        try {
          const url = await api.getComplianceLetterUrl(item.id)
          if (url) window.open(url, "_blank", "noopener")
        } catch (caught) {
          toast(errorText(caught, t("ops.actionFailed")))
        }
      }}
    >
      <FileText className="size-3.5" /> {item.letterName}
    </button>
  )
}

function ItemDialog({ item, unlocks, onClose }: { item: ComplianceItem; unlocks: string[]; onClose: () => void }) {
  const t = useT()
  const { toast } = useOps()
  const [status, setStatus] = useState<ComplianceStatus>(item.status)
  const [askedOn, setAskedOn] = useState(item.askedOn ?? "")
  const [reference, setReference] = useState(item.reference ?? "")
  const [note, setNote] = useState(item.note ?? "")
  const [file, setFile] = useState<File>()
  const [busy, setBusy] = useState(false)
  const needsDate = status !== "not_asked" && !askedOn

  async function save() {
    setBusy(true)
    try {
      await api.updateComplianceItem(item.id, { status, askedOn: askedOn || undefined, reference, note })
      if (file) await api.uploadComplianceLetter(item.id, file)
      toast(file ? t("compliance.uploaded") : t("compliance.saved"))
      onClose()
    } catch (caught) {
      toast(errorText(caught, t("ops.actionFailed")))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title={t("compliance.editTitle", { authority: item.authority, question: item.question })} onClose={onClose} closeLabel={t("common.close")} wide>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (!needsDate) void save()
        }}
      >
        <Field id="compliance-status" label={t("compliance.status")}>
          <Select id="compliance-status" value={status} onChange={(event) => setStatus(event.target.value as ComplianceStatus)}>
            {COMPLIANCE_STATUSES.map((value) => (
              <option key={value} value={value}>
                {t(`compliance.status.${value}` as TranslationKey)}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="compliance-asked" label={t("compliance.askedOn")} hint={t("compliance.askedHint")}>
          <DayInput id="compliance-asked" value={askedOn} onChange={(event) => setAskedOn(event.target.value)} aria-invalid={needsDate} />
        </Field>
        <Field id="compliance-reference" label={t("compliance.reference")} className="sm:col-span-2">
          <Input id="compliance-reference" maxLength={120} value={reference} onChange={(event) => setReference(event.target.value)} />
        </Field>
        <Field id="compliance-note" label={t("compliance.note")} className="sm:col-span-2">
          <Textarea id="compliance-note" maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
        <Field id="compliance-letter" label={t("compliance.uploadLetter")} hint={t("compliance.uploadHint")} className="sm:col-span-2">
          <Input id="compliance-letter" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="py-2" onChange={(event) => setFile(event.target.files?.[0])} />
        </Field>
        {item.status === "approved" && status !== "approved" && unlocks.length > 0 && (
          <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning-foreground sm:col-span-2" data-testid="leaving-approved">
            {t("compliance.leavingApproved", { features: unlocks.join(", ") })}
          </p>
        )}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t("ops.form.cancel")}
          </Button>
          <Button type="submit" className="min-h-11" disabled={busy || needsDate}>
            {file && <Upload className="size-4" />} {busy ? t("common.saving") : t("pushSettings.save")}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** Step 20: the Compliance summary on the Settings page, with a link to the full page. */
export function ComplianceCard() {
  const t = useT()
  const items = useLive(api.getComplianceItems, ["compliance"])
  const list = items.data ?? []
  return (
    <Card title={t("compliance.title")}>
      <p className="text-sm text-muted-foreground" data-testid="compliance-summary">
        {t("compliance.cardDetail", { approved: list.filter((item) => item.status === "approved").length, total: list.length, asked: list.filter((item) => item.status === "asked" || item.status === "answer_received").length })}
      </p>
      <Link href="/ops/settings/compliance" className="mt-3 inline-flex min-h-11 items-center rounded-lg border px-4 text-sm font-semibold hover:bg-secondary">
        {t("compliance.open")}
      </Link>
    </Card>
  )
}

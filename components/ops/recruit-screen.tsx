"use client"

import { DayInput } from "@/components/ui/day-input"
import { Lock } from "lucide-react"
import { useState } from "react"
import { bandTone } from "@/components/driver/record-screen"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Field, Input, Select, Textarea } from "@/components/ui/input"
import { Table, TBody, Td, Th, THead, Tr } from "@/components/ui/table"
import * as api from "@/lib/api"
import { formatDay, formatMoney, formatPhone } from "@/lib/format"
import { useT, type TranslationKey } from "@/lib/i18n"
import { placeName } from "@/lib/places"
import { checkRecruitSettings, type DriverMoveRow, type RecruitActivity, type RecruitOfferKind, type RecruitRow, type RecruitSettings } from "@/lib/recruiting"
import { kigaliDay } from "@/lib/time"
import { useFeatures } from "@/lib/use-features"
import { useLive } from "@/lib/use-live"
import { useOps } from "./ops-context"
import { Card, LoadError, Loading, PageHeader } from "./ops-ui"
import { ReasonDialog } from "./record-actions"

/**
 * Step 21: Ops > Recruit. Firm admins see drivers who chose "Open to offers", best first, with their band and record
 * but no phone, email or current firm, and send offers to join or rent. Platform admins see everyone, read only, and
 * set the score weights and limits.
 */
export function RecruitScreen() {
  const t = useT()
  const { isPlatform } = useOps()
  const features = useFeatures()
  return (
    <>
      <PageHeader title={t("recruit.title")} detail={isPlatform ? t("recruit.platformDetail") : t("recruit.detail")} />
      {!features.driverRecruiting ? (
        <Card>
          <p className="flex items-start gap-2 text-sm">
            <Lock className="mt-0.5 size-4 shrink-0" aria-hidden /> {t("recruit.locked")}
          </p>
        </Card>
      ) : (
        <RecruitBody />
      )}
      {isPlatform && <SettingsCard />}
    </>
  )
}

function RecruitBody() {
  const t = useT()
  const { isPlatform } = useOps()
  const list = useLive(api.getRecruitList, ["drivers", "trips", "incidents", "compliance"])
  const activity = useLive(api.getRecruitActivity, ["drivers"])
  const [offerTo, setOfferTo] = useState<RecruitRow>()
  if ((list.error && !list.data) || (activity.error && !activity.data)) return <LoadError error={list.error ?? activity.error} />
  if (!list.data || !activity.data) return <Loading />
  const blockedUntil = activity.data.blockedUntil
  return (
    <div className="flex flex-col gap-4">
      {blockedUntil && (
        <p role="status" className="rounded-2xl bg-warning-soft p-4 text-sm text-warning-foreground">
          {t("recruit.blocked", { date: formatDay(blockedUntil) })}
        </p>
      )}
      <Card>
        {!list.data.length ? (
          <p className="text-sm text-muted-foreground">{t("recruit.none")}</p>
        ) : (
          <Table className="min-w-[860px]">
            <THead>
              <tr>
                <Th>{t("recruit.driver")}</Th>
                <Th>{t("recruit.band")}</Th>
                <Th>{t("recruit.record")}</Th>
                <Th>{t("recruit.wants")}</Th>
                {!isPlatform && <Th />}
              </tr>
            </THead>
            <TBody>
              {list.data.map((row) => (
                <Tr key={row.driverId}>
                  <Td>
                    <span className="font-semibold">{row.name}</span>
                    {row.firmName && <span className="block text-xs text-muted-foreground">{row.firmName}</span>}
                  </Td>
                  <Td>
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${bandTone(row.band)}`}>{t(`record.band.${row.band}`)}</span>
                    {row.score !== undefined && <span className="ml-2 tabular-nums">{row.score.toFixed(1)}</span>}
                  </Td>
                  <Td className="text-sm">
                    {row.rating !== undefined ? t("record.ratingCount", { rating: row.rating.toFixed(1), count: row.ratedTrips }) : t("record.noRating")}
                    <span className="block text-xs text-muted-foreground">
                      {t("recruit.recordLine", { trips: row.trips, months: row.months, completion: Math.round(row.completion * 100), cancels: row.cancelsPer100 })}
                    </span>
                  </Td>
                  <Td className="text-sm">
                    {row.wants.map((want) => t(`record.open.${want}`)).join(" · ")}
                    {!!row.zones.length && <span className="block text-xs text-muted-foreground">{row.zones.map((zone) => placeName(zone)).join(", ")}</span>}
                  </Td>
                  {!isPlatform && (
                    <Td className="text-right">
                      {row.canOffer && !blockedUntil ? (
                        <Button size="sm" className="min-h-10" onClick={() => setOfferTo(row)}>
                          {t("recruit.offer")}
                        </Button>
                      ) : row.myOffer ? (
                        <Badge variant="secondary">{t("recruit.offered", { status: t(`record.offer.status.${row.myOffer}` as TranslationKey).toLowerCase() })}</Badge>
                      ) : null}
                    </Td>
                  )}
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
      <ActivityCards activity={activity.data} />
      {offerTo && <OfferDialog row={offerTo} settings={activity.data.settings} onClose={() => setOfferTo(undefined)} />}
    </div>
  )
}

function OfferDialog({ row, settings, onClose }: { row: RecruitRow; settings: RecruitSettings; onClose: () => void }) {
  const t = useT()
  const { toast, admin } = useOps()
  const firms = useLive(api.getFirms, ["firms"])
  const cars = useLive(api.getCars, ["cars"])
  const firm = firms.data?.find((item) => item.id === admin?.firmId)
  const rental = firm?.type === "rental"
  const kinds = row.wants.filter((want) => want === "join" || rental)
  const [kind, setKind] = useState<RecruitOfferKind>(kinds[0] ?? "join")
  const myCars = (cars.data ?? []).filter((car) => car.firmId === admin?.firmId && !car.archivedAt)
  const [carId, setCarId] = useState("")
  const [weekly, setWeekly] = useState("")
  const [deposit, setDeposit] = useState("")
  const [start, setStart] = useState(kigaliDay(new Date().toISOString()))
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const rent = kind === "rent"
  const ready = !!kinds.length && (!rent || (!!carId && Number(weekly) > 0 && !!start))

  async function send() {
    setBusy(true)
    try {
      await api.makeRecruitOffer({
        driverId: row.driverId,
        kind,
        carId: rent ? carId : undefined,
        weeklyRwf: rent ? Math.round(Number(weekly)) : undefined,
        depositRwf: rent && deposit ? Math.round(Number(deposit)) : undefined,
        startOn: rent ? start : undefined,
        note: note.trim() || undefined,
      })
      toast(t("recruit.offerSent"))
      onClose()
    } catch (error) {
      toast(error instanceof Error ? error.message : t("ops.actionFailed"))
      setBusy(false)
    }
  }

  return (
    <Dialog title={t("recruit.offer.title", { name: row.name })} description={t("recruit.offer.rules", { max: settings.maxOpenOffers, days: settings.offerDays })} onClose={onClose} closeLabel={t("common.close")}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (ready && !busy) void send()
        }}
      >
        <Field id="offer-kind" label={t("recruit.offer.kind")}>
          <Select id="offer-kind" value={kind} onChange={(event) => setKind(event.target.value as RecruitOfferKind)}>
            {kinds.map((item) => (
              <option key={item} value={item}>
                {t(`recruit.offer.${item}`)}
              </option>
            ))}
          </Select>
        </Field>
        {rent && (
          <>
            <Field id="offer-car" label={t("recruit.offer.car")}>
              <Select id="offer-car" value={carId} required onChange={(event) => setCarId(event.target.value)}>
                <option value="" />
                {myCars.map((car) => (
                  <option key={car.id} value={car.id}>
                    {car.plate} · {car.make} {car.model}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field id="offer-weekly" label={t("recruit.offer.weekly")}>
                <Input id="offer-weekly" type="number" inputMode="numeric" min={1} step={1} required value={weekly} onChange={(event) => setWeekly(event.target.value)} />
              </Field>
              <Field id="offer-deposit" label={t("recruit.offer.deposit")}>
                <Input id="offer-deposit" type="number" inputMode="numeric" min={0} step={1} value={deposit} onChange={(event) => setDeposit(event.target.value)} />
              </Field>
            </div>
            <Field id="offer-start" label={t("recruit.offer.start")}>
              <DayInput id="offer-start" required value={start} onChange={(event) => setStart(event.target.value)} />
            </Field>
            <p className="text-xs text-muted-foreground">{t("recruit.offer.rentNote")}</p>
          </>
        )}
        <Field id="offer-note" label={t("recruit.offer.note")}>
          <Textarea id="offer-note" maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
        <div className="mt-2 flex justify-end gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t("ops.form.cancel")}
          </Button>
          <Button type="submit" className="min-h-11" disabled={busy || !ready}>
            {busy ? t("common.saving") : t("recruit.offer")}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function moveText(t: ReturnType<typeof useT>, move: DriverMoveRow) {
  if (move.status === "pending") return t("recruit.move.pending")
  if (move.status === "approved") return t("recruit.move.approved", { date: formatDay(move.noticeUntil) })
  if (move.status === "done") return t("recruit.move.done", { date: formatDay(move.doneAt ?? move.noticeUntil) })
  return t("recruit.move.refused")
}

function ActivityCards({ activity }: { activity: RecruitActivity }) {
  const t = useT()
  const { toast, isPlatform, admin } = useOps()
  const [withdraw, setWithdraw] = useState<string>()
  const [decide, setDecide] = useState<{ move: DriverMoveRow; approve: boolean }>()
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title={t("recruit.sent")}>
        {!activity.offers.length ? (
          <p className="text-sm text-muted-foreground">{t("recruit.noSent")}</p>
        ) : (
          <ul className="flex flex-col divide-y text-sm">
            {activity.offers.map((offer) => (
              <li key={offer.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-semibold">{offer.driverName}</span>
                  {isPlatform && <span className="text-muted-foreground"> · {offer.firmName}</span>}
                  <span className="block text-xs text-muted-foreground">
                    {t(`recruit.offer.${offer.kind}`)}
                    {offer.kind === "rent" && offer.weeklyRwf ? ` · ${formatMoney(offer.weeklyRwf)}` : ""} · {t(`record.offer.status.${offer.status}` as TranslationKey)}
                    {offer.status === "open" ? ` · ${t("record.offer.expires", { date: formatDay(offer.expiresAt) })}` : ""}
                  </span>
                  {(offer.driverPhone || offer.driverEmail) && <span className="block text-xs">{[offer.driverPhone && formatPhone(offer.driverPhone), offer.driverEmail].filter(Boolean).join(" · ")}</span>}
                </span>
                {offer.status === "open" && !isPlatform && (
                  <Button size="sm" variant="outline" className="min-h-10" onClick={() => setWithdraw(offer.id)}>
                    {t("recruit.withdraw")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title={t("recruit.moves")}>
        {!activity.moves.length ? (
          <p className="text-sm text-muted-foreground">{t("recruit.noMoves")}</p>
        ) : (
          <ul className="flex flex-col divide-y text-sm">
            {activity.moves.map((move) => (
              <li key={move.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-semibold">{t("recruit.move.line", { driver: move.driverName, from: move.fromFirm, to: move.toFirm })}</span>
                  <span className="block text-xs text-muted-foreground">
                    {t(`recruit.offer.${move.kind}`)} · {moveText(t, move)}
                  </span>
                </span>
                {move.status === "pending" && (isPlatform || move.toFirmId === admin?.firmId) && (
                  <span className="flex gap-2">
                    <Button size="sm" className="min-h-10" onClick={() => setDecide({ move, approve: true })}>
                      {t("recruit.approve")}
                    </Button>
                    <Button size="sm" variant="outline" className="min-h-10" onClick={() => setDecide({ move, approve: false })}>
                      {t("recruit.refuse")}
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {withdraw && (
        <ReasonDialog
          title={t("recruit.withdraw")}
          confirmLabel={t("recruit.withdraw")}
          destructive
          onClose={() => setWithdraw(undefined)}
          onConfirm={async (reason) => {
            await api.withdrawRecruitOffer(withdraw, reason)
            toast(t("recruit.withdrawn"))
          }}
        />
      )}
      {decide && (
        <ReasonDialog
          title={decide.approve ? t("recruit.approve") : t("recruit.refuse")}
          detail={t("recruit.move.line", { driver: decide.move.driverName, from: decide.move.fromFirm, to: decide.move.toFirm })}
          confirmLabel={decide.approve ? t("recruit.approve") : t("recruit.refuse")}
          destructive={!decide.approve}
          reasonRequired={!decide.approve}
          onClose={() => setDecide(undefined)}
          onConfirm={async (reason) => {
            await api.decideDriverMove(decide.move.id, decide.approve, reason || undefined)
            toast(decide.approve ? t("recruit.approved") : t("recruit.refused"))
          }}
        />
      )}
    </div>
  )
}

const WEIGHTS = ["rating", "completion", "acceptance", "cancellations", "experience", "safety"] as const
const LIMITS = ["minTrips", "minMonths", "windowMonths", "maxOpenOffers", "offerDays", "declineWaitDays", "noticeDays", "coolOffDays", "declineCap"] as const

function SettingsCard() {
  const t = useT()
  const { toast } = useOps()
  const activity = useLive(api.getRecruitActivity, ["drivers", "audit"])
  const [draft, setDraft] = useState<RecruitSettings>()
  const [saving, setSaving] = useState(false)
  const current = draft ?? activity.data?.settings
  if (!current) return null
  const problem = checkRecruitSettings(current)
  const setWeight = (key: (typeof WEIGHTS)[number], value: string) => setDraft({ ...current, weights: { ...current.weights, [key]: Number(value) } })
  const setLimit = (key: (typeof LIMITS)[number], value: string) => setDraft({ ...current, [key]: Number(value) })
  return (
    <Card title={t("recruit.settings")} className="mt-4">
      <p className="mb-3 text-sm text-muted-foreground">{t("recruit.settingsDetail")}</p>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {WEIGHTS.map((key) => (
          <Field key={key} id={`w-${key}`} label={t(`recruit.w.${key}`)}>
            <Input id={`w-${key}`} type="number" min={0} max={100} step={1} value={current.weights[key]} onChange={(event) => setWeight(key, event.target.value)} />
          </Field>
        ))}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        {LIMITS.map((key) => (
          <Field key={key} id={`s-${key}`} label={t(`recruit.s.${key}`)}>
            <Input id={`s-${key}`} type="number" min={0} step={1} value={current[key]} onChange={(event) => setLimit(key, event.target.value)} />
          </Field>
        ))}
      </div>
      {problem && draft && <p className="mt-3 text-sm text-destructive">{problem}</p>}
      <div className="mt-3 flex justify-end">
        <Button className="min-h-11" disabled={!draft || !!problem} onClick={() => setSaving(true)}>
          {t("recruit.saveSettings")}
        </Button>
      </div>
      {saving && draft && (
        <ReasonDialog
          title={t("recruit.settings")}
          confirmLabel={t("recruit.saveSettings")}
          onClose={() => setSaving(false)}
          onConfirm={async (reason) => {
            await api.setRecruitSettings(draft, reason)
            setDraft(undefined)
            toast(t("recruit.settingsSaved"))
          }}
        />
      )}
    </Card>
  )
}

/** Approved moves still in their notice, by driver: the drivers list shows "Leaving on <date>". */
export function useLeaving() {
  const features = useFeatures()
  const activity = useLive(() => (features.driverRecruiting ? api.getRecruitActivity() : Promise.resolve(undefined)), ["drivers"], [features.driverRecruiting])
  return new Map((activity.data?.moves ?? []).filter((move) => move.status === "approved").map((move) => [move.driverId, move.noticeUntil]))
}

export function LeavingBadge({ until }: { until?: string }) {
  const t = useT()
  if (!until) return null
  return (
    <Badge variant="secondary" className="mt-1">
      {t("recruit.leaving", { date: formatDay(until) })}
    </Badge>
  )
}

/** The driver's record on Ops > Drivers > driver (platform admins and the driver's own firm). */
export function DriverRecordCard({ driverId }: { driverId: string }) {
  const t = useT()
  const record = useLive(() => api.getDriverRecord(driverId), ["drivers", "trips", "incidents"], [driverId])
  if (!record.data) return null
  const { stats, score, open } = record.data
  return (
    <Card title={t("record.title")} action={<span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${bandTone(score.band)}`}>{t(`record.band.${score.band}`)}</span>}>
      <p className="text-3xl font-bold tabular-nums">{score.score.toFixed(1)}</p>
      <p className="mt-1 text-sm text-muted-foreground">
        {score.rating !== undefined ? t("record.ratingCount", { rating: score.rating.toFixed(1), count: stats.ratedTrips }) : t("record.noRating")} ·{" "}
        {t("recruit.recordLine", { trips: stats.trips, months: stats.months, completion: Math.round(score.completion * 100), cancels: score.cancelsPer100 })}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        {t("record.acceptance")}: {Math.round(score.acceptance * 100)}% · {t("record.incidents")}: {stats.incidents} · {t("record.open.title")}: {open ? t("record.open.on") : t("record.open.off")}
      </p>
    </Card>
  )
}

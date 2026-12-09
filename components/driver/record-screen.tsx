"use client"

import { Award, Lock } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import * as api from "@/lib/api"
import { formatDay } from "@/lib/format"
import { LoadFailed, LoadingBlocks } from "@/components/shared/load-state"
import { useT, type TranslationKey } from "@/lib/i18n"
import { placeName, places } from "@/lib/places"
import type { DriverOfferView, MyRecord, RecruitWant, ScoreBand } from "@/lib/recruiting"
import { useLive } from "@/lib/use-live"
import { useNow } from "@/lib/use-now"

const PARTS = ["rating", "completion", "acceptance", "cancellations", "experience", "safety"] as const
const MAX_ZONES = 10

export function bandTone(band: ScoreBand) {
  return band === "top" ? "bg-success-soft text-success-foreground" : band === "strong" || band === "good" ? "bg-primary/15 text-foreground" : "bg-secondary text-muted-foreground"
}

/** Step 21: the driver's own record (the same numbers firms see as a band) and "Open to offers". */
export function DriverRecordScreen({ toast }: { toast: (message: string) => void }) {
  const record = useLive(api.getMyRecord, ["drivers"])
  const data = record.data
  if (!data) return record.error ? <LoadFailed className="mx-5 mt-6" /> : <LoadingBlocks className="px-5 pt-6" />
  return (
    <div className="px-5 pb-8 pt-6">
      <RecordCard record={data} />
      <OpenCard record={data} toast={toast} />
      <OffersCard record={data} toast={toast} />
    </div>
  )
}

function RecordCard({ record }: { record: MyRecord }) {
  const t = useT()
  const { stats, score, settings } = record
  const w = settings.weights
  return (
    <>
      <h1 className="flex items-center gap-2 text-2xl font-semibold">
        <Award className="size-6" aria-hidden /> {t("record.title")}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">{t("record.detail", { months: settings.windowMonths })}</p>
      <section className="mt-4 rounded-2xl border bg-card p-4">
        <div className="flex items-center justify-between gap-3">
          <span>
            <span className="text-sm text-muted-foreground">{t("record.score")}</span>
            <span className="block text-4xl font-bold tabular-nums">{score.score.toFixed(1)}</span>
          </span>
          <span className={`rounded-full px-3 py-1 text-sm font-semibold ${bandTone(score.band)}`}>{t(`record.band.${score.band}`)}</span>
        </div>
        {score.band === "new" && <p className="mt-2 text-sm text-muted-foreground">{t("record.newDetail", { trips: settings.minTrips, months: settings.minMonths, haveTrips: stats.trips, haveMonths: stats.months })}</p>}
        {score.band === "low" && <p className="mt-2 text-sm text-muted-foreground">{t("record.lowDetail")}</p>}
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
          <Stat label={t("record.trips")} value={String(stats.trips)} />
          <Stat label={t("record.months")} value={String(stats.months)} />
          <Stat label={t("record.rating")} value={score.rating !== undefined ? t("record.ratingCount", { rating: score.rating.toFixed(1), count: stats.ratedTrips }) : t("record.noRating")} />
          <Stat label={t("record.acceptance")} value={`${Math.round(score.acceptance * 100)}%`} />
          <Stat label={t("record.completion")} value={`${Math.round(score.completion * 100)}%`} />
          <Stat label={t("record.cancels")} value={t("record.cancelsValue", { value: score.cancelsPer100 })} />
          <Stat label={t("record.incidents")} value={String(stats.incidents)} />
          <Stat label={t("record.documents")} value={stats.docsOk ? t("record.docsOk") : t("record.docsNot")} />
        </dl>
      </section>
      <section className="mt-3 rounded-2xl border bg-card p-4 text-sm">
        <h2 className="font-semibold">{t("record.parts")}</h2>
        <ul className="mt-3 flex flex-col gap-2">
          {PARTS.map((part) => (
            <li key={part}>
              <span className="flex justify-between">
                <span>{t(`record.part.${part}`)}</span>
                <span className="tabular-nums text-muted-foreground">{t("record.partValue", { points: score.parts[part], max: w[part] })}</span>
              </span>
              <span className="mt-1 block h-2 overflow-hidden rounded-full bg-secondary" aria-hidden>
                <span className="block h-full rounded-full bg-primary" style={{ width: `${w[part] ? (score.parts[part] / w[part]) * 100 : 0}%` }} />
              </span>
            </li>
          ))}
        </ul>
        <details className="mt-3">
          <summary className="cursor-pointer font-semibold">{t("record.howCounted")}</summary>
          <p className="mt-2 text-muted-foreground">{t("record.howCountedText")}</p>
        </details>
      </section>
    </>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <span>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-semibold">{value}</dd>
    </span>
  )
}

function OpenCard({ record, toast }: { record: MyRecord; toast: (message: string) => void }) {
  const t = useT()
  const [wants, setWants] = useState<RecruitWant[] | undefined>()
  const [zones, setZones] = useState<string[] | undefined>()
  const [busy, setBusy] = useState(false)
  const now = useNow(60_000)
  const chosenWants = wants ?? (record.open.wants.length ? record.open.wants : ["join"])
  const chosenZones = zones ?? record.open.zones
  const blocked = record.open.blockedUntil && Date.parse(record.open.blockedUntil) > now ? record.open.blockedUntil : undefined
  const moving = record.move && (record.move.status === "pending" || record.move.status === "approved")

  async function save(on: boolean) {
    setBusy(true)
    try {
      await api.setOpenToOffers(on, chosenWants, chosenZones)
      setWants(undefined)
      setZones(undefined)
      toast(on ? t("record.open.saved") : t("record.open.offToast"))
    } catch (error) {
      toast(error instanceof Error ? error.message : t("driver.failed"))
    } finally {
      setBusy(false)
    }
  }

  const toggleWant = (want: RecruitWant) => setWants(chosenWants.includes(want) ? chosenWants.filter((item) => item !== want) : [...chosenWants, want])
  const toggleZone = (zone: string) => setZones(chosenZones.includes(zone) ? chosenZones.filter((item) => item !== zone) : chosenZones.length < MAX_ZONES ? [...chosenZones, zone] : chosenZones)
  const canOpen = record.recruitingOn && !blocked && !moving && record.score.meetsMinimum

  return (
    <section className="mt-3 rounded-2xl border bg-card p-4 text-sm">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">{t("record.open.title")}</h2>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${record.open.on ? "bg-success-soft text-success-foreground" : "bg-secondary text-muted-foreground"}`}>{record.open.on ? t("record.open.on") : t("record.open.off")}</span>
      </div>
      <p className="mt-1 text-muted-foreground">{t("record.open.detail")}</p>
      {!record.recruitingOn ? (
        <p className="mt-3 flex items-start gap-2 rounded-xl bg-secondary p-3">
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden /> {t("record.open.locked")}
        </p>
      ) : blocked ? (
        <p className="mt-3 rounded-xl bg-secondary p-3">{t("record.open.blocked", { date: formatDay(blocked) })}</p>
      ) : !record.score.meetsMinimum ? (
        <p className="mt-3 rounded-xl bg-secondary p-3">{t("record.newDetail", { trips: record.settings.minTrips, months: record.settings.minMonths, haveTrips: record.stats.trips, haveMonths: record.stats.months })}</p>
      ) : null}
      {canOpen && (
        <>
          <fieldset className="mt-3 flex flex-col gap-2">
            {(["join", "rent"] as const).map((want) => (
              <label key={want} className="flex min-h-11 items-center gap-3">
                <input type="checkbox" className="size-5" checked={chosenWants.includes(want)} onChange={() => toggleWant(want)} />
                {t(`record.open.${want}`)}
              </label>
            ))}
          </fieldset>
          <p className="mt-3 font-semibold">{t("record.open.zones")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {places
              .filter((place) => !place.archivedAt)
              .map((place) => (
                <button key={place.id} type="button" aria-pressed={chosenZones.includes(place.id)} onClick={() => toggleZone(place.id)} className={`min-h-9 rounded-full border px-3 text-xs ${chosenZones.includes(place.id) ? "border-primary bg-primary/15 font-semibold" : ""}`}>
                  {placeName(place.id)}
                </button>
              ))}
          </div>
          <div className="mt-4 flex gap-2">
            <Button className="min-h-11 flex-1" disabled={busy || !chosenWants.length} onClick={() => void save(true)}>
              {record.open.on ? t("record.open.update") : t("record.open.save")}
            </Button>
            {record.open.on && (
              <Button variant="outline" className="min-h-11 flex-1" disabled={busy} onClick={() => void save(false)}>
                {t("record.open.switchOff")}
              </Button>
            )}
          </div>
        </>
      )}
      {!canOpen && record.open.on && (
        <Button variant="outline" className="mt-3 min-h-11 w-full" disabled={busy} onClick={() => void save(false)}>
          {t("record.open.switchOff")}
        </Button>
      )}
    </section>
  )
}

function OffersCard({ record, toast }: { record: MyRecord; toast: (message: string) => void }) {
  const t = useT()
  const [busy, setBusy] = useState<string>()

  async function answer(offer: DriverOfferView, accept: boolean) {
    setBusy(offer.id)
    try {
      await api.answerRecruitOffer(offer.id, accept)
      toast(accept ? t("record.offer.accepted") : t("record.offer.declined"))
    } catch (error) {
      toast(error instanceof Error ? error.message : t("driver.failed"))
    } finally {
      setBusy(undefined)
    }
  }

  const move = record.move
  return (
    <section className="mt-3 rounded-2xl border bg-card p-4 text-sm">
      <h2 className="font-semibold">{t("record.offers")}</h2>
      {move && (
        <div role="status" className="mt-3 rounded-xl bg-primary/15 p-3">
          <p className="font-semibold">{t("record.move", { firm: move.toFirm })}</p>
          <p className="mt-1">{move.status === "pending" ? t("record.move.pending", { firm: move.toFirm }) : t("record.move.approved", { date: formatDay(move.noticeUntil) })}</p>
        </div>
      )}
      {!record.offers.length ? (
        <p className="mt-2 text-muted-foreground">{t("record.noOffers")}</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-3">
          {record.offers.map((offer) => (
            <li key={offer.id} className="rounded-xl border p-3">
              <p className="font-semibold">{offer.kind === "rent" ? t("record.offer.rent", { car: offer.car ?? "car", firm: offer.firmName }) : t("record.offer.join", { firm: offer.firmName })}</p>
              {offer.kind === "rent" && (
                <p className="mt-1 text-muted-foreground">
                  {t("record.offer.rentTerms", { weekly: (offer.weeklyRwf ?? 0).toLocaleString("en-US"), deposit: (offer.depositRwf ?? 0).toLocaleString("en-US"), start: offer.startOn ? formatDay(offer.startOn) : "-" })}
                </p>
              )}
              {offer.note && <p className="mt-1">“{offer.note}”</p>}
              <p className="mt-1 text-xs text-muted-foreground">{offer.status === "open" ? t("record.offer.expires", { date: formatDay(offer.expiresAt) }) : t(`record.offer.status.${offer.status}` as TranslationKey)}</p>
              {offer.status === "open" && (
                <div className="mt-3 flex gap-2">
                  <Button className="min-h-11 flex-1" disabled={!!busy || !!move} onClick={() => void answer(offer, true)}>
                    {t("record.offer.accept")}
                  </Button>
                  <Button variant="outline" className="min-h-11 flex-1" disabled={!!busy} onClick={() => void answer(offer, false)}>
                    {t("record.offer.decline")}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

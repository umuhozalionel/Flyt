"use client"

import { Clock3, Heart, Home, Keyboard, MapPin, Star, UserRound, Zap } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useState } from "react"
import { StatusBadge } from "@/components/shared/status-badge"
import { PausedBadge } from "./paused-badge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import * as api from "@/lib/api"
import { autoOfferState, countdownText, OFFER_WARNING_SECONDS, secondsUntil } from "@/lib/auto-offer"
import { defaultSettings } from "@/lib/additions"
import { formatDate, formatMoney, formatTime } from "@/lib/format"
import { useT, type TranslationKey } from "@/lib/i18n"
import { suggestDrivers, type SuggestionExtras } from "@/lib/ops"
import { placeName, tripPlaceLabel } from "@/lib/places"
import { reassignableStatuses } from "@/lib/trip-rules"
import type { AppSettings, Trip } from "@/lib/types"
import { useDriverPositions } from "@/lib/use-driver-position"
import { useLive } from "@/lib/use-live"
import { useNow } from "@/lib/use-now"
import { errorText, useOps } from "./ops-context"
import { useOpsData, type OpsData } from "./ops-data"
import { NotSeen } from "./not-seen"
import { CancelTripDialog, LoadError, Loading, PageHeader } from "./ops-ui"

/** Phase 11: Dispatch keyboard shortcuts. They act on the focused trip card and never while typing or in a dialog. */
export const dispatchShortcuts = [
  ["j", "ops.shortcuts.next"],
  ["k", "ops.shortcuts.previous"],
  ["1 2 3", "ops.shortcuts.assign"],
  ["r", "ops.shortcuts.reassign"],
  ["o", "ops.shortcuts.open"],
  ["c", "ops.shortcuts.cancel"],
  ["?", "ops.shortcuts.help"],
] as const

function useDispatchKeys(onHelp: () => void, onOpen: (tripId: string) => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return
      const target = event.target as HTMLElement | null
      if (target?.closest("input, select, textarea, [contenteditable='true']") || document.querySelector("[role='dialog']")) return
      const cards = [...document.querySelectorAll<HTMLElement>("[data-trip-card]")]
      const current = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-trip-card]") ?? undefined
      const index = current ? cards.indexOf(current) : -1
      const click = (selector: string) => current?.querySelector<HTMLButtonElement>(selector)?.click()
      const key = event.key
      if (key === "?") onHelp()
      else if (key === "j" || key === "k") {
        if (!cards.length) return
        const next = key === "j" ? Math.min(cards.length - 1, index + 1) : Math.max(0, index < 0 ? 0 : index - 1)
        cards[next].focus()
        cards[next].scrollIntoView({ block: "nearest" })
      } else if (["1", "2", "3"].includes(key)) click(`[data-assign="${key}"]`)
      else if (key === "r") click("[data-reassign]")
      else if (key === "c") click("[data-cancel]")
      else if (key === "o" && current?.dataset.tripCard) onOpen(current.dataset.tripCard)
      else return
      event.preventDefault()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onHelp, onOpen])
}

/** Step 9: platform admins can also reassign once the driver has arrived (the database checks the role). */
const canReassign = (status: Trip["status"]) => reassignableStatuses.includes(status) || status === "driver_arrived"

export function DispatchScreen() {
  const t = useT()
  const { data, error } = useOpsData()
  const { scope, toast, admin, isPlatform } = useOps()
  const preferences = useLive(() => api.getDriverPreferences(), ["extras"])
  const favourites = useLive(() => (isPlatform ? api.getFavouriteDrivers() : Promise.resolve([])), ["extras"], [isPlatform])
  // Live GPS (Phase 10): distances to the pickup from where drivers are, times the road factor. Zones otherwise.
  const gps = useDriverPositions()
  const now = useNow()
  const [busy, setBusy] = useState<string>()
  const [cancelling, setCancelling] = useState<string>()
  const [reassigning, setReassigning] = useState<string>()
  const settings = useLive(() => api.getSettings(), ["extras"])
  const router = useRouter()
  const [help, setHelp] = useState(false)
  const openHelp = useCallback(() => setHelp(true), [])
  const openTrip = useCallback((tripId: string) => router.push(`/ops/trips?id=${tripId}`), [router])
  useDispatchKeys(openHelp, openTrip)

  // An offer past its time ends on the server; a read here makes the screen catch up at once.
  const overdue = data?.offers.some((offer) => offer.status === "pending" && Date.parse(offer.expiresAt) <= now)
  useEffect(() => {
    if (overdue) void api.getOffers()
  }, [overdue])

  if (error && !data) return <LoadError error={error} />
  if (!data) return <Loading />

  async function run(key: string, action: () => Promise<unknown>, done: string) {
    setBusy(key)
    try {
      await action()
      toast(done)
      return true
    } catch (caught) {
      toast(errorText(caught, t("ops.actionFailed")))
      return false
    } finally {
      setBusy(undefined)
    }
  }

  const byTime = (a: Trip, b: Trip) => (a.scheduledFor ?? a.createdAt).localeCompare(b.scheduledFor ?? b.createdAt)
  const waiting = data.trips.filter((trip) => trip.status === "requested").sort(byTime)
  const scheduled = data.trips.filter((trip) => trip.status === "scheduled").sort(byTime)
  const accepting = data.trips.filter((trip) => trip.status === "assigned").sort(byTime)
  const arriving = data.trips.filter((trip) => trip.status === "driver_arriving" || trip.status === "driver_arrived").sort(byTime)
  // Step 7: trips paused by their driver (in progress), longest pause first. Shown only while there are some.
  const paused = data.trips.filter((trip) => trip.status === "in_progress" && trip.pausedAt).sort((a, b) => a.pausedAt!.localeCompare(b.pausedAt!))

  const card = (trip: Trip) => (
    <DispatchCard
      key={trip.id}
      trip={trip}
      data={data}
      now={now}
      busy={busy}
      reassigning={reassigning === trip.id}
      onReassignToggle={() => setReassigning((current) => (current === trip.id ? undefined : trip.id))}
      onAssign={(driverId) =>
        void run(
          `${trip.id}-${driverId}`,
          () => (canReassign(trip.status) ? api.reassignDriver(trip.id, driverId, admin?.id) : api.assignDriver(trip.id, driverId, admin?.id)),
          t(canReassign(trip.status) ? "ops.dispatch.reassigned" : "ops.dispatch.assigned", { id: trip.id }),
        ).then((ok) => ok && setReassigning(undefined))
      }
      onCancel={() => setCancelling(trip.id)}
      scopeFirm={scope.firmId}
      canAssign={isPlatform}
      extras={{ preferences: preferences.data, favourites: favourites.data, positions: gps.positions, roadFactor: gps.roadFactor }}
      settings={settings.data}
      onTakeOver={() => void run(`${trip.id}-takeover`, () => api.stopAutoOffer(trip.id), t("ops.autoOffer.tookOver", { id: trip.id }))}
    />
  )

  return (
    <>
      <PageHeader
        title={t("ops.dispatch.title")}
        detail={t("ops.dispatch.detail")}
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="min-h-11" onClick={() => setHelp(true)} aria-keyshortcuts="?">
              <Keyboard className="size-4" aria-hidden /> {t("ops.shortcuts.title")}
            </Button>
          </div>
        }
      />
      {settings.data && (
        <p role="status" className="-mt-2 mb-4 flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3 text-sm">
          <Zap className={`size-4 shrink-0 ${settings.data.autoOfferEnabled ? "text-foreground" : "text-muted-foreground"}`} aria-hidden />
          <span className="min-w-0 flex-1 basis-56">{t(settings.data.autoOfferEnabled ? "ops.autoOffer.onNote" : "ops.autoOffer.offNote")}</span>
          {isPlatform && (
            <Link href="/ops/settings" className="-my-3 py-3 font-medium text-foreground underline underline-offset-4">
              {t("ops.autoOffer.change")}
            </Link>
          )}
        </p>
      )}
      {paused.length > 0 && (
        <div className="mb-5" data-testid="dispatch-paused">
          <Column title={t("ops.dispatch.paused", { count: paused.length })} empty="">
            {paused.map(card)}
          </Column>
        </div>
      )}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Column title={t("ops.dispatch.waiting", { count: waiting.length })} empty={t("ops.dispatch.noneWaiting")}>
          {waiting.map(card)}
        </Column>
        <Column title={t("ops.dispatch.accepting", { count: accepting.length })} empty={t("ops.dispatch.noneAccepting")}>
          {accepting.map(card)}
        </Column>
        <Column title={t("ops.dispatch.scheduled", { count: scheduled.length })} empty={t("ops.dispatch.noneScheduled")}>
          {scheduled.map(card)}
        </Column>
        <Column title={t("ops.dispatch.arriving", { count: arriving.length })} empty={t("ops.dispatch.noneArriving")}>
          {arriving.map(card)}
        </Column>
      </div>
      {cancelling && (
        <CancelTripDialog
          tripId={cancelling}
          busy={busy === `${cancelling}-cancel`}
          onClose={() => setCancelling(undefined)}
          onConfirm={(reason) => void run(`${cancelling}-cancel`, () => api.cancelTrip(cancelling, "ops", reason), t("ops.dispatch.cancelled", { id: cancelling })).then((ok) => ok && setCancelling(undefined))}
        />
      )}
      {help && (
        <Dialog title={t("ops.shortcuts.title")} description={t("ops.shortcuts.detail")} onClose={() => setHelp(false)} closeLabel={t("common.close")}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            {dispatchShortcuts.map(([keys, label]) => (
              <div key={keys} className="contents">
                <dt>
                  {keys.split(" ").map((key) => (
                    <kbd key={key} className="mr-1 inline-grid min-w-7 place-items-center rounded-md border bg-secondary px-1.5 py-0.5 font-mono text-xs font-semibold">
                      {key}
                    </kbd>
                  ))}
                </dt>
                <dd className="text-muted-foreground">{t(label)}</dd>
              </div>
            ))}
          </dl>
        </Dialog>
      )}
    </>
  )
}

function Column({ title, empty, children }: { title: string; empty: string; children: React.ReactNode[] }) {
  return (
    <section aria-label={title}>
      <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      <div className="flex flex-col gap-3">{children.length ? children : <p className="rounded-2xl border border-dashed p-5 text-center text-sm text-muted-foreground">{empty}</p>}</div>
    </section>
  )
}

function DispatchCard(props: {
  trip: Trip
  data: OpsData
  now: number
  busy?: string
  reassigning: boolean
  scopeFirm?: string
  /** Platform admins dispatch from the open queue; firm admins only reassign trips already given to their firm. */
  canAssign: boolean
  extras: SuggestionExtras
  settings?: AppSettings
  /** Platform admins: stop automatic offers for this trip. */
  onTakeOver: () => void
  onReassignToggle: () => void
  onAssign: (driverId: string) => void
  onCancel: () => void
}) {
  const t = useT()
  const { trip, data, now } = props
  const rider = data.riders.find((item) => item.id === trip.riderId)
  const driver = data.drivers.find((item) => item.id === trip.driverId)
  const car = data.cars.find((item) => item.id === trip.carId)
  const firm = data.allFirms.find((item) => item.id === trip.firmId)
  const offer = data.offers.find((item) => item.tripId === trip.id && item.status === "pending" && item.driverId === trip.driverId)
  const secondsLeft = offer ? secondsUntil(offer.expiresAt, now) : undefined
  const maxTries = props.settings?.autoOfferMaxTries ?? defaultSettings.autoOfferMaxTries
  const waitingMinutes = Math.max(0, Math.floor((now - Date.parse(trip.createdAt)) / 60_000))
  const needsDriver = trip.status === "requested" || trip.status === "scheduled"
  const showSuggestions = (needsDriver && props.canAssign) || props.reassigning
  const autoState = props.settings ? autoOfferState(trip, props.settings) : { kind: "none" as const }
  const suggestions = showSuggestions ? suggestDrivers(trip, data.drivers, data.cars, data.allFirms, { firmId: props.scopeFirm }, 3, props.extras) : []

  return (
    <article
      data-trip-card={trip.id}
      tabIndex={0}
      className="rounded-2xl border bg-card p-4 outline-none focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      aria-label={t("ops.dispatch.tripLabel", { id: trip.id })}
      aria-keyshortcuts="j k 1 2 3 r o c"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/ops/trips?id=${trip.id}`} className="font-semibold hover:underline py-3 -my-3">
          {trip.id}
        </Link>
        <Badge variant="outline">{t(`tripType.${trip.type}` as TranslationKey)}</Badge>
        <StatusBadge status={trip.status} />
        <PausedBadge trip={trip} />
        <span className="ml-auto font-semibold tabular-nums">{formatMoney(trip.fare)}</span>
      </div>
      <p className="mt-2 flex items-center gap-2 text-sm">
        <MapPin className="size-4 shrink-0 text-foreground" />
        {tripPlaceLabel(trip, "pickup")} → {tripPlaceLabel(trip, "dropoff")} · {t("common.km", { km: trip.distanceKm })}
      </p>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1">
          <UserRound className="size-3.5" /> {rider?.name ?? trip.riderId}
        </span>
        <span>{t(`payment.method.${trip.paymentMethod}` as TranslationKey)}</span>
        <span>{firm?.name}</span>
        <span className="flex items-center gap-1">
          <Clock3 className="size-3.5" />
          {trip.scheduledFor ? t("ops.dispatch.pickupAt", { time: formatDate(trip.scheduledFor) }) : t("ops.dispatch.waitingFor", { min: waitingMinutes })}
        </span>
      </p>
      {autoState.kind !== "none" && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-primary bg-primary-soft p-2 pl-3 text-sm">
          <Zap className="size-4 shrink-0 text-foreground" aria-hidden />
          <span className="min-w-0 flex-1">
            {autoState.kind === "trying"
              ? t("ops.autoOffer.trying", { tries: autoState.tries, max: maxTries })
              : autoState.kind === "waiting"
                ? t("ops.autoOffer.waiting")
                : autoState.kind === "no_takers"
                  ? t("ops.autoOffer.noTakers", { max: maxTries })
                  : t("ops.autoOffer.byOps")}
          </span>
          {props.canAssign && (autoState.kind === "trying" || autoState.kind === "waiting") && (
            <Button variant="outline" className="min-h-11" disabled={!!props.busy} onClick={props.onTakeOver}>
              {props.busy === `${trip.id}-takeover` ? t("common.saving") : t("ops.autoOffer.takeOver")}
            </Button>
          )}
        </div>
      )}
      {driver && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-secondary p-3 text-sm">
          <span className="font-semibold">{driver.name}</span>
          <span className="text-muted-foreground">{car?.plate}</span>
          {trip.status === "assigned" && (
            <span data-testid="dispatch-countdown" className={`ml-auto text-xs font-semibold tabular-nums ${secondsLeft != null && secondsLeft <= OFFER_WARNING_SECONDS ? "text-warning-foreground" : ""}`}>
              {secondsLeft != null ? t("ops.dispatch.offerTime", { time: countdownText(secondsLeft) }) : t("ops.dispatch.noOffer")}
            </span>
          )}
          {trip.status === "driver_arriving" && trip.acceptedAt && <span className="ml-auto text-xs text-muted-foreground">{t("ops.dispatch.acceptedAt", { time: formatTime(trip.acceptedAt) })}</span>}
        </div>
      )}
      {showSuggestions && (
        <div className="mt-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("ops.dispatch.suggested")}</p>
          {suggestions.length ? (
            <ul className="flex flex-col gap-2">
              {suggestions.map((row, index) => (
                <li key={row.driver.id} className="flex items-center gap-3 rounded-xl border p-2 pl-3">
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="block truncate font-medium">
                      {row.driver.name} <span className="text-muted-foreground">· {row.car.plate}</span>
                    </span>
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Star className="size-3 fill-primary text-ink" /> {row.driver.rating.toFixed(1)} · {row.live ? (
                        <span className="rounded bg-primary-soft px-1 font-semibold text-foreground" title={t("gps.liveHint")}>
                          {t("gps.live")}
                        </span>
                      ) : (
                        placeName(row.driver.zone)
                      )}{" "}
                      · {row.km === 0 ? t("ops.dispatch.atPickup") : t("ops.dispatch.kmAway", { km: row.km })}
                      {row.firm.id !== trip.firmId && <> · {row.firm.name}</>}
                    </span>
                    <NotSeen driver={row.driver} now={now} />
                    {(row.favourite || row.headingHome) && (
                      <span className="mt-0.5 flex flex-wrap gap-2 text-xs">
                        {row.favourite && (
                          <span className="flex items-center gap-1 text-rose-600">
                            <Heart className="size-3 fill-rose-500" /> {t("ops.dispatch.favourite")}
                          </span>
                        )}
                        {row.headingHome && (
                          <span className="flex items-center gap-1 text-foreground">
                            <Home className="size-3" /> {t("ops.dispatch.headingHome")}
                          </span>
                        )}
                      </span>
                    )}
                  </span>
                  <Button className="min-h-11 min-w-24" variant={index === 0 ? "default" : "outline"} disabled={!!props.busy} onClick={() => props.onAssign(row.driver.id)} data-assign={index + 1} aria-keyshortcuts={String(index + 1)}>
                    {props.busy === `${trip.id}-${row.driver.id}` ? t("common.saving") : t(needsDriver ? "ops.dispatch.assign" : "ops.dispatch.reassignTo")}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl bg-secondary p-3 text-sm text-muted-foreground">{t("ops.dispatch.noDrivers")}</p>
          )}
        </div>
      )}
      {needsDriver && !props.canAssign && <p className="mt-3 rounded-xl bg-secondary p-3 text-sm text-muted-foreground">{t("ops.dispatch.openQueueNote")}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {((reassignableStatuses.includes(trip.status) && (props.canAssign || driver?.firmId === props.scopeFirm)) || (trip.status === "driver_arrived" && props.canAssign)) && (
          <Button variant="outline" className="min-h-11" disabled={!!props.busy} onClick={props.onReassignToggle} aria-expanded={props.reassigning} data-reassign aria-keyshortcuts="r">
            {props.reassigning ? t("ops.dispatch.hideReassign") : t("ops.dispatch.reassign")}
          </Button>
        )}
        {trip.status !== "in_progress" && (
          <Button variant="ghost" className="ml-auto min-h-11 text-destructive" disabled={!!props.busy} onClick={props.onCancel} data-cancel aria-keyshortcuts="c">
            {t("ops.dispatch.cancel")}
          </Button>
        )}
      </div>
    </article>
  )
}

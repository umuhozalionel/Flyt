"use client"

import { Pencil, Plus, X } from "lucide-react"
import Link from "next/link"
import { useState, type ReactNode } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Field, Input, Select } from "@/components/ui/input"
import { Table, TBody, Td, Th, THead, Tr } from "@/components/ui/table"
import * as api from "@/lib/api"
import { useFeatures } from "@/lib/use-features"
import { commuteRuns } from "@/lib/commute"
import { formatDay } from "@/lib/format"
import { useT } from "@/lib/i18n"
import { placeName, places } from "@/lib/places"
import type { CommuteRoute, Rider, Trip } from "@/lib/types"
import { errorText, useOps } from "./ops-context"
import { useOpsData, type OpsData } from "./ops-data"
import { ArchiveAction, ArchivedBadge, ReasonAction, useShowArchived } from "./record-actions"
import { Card, LoadError, Loading, PageHeader, PlatformOnly } from "./ops-ui"

/** One commute route: stops, times, who rides it, and seats filled on each run. Shared with the company portal. */
export function RouteCard({ route, riders, trips, companyName, riderHref, action }: { route: CommuteRoute; riders: Rider[]; trips: Trip[]; companyName?: string; riderHref?: (id: string) => string; action?: ReactNode }) {
  const t = useT()
  const runs = commuteRuns(route, trips)
  const members = route.riderIds.map((id) => riders.find((rider) => rider.id === id)).filter((rider): rider is Rider => !!rider)
  return (
    <Card
      title={route.name}
      action={
        (companyName || action) && (
          <span className="flex flex-wrap items-center gap-2">
            {route.paused && <Badge variant="destructive">{t("admin.pausedBadge")}</Badge>}
            <ArchivedBadge at={route.archivedAt} />
            {companyName && <Badge variant="outline">{companyName}</Badge>}
            {action}
          </span>
        )
      }
    >
      <ol className="flex flex-wrap items-center gap-2 text-sm" aria-label={t("ops.commutes.stops")}>
        {route.stops.map((stop, i) => (
          <li key={stop} className="flex items-center gap-2">
            {i > 0 && <span aria-hidden className="text-muted-foreground">→</span>}
            <span className="rounded-full bg-secondary px-3 py-1 font-medium">{placeName(stop)}</span>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-sm text-muted-foreground">{t("ops.commutes.times", { times: route.departureTimes.join(", "), seats: route.seatsPerCar })}</p>
      <h4 className="mt-4 text-sm font-semibold">{t("ops.commutes.ridersCount", { count: members.length })}</h4>
      {members.length ? (
        <ul className="mt-1 flex flex-wrap gap-2 text-sm">
          {members.map((rider) => (
            <li key={rider.id} className="rounded-full border px-3 py-1">
              {riderHref ? (
                <Link href={riderHref(rider.id)} className="hover:underline py-3 -my-3">
                  {rider.name}
                </Link>
              ) : (
                rider.name
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">{t("ops.commutes.noRiders")}</p>
      )}
      <h4 className="mt-4 text-sm font-semibold">{t("ops.commutes.runs")}</h4>
      {runs.length ? (
        <Table className="min-w-0">
          <THead>
            <tr>
              <Th>{t("ops.commutes.day")}</Th>
              <Th>{t("ops.commutes.departure")}</Th>
              <Th className="text-right">{t("ops.commutes.seatsFilled")}</Th>
            </tr>
          </THead>
          <TBody>
            {runs.map((run) => (
              <Tr key={`${run.day}-${run.departure}`}>
                <Td>{formatDay(`${run.day}T10:00:00Z`)}</Td>
                <Td className="tabular-nums">{run.departure}</Td>
                <Td className="text-right tabular-nums">{t("ops.commutes.seatsOf", { filled: run.seatsFilled, seats: run.seatsPerCar })}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">{t("ops.commutes.noRuns")}</p>
      )}
    </Card>
  )
}

export function CommutesScreen() {
  const t = useT()
  const { isPlatform, toast } = useOps()
  const { data, error } = useOpsData()
  const archived = useShowArchived("routes")
  const [editing, setEditing] = useState<CommuteRoute | "new">()
  if (!isPlatform) return <PlatformOnly />
  if (error && !data) return <LoadError error={error} />
  if (!data) return <Loading />
  return (
    <>
      <PageHeader
        title={t("ops.commutes.title")}
        detail={t("ops.commutes.detail")}
        action={
          <Button className="min-h-11" disabled={!data.companies.length} onClick={() => setEditing("new")}>
            <Plus className="size-4" aria-hidden /> {t("route.add")}
          </Button>
        }
      />
      <div className="mb-3 flex justify-end">{archived.toggle}</div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {data.routes.filter(archived.visible).map((route) => (
          <RouteCard
            key={route.id}
            route={route}
            riders={data.riders}
            trips={data.trips}
            companyName={route.isPublic ? t("route.public") : data.companies.find((company) => company.id === route.companyId)?.name}
            riderHref={(id) => `/ops/riders?id=${id}`}
            action={
              <span className="flex flex-wrap items-center gap-1">
                {!route.archivedAt && (
                  <Button variant="ghost" className="min-h-11" aria-label={t("route.editLabel", { name: route.name })} onClick={() => setEditing(route)}>
                    <Pencil className="size-4" aria-hidden /> {t("common.edit")}
                  </Button>
                )}
                {!route.archivedAt && (
                  <ReasonAction
                    label={route.paused ? t("admin.resume") : t("admin.pause")}
                    title={route.paused ? t("admin.resumeTitle", { name: route.name }) : t("admin.pauseTitle", { name: route.name })}
                    detail={route.paused ? undefined : t("admin.pauseDetail")}
                    testId="route-pause"
                    run={async (reason) => {
                      await api.setRoutePaused(route.id, !route.paused, reason)
                      toast(t("edit.saved", { name: route.name }))
                    }}
                  />
                )}
                <ArchiveAction kind="route" id={route.id} name={route.name} archivedAt={route.archivedAt} />
              </span>
            }
          />
        ))}
      </div>
      {data.routes.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{t("route.none")}</p>}
      {editing && <RouteDialog route={editing === "new" ? undefined : editing} data={data} onClose={() => setEditing(undefined)} />}
    </>
  )
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/** Add or edit a commute route: company, stops in order, departure times, seats per car and the staff who ride it. */
function RouteDialog({ route, data, onClose }: { route?: CommuteRoute; data: OpsData; onClose: () => void }) {
  const features = useFeatures()
  const t = useT()
  const { toast } = useOps()
  const [busy, setBusy] = useState(false)
  const [companyId, setCompanyId] = useState(route?.companyId ?? data.companies.find((company) => company.status === "active")?.id ?? "")
  // Step 10: public routes (any customer books a seat and pays it) only while public shared rides are on.
  const [isPublic, setIsPublic] = useState(!!route?.isPublic)
  const [name, setName] = useState(route?.name ?? "")
  const [stops, setStops] = useState<string[]>(route?.stops ?? [places[0]?.id ?? "", places[1]?.id ?? ""])
  const [times, setTimes] = useState(route?.departureTimes.join(", ") ?? "07:30")
  const [seats, setSeats] = useState(String(route?.seatsPerCar ?? 4))
  const [riderIds, setRiderIds] = useState<string[]>(route?.riderIds ?? [])
  const staff = data.riders.filter((rider) => rider.companyId === companyId)
  const departureTimes = times.split(",").map((time) => time.trim()).filter(Boolean)
  const timesOk = departureTimes.length > 0 && departureTimes.every((time) => TIME.test(time))

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      await api.saveCommuteRoute({ id: route?.id, companyId: isPublic ? undefined : companyId, isPublic, name, stops, departureTimes, seatsPerCar: Number(seats), riderIds: riderIds.filter((id) => staff.some((rider) => rider.id === id)) })
      toast(t("route.saved"))
      onClose()
    } catch (caught) {
      toast(errorText(caught, t("ops.actionFailed")))
      setBusy(false)
    }
  }

  return (
    <Dialog title={route ? t("route.editTitle", { name: route.name }) : t("route.add")} onClose={onClose} closeLabel={t("common.close")} wide>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void submit(event)}>
        {features.publicSharedRides && (
          <label className="flex min-h-11 items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={isPublic} onChange={(event) => setIsPublic(event.target.checked)} />
            {t("route.publicLabel")}
          </label>
        )}
        {!isPublic && (
        <Field id="route-company" label={t("route.company")}>
          <Select id="route-company" value={companyId} onChange={(event) => setCompanyId(event.target.value)} disabled={Boolean(route)}>
            {data.companies.filter((company) => company.status === "active" || company.id === route?.companyId).map((company) => (
              <option key={company.id} value={company.id}>
                {company.name}
              </option>
            ))}
          </Select>
        </Field>
        )}
        <Field id="route-name" label={t("route.name")}>
          <Input id="route-name" required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        <fieldset className="sm:col-span-2">
          <legend className="mb-1 text-sm font-medium">{t("ops.commutes.stops")}</legend>
          <ol className="flex flex-col gap-2">
            {stops.map((stop, index) => (
              <li key={index} className="flex items-center gap-2">
                <span className="w-6 text-right text-sm tabular-nums text-muted-foreground">{index + 1}.</span>
                <Select aria-label={t("route.stopLabel", { number: index + 1 })} value={stop} onChange={(event) => setStops((current) => current.map((item, i) => (i === index ? event.target.value : item)))}>
                  {places.map((place) => (
                    <option key={place.id} value={place.id}>
                      {place.name}
                    </option>
                  ))}
                </Select>
                <Button type="button" variant="ghost" className="min-h-11 min-w-11" disabled={stops.length <= 2} aria-label={t("route.removeStop", { number: index + 1 })} onClick={() => setStops((current) => current.filter((_, i) => i !== index))}>
                  <X className="size-4" aria-hidden />
                </Button>
              </li>
            ))}
          </ol>
          <Button type="button" variant="outline" className="mt-2 min-h-11" disabled={stops.length >= 8} onClick={() => setStops((current) => [...current, places[0]?.id ?? ""])}>
            <Plus className="size-4" aria-hidden /> {t("route.addStop")}
          </Button>
        </fieldset>
        <Field id="route-times" label={t("route.times")} hint={t("route.timesHint")}>
          <Input id="route-times" required value={times} onChange={(event) => setTimes(event.target.value)} aria-invalid={!timesOk} />
        </Field>
        <Field id="route-seats" label={t("route.seats")}>
          <Input id="route-seats" required type="number" min={1} max={8} step={1} inputMode="numeric" value={seats} onChange={(event) => setSeats(event.target.value)} />
        </Field>
        {!isPublic && (
        <fieldset className="sm:col-span-2">
          <legend className="mb-1 text-sm font-medium">{t("route.riders")}</legend>
          {staff.length ? (
            <ul className="grid gap-1 sm:grid-cols-2">
              {staff.map((rider) => (
                <li key={rider.id}>
                  <label className="flex min-h-11 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={riderIds.includes(rider.id)}
                      onChange={(event) => setRiderIds((current) => (event.target.checked ? [...current, rider.id] : current.filter((id) => id !== rider.id)))}
                    />
                    {rider.name}
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t("route.noStaff")}</p>
          )}
        </fieldset>
        )}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t("ops.form.cancel")}
          </Button>
          <Button type="submit" className="min-h-11" disabled={busy || !name.trim() || !timesOk || new Set(stops).size < 2}>
            {busy ? t("common.saving") : t("edit.save")}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

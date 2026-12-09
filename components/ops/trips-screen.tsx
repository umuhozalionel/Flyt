"use client"

import { DayInput } from "@/components/ui/day-input"
import { Download, Search } from "lucide-react"
import { useRouter, useSearchParams } from "next/navigation"
import { StatusBadge } from "@/components/shared/status-badge"
import { PausedBadge } from "./paused-badge"
import { Button } from "@/components/ui/button"
import { Field, Input, Select } from "@/components/ui/input"
import { Table, TBody, Td, THead, Tr } from "@/components/ui/table"
import { downloadCsv } from "@/lib/csv"
import { tripsCsv } from "@/lib/exports"
import { formatDate, formatMoney } from "@/lib/format"
import { useT, type TranslationKey } from "@/lib/i18n"
import { tripDay } from "@/lib/ops"
import { kigaliDay } from "@/lib/time"
import { tripPlaceLabel } from "@/lib/places"
import type { Trip, TripStatus, TripType } from "@/lib/types"
import { useOps } from "./ops-context"
import { useOpsData } from "./ops-data"
import { LoadError, Loading, matches, PageHeader } from "./ops-ui"
import { BulkBar, Pager, SavedFilters, SelectAllTh, SelectCell, SortTh, useTable } from "./table-tools"
import { TripDetail } from "./trip-detail"
import { ArchivedBadge, BulkArchive, useShowArchived } from "./record-actions"
import { Badge } from "@/components/ui/badge"

const statuses: TripStatus[] = ["requested", "scheduled", "assigned", "driver_arriving", "driver_arrived", "in_progress", "completed", "cancelled_by_rider", "cancelled_by_driver", "no_driver_found"]
const types: TripType[] = ["private", "shared_commute", "hourly", "daily", "airport"]

export function TripsScreen() {
  const t = useT()
  const router = useRouter()
  const id = useSearchParams().get("id")
  const { isPlatform } = useOps()
  const { data, error } = useOpsData()
  const archived = useShowArchived("trips")
  const table = useTable<Trip, { day: string; status: string; type: string; firm: string; company: string; query: string }>({
    id: "trips",
    getId: (trip) => trip.id,
    sorters: {
      trip: (trip) => trip.id,
      when: (trip) => trip.scheduledFor ?? trip.createdAt,
      route: (trip) => `${tripPlaceLabel(trip, "pickup")} ${tripPlaceLabel(trip, "dropoff")}`,
      rider: (trip) => data?.riders.find((item) => item.id === trip.riderId)?.name,
      driver: (trip) => data?.drivers.find((item) => item.id === trip.driverId)?.name,
      status: (trip) => trip.status,
      fare: (trip) => trip.fare,
    },
    defaultSort: { column: "when", dir: "desc" },
    defaultFilters: { day: "", status: "", type: "", firm: "", company: "", query: "" },
  })
  const { filters } = table
  const set = table.setFilter

  if (error && !data) return <LoadError error={error} />
  if (!data) return <Loading />
  if (id) return <TripDetail tripId={id} data={data} onBack={() => router.push("/ops/trips")} />

  const rows = data.trips.filter(archived.visible).filter((trip) => {
    const rider = data.riders.find((item) => item.id === trip.riderId)
    const driver = data.drivers.find((item) => item.id === trip.driverId)
    const car = data.cars.find((item) => item.id === trip.carId)
    return (
      (!filters.day || tripDay(trip) === filters.day) &&
      (!filters.status || trip.status === filters.status) &&
      (!filters.type || trip.type === filters.type) &&
      (!filters.firm || trip.firmId === filters.firm) &&
      (!filters.company || trip.companyId === filters.company) &&
      matches(filters.query, trip.id, rider?.name, rider?.phone, driver?.name, car?.plate, trip.receiptNo, tripPlaceLabel(trip, "pickup"), tripPlaceLabel(trip, "dropoff"))
    )
  })
  const total = rows.reduce((sum, trip) => sum + trip.fare, 0)
  const view = table.view(rows)
  const csv = (list: Trip[]) => {
    const csvTable = tripsCsv(list, data)
    downloadCsv(`flyt-trips-${filters.day || kigaliDay()}.csv`, csvTable.header, csvTable.rows)
  }

  return (
    <>
      <PageHeader
        title={t("ops.trips.title")}
        detail={t("ops.trips.count", { count: rows.length, total: formatMoney(total) })}
        action={
          <Button
            variant="outline"
            className="min-h-11"
            disabled={!rows.length}
            onClick={() => csv(view.sorted)}
          >
            <Download className="size-4" aria-hidden /> {t("csv.download")}
          </Button>
        }
      />
      <EbmAlert trips={data.trips} onOpen={(tripId) => router.push(`/ops/trips?id=${tripId}`)} />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <SavedFilters table={table} />
        {archived.toggle}
      </div>
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Field id="trip-search" label={t("ops.trips.search")} className="lg:col-span-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input id="trip-search" type="search" className="pl-9" placeholder={t("ops.trips.searchHint")} value={filters.query} onChange={set("query")} />
          </div>
        </Field>
        <Field id="trip-day" label={t("ops.trips.date")}>
          <DayInput id="trip-day" value={filters.day} onChange={set("day")} />
        </Field>
        <Field id="trip-status" label={t("ops.trips.status")}>
          <Select id="trip-status" value={filters.status} onChange={set("status")}>
            <option value="">{t("ops.all")}</option>
            {statuses.map((status) => (
              <option key={status} value={status}>
                {t(`status.${status}` as TranslationKey)}
                {status.startsWith("cancelled") ? ` (${t(status === "cancelled_by_rider" ? "ops.trips.byRider" : "ops.trips.byDriver")})` : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="trip-type" label={t("ops.trips.type")}>
          <Select id="trip-type" value={filters.type} onChange={set("type")}>
            <option value="">{t("ops.all")}</option>
            {types.map((type) => (
              <option key={type} value={type}>
                {t(`tripType.${type}` as TranslationKey)}
              </option>
            ))}
          </Select>
        </Field>
        {isPlatform && (
          <Field id="trip-firm" label={t("ops.trips.firm")}>
            <Select id="trip-firm" value={filters.firm} onChange={set("firm")}>
              <option value="">{t("ops.all")}</option>
              {data.firms.map((firm) => (
                <option key={firm.id} value={firm.id}>
                  {firm.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field id="trip-company" label={t("ops.trips.company")}>
          <Select id="trip-company" value={filters.company} onChange={set("company")}>
            <option value="">{t("ops.all")}</option>
            {data.companies.map((company) => (
              <option key={company.id} value={company.id}>
                {company.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Table>
        <THead>
          <tr>
            <SelectAllTh ids={view.pageRows.map((trip) => trip.id)} selected={table.selected} onChange={table.setMany} />
            <SortTh table={table} column="trip">{t("ops.trips.trip")}</SortTh>
            <SortTh table={table} column="when">{t("ops.trips.when")}</SortTh>
            <SortTh table={table} column="route">{t("ops.trips.route")}</SortTh>
            <SortTh table={table} column="rider">{t("ops.trips.rider")}</SortTh>
            <SortTh table={table} column="driver">{t("ops.trips.driver")}</SortTh>
            <SortTh table={table} column="status">{t("ops.trips.status")}</SortTh>
            <SortTh table={table} column="fare" className="text-right">{t("ops.trips.fare")}</SortTh>
          </tr>
        </THead>
        <TBody>
          {view.pageRows.map((trip) => (
            <Tr key={trip.id} className="cursor-pointer" onClick={() => router.push(`/ops/trips?id=${trip.id}`)}>
              <SelectCell checked={table.selected.has(trip.id)} label={t("table.selectRow", { name: trip.id })} onChange={() => table.toggle(trip.id)} />
              <Td>
                <button className="-my-3 whitespace-nowrap py-3 font-semibold hover:underline" onClick={() => router.push(`/ops/trips?id=${trip.id}`)}>
                  {trip.id}
                </button>
                <span className="block text-xs text-muted-foreground">{t(`tripType.${trip.type}` as TranslationKey)}</span>
              </Td>
              <Td className="whitespace-nowrap">{formatDate(trip.scheduledFor ?? trip.createdAt)}</Td>
              <Td>
                {tripPlaceLabel(trip, "pickup")} → {tripPlaceLabel(trip, "dropoff")}
              </Td>
              <Td>{data.riders.find((item) => item.id === trip.riderId)?.name}</Td>
              <Td>{data.drivers.find((item) => item.id === trip.driverId)?.name ?? "—"}</Td>
              <Td>
                <span className="flex flex-wrap gap-1">
                  <StatusBadge status={trip.status} />
                  <PausedBadge trip={trip} />
                  {trip.voidedAt && <Badge variant="destructive">{t("admin.voidBadge")}</Badge>}
                  <ArchivedBadge at={trip.archivedAt} />
                </span>
              </Td>
              <Td className="text-right font-semibold tabular-nums">{formatMoney(trip.fare)}</Td>
            </Tr>
          ))}
          {!rows.length && (
            <tr>
              <Td colSpan={8} className="py-8 text-center text-muted-foreground">
                {t("ops.trips.none")}
              </Td>
            </tr>
          )}
        </TBody>
      </Table>
      <Pager page={view.page} pageCount={view.pageCount} total={view.total} onPage={table.setPage} />
      <BulkBar count={view.picked.length} onClear={table.clearSelection}>
        <Button variant="outline" className="min-h-11" onClick={() => csv(view.picked)}>
          <Download className="size-4" aria-hidden /> {t("table.csvSelected")}
        </Button>
        {/* Only cancelled trips with no receipt can be archived; money trips never. */}
        <BulkArchive kind="trip" rows={view.picked.filter((trip) => ["cancelled_by_rider", "cancelled_by_driver", "no_driver_found"].includes(trip.status) && !trip.receiptNo)} onDone={table.clearSelection} />
      </BulkBar>
    </>
  )
}

/** Step 9: the Ops flag for voided trips that had a receipt: an EBM credit note is needed. */
export function EbmAlert({ trips, onOpen }: { trips: Trip[]; onOpen: (tripId: string) => void }) {
  const t = useT()
  const waiting = trips.filter((trip) => trip.ebmCreditNoteNeeded)
  if (!waiting.length) return null
  return (
    <div role="alert" data-testid="ebm-alert" className="mb-4 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
      <p className="font-semibold text-destructive">{t("admin.ebmAlert", { count: waiting.length })}</p>
      <p className="mt-1 text-muted-foreground">{t("admin.ebmAlertDetail")}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {waiting.map((trip) => (
          <Button key={trip.id} variant="outline" className="min-h-11" onClick={() => onOpen(trip.id)}>
            {trip.id} · {trip.receiptNo}
          </Button>
        ))}
      </div>
    </div>
  )
}

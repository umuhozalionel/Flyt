"use client"

import { ArrowLeft, Download, Search } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { TripCard } from "@/components/shared/trip-card"
import { Button } from "@/components/ui/button"
import { Field, Input, Select } from "@/components/ui/input"
import { Table, TBody, Td, THead, Tr } from "@/components/ui/table"
import { downloadCsv } from "@/lib/csv"
import { riderForDriver } from "@/lib/driver"
import { ridersCsv } from "@/lib/exports"
import { formatDay, formatMoney, formatPhone } from "@/lib/format"
import { useT } from "@/lib/i18n"
import type { Rider, Trip } from "@/lib/types"
import { useOps } from "./ops-context"
import { useOpsData, type OpsData } from "./ops-data"
import { Card, Facts, LoadError, Loading, matches, PageHeader, PlatformOnly } from "./ops-ui"
import { BulkBar, Pager, SavedFilters, SelectAllTh, SelectCell, SortTh, useTable } from "./table-tools"

function riderStats(rider: Rider, trips: Trip[]) {
  const own = trips.filter((trip) => trip.riderId === rider.id)
  const done = own.filter((trip) => trip.status === "completed")
  // The rating drivers gave this rider, averaged over completed trips (the same figure drivers see).
  const rating = own[0] ? riderForDriver(own[0], rider, own).rating : undefined
  return { trips: own, completed: done.length, spent: done.reduce((sum, trip) => sum + trip.fare, 0), rating, last: own[0] }
}

export function RidersScreen() {
  const t = useT()
  const router = useRouter()
  const id = useSearchParams().get("id")
  const { isPlatform } = useOps()
  const { data, error } = useOpsData()
  const companyName = (companyId?: string) => data?.companies.find((company) => company.id === companyId)?.name
  const table = useTable<Rider, { query: string; company: string }>({
    id: "riders",
    getId: (rider) => rider.id,
    sorters: {
      name: (rider) => rider.name,
      company: (rider) => companyName(rider.companyId),
      trips: (rider) => data?.trips.filter((trip) => trip.riderId === rider.id).length ?? 0,
      rating: (rider) => (data ? riderStats(rider, data.trips).rating : undefined),
      last: (rider) => (data ? riderStats(rider, data.trips).last?.createdAt : undefined),
    },
    defaultFilters: { query: "", company: "" },
  })
  if (!isPlatform) return <PlatformOnly />
  if (error && !data) return <LoadError error={error} />
  if (!data) return <Loading />
  if (id) return <RiderDetail riderId={id} data={data} onBack={() => router.push("/ops/riders")} />
  const { filters } = table
  const rows = data.riders.filter(
    (rider) =>
      (!filters.company || (filters.company === "none" ? !rider.companyId : rider.companyId === filters.company)) &&
      matches(filters.query, rider.name, rider.phone, companyName(rider.companyId)),
  )
  const view = table.view(rows)
  const csv = (list: Rider[]) => {
    const csvTable = ridersCsv(list, { companies: data.companies, trips: data.trips })
    downloadCsv("flyt-riders.csv", csvTable.header, csvTable.rows)
  }

  return (
    <>
      <PageHeader title={t("ops.riders.title")} detail={t("ops.riders.detail", { count: data.riders.length })} />
      <SavedFilters table={table} />
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field id="rider-search" label={t("table.search")} className="lg:col-span-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input id="rider-search" type="search" placeholder={t("ops.riders.search")} className="pl-9" value={filters.query} onChange={table.setFilter("query")} />
          </div>
        </Field>
        <Field id="rider-company" label={t("ops.riders.company")}>
          <Select id="rider-company" value={filters.company} onChange={table.setFilter("company")}>
            <option value="">{t("ops.all")}</option>
            <option value="none">{t("ops.riders.noCompany")}</option>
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
            <SelectAllTh ids={view.pageRows.map((rider) => rider.id)} selected={table.selected} onChange={table.setMany} />
            <SortTh table={table} column="name">{t("ops.riders.name")}</SortTh>
            <SortTh table={table} column="company">{t("ops.riders.company")}</SortTh>
            <SortTh table={table} column="trips" className="text-right">{t("ops.riders.trips")}</SortTh>
            <SortTh table={table} column="rating" className="text-right">{t("ops.riders.rating")}</SortTh>
            <SortTh table={table} column="last">{t("ops.riders.lastTrip")}</SortTh>
          </tr>
        </THead>
        <TBody>
          {view.pageRows.map((rider) => {
            const stats = riderStats(rider, data.trips)
            return (
              <Tr key={rider.id}>
                <SelectCell checked={table.selected.has(rider.id)} label={t("table.selectRow", { name: rider.name })} onChange={() => table.toggle(rider.id)} />
                <Td>
                  <Link href={`/ops/riders?id=${rider.id}`} className="font-semibold hover:underline py-3 -my-3">
                    {rider.name}
                  </Link>
                  <span className="block text-xs text-muted-foreground">{formatPhone(rider.phone)}</span>
                </Td>
                <Td>{companyName(rider.companyId) ?? "—"}</Td>
                <Td className="text-right tabular-nums">{t("ops.riders.tripsDetail", { total: stats.trips.length, completed: stats.completed })}</Td>
                <Td className="text-right tabular-nums">{stats.rating != null ? `★ ${stats.rating.toFixed(1)}` : "—"}</Td>
                <Td>{stats.last ? formatDay(stats.last.createdAt) : "—"}</Td>
              </Tr>
            )
          })}
          {!rows.length && (
            <tr>
              <Td colSpan={6} className="py-8 text-center text-muted-foreground">
                {t("table.none")}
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
      </BulkBar>
    </>
  )
}

function RiderDetail({ riderId, data, onBack }: { riderId: string; data: OpsData; onBack: () => void }) {
  const t = useT()
  const router = useRouter()
  const rider = data.riders.find((item) => item.id === riderId)
  const back = (
    <Button variant="outline" className="min-h-11" onClick={onBack}>
      <ArrowLeft className="size-4" /> {t("ops.riders.back")}
    </Button>
  )
  if (!rider) return <PageHeader title={t("ops.notFound")} action={back} />
  const stats = riderStats(rider, data.trips)
  const company = data.companies.find((item) => item.id === rider.companyId)
  return (
    <>
      <PageHeader title={rider.name} detail={formatPhone(rider.phone)} action={back} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Card title={t("ops.riders.profile")}>
          <Facts
            rows={[
              [t("ops.riders.phone"), formatPhone(rider.phone)],
              [t("ops.riders.company"), company ? <Link key="co" href={`/ops/companies?id=${company.id}`} className="hover:underline py-3 -my-3">{company.name}</Link> : t("ops.riders.noCompany")],
              [t("ops.riders.joined"), formatDay(rider.createdAt)],
              [t("ops.riders.trips"), t("ops.riders.tripsDetail", { total: stats.trips.length, completed: stats.completed })],
              [t("ops.riders.spent"), formatMoney(stats.spent)],
              [t("ops.riders.rating"), stats.rating != null ? t("ops.riders.ratingDetail", { rating: stats.rating.toFixed(1) }) : t("ops.riders.noRating")],
              [t("ops.riders.contacts"), String(rider.emergencyContacts.length)],
            ]}
          />
        </Card>
        <Card title={t("ops.riders.tripList", { count: stats.trips.length })}>
          <div className="flex flex-col gap-2">
            {stats.trips.length ? stats.trips.map((trip) => <TripCard key={trip.id} trip={trip} onClick={() => router.push(`/ops/trips?id=${trip.id}`)} />) : <p className="text-sm text-muted-foreground">{t("ops.drivers.noTrips")}</p>}
          </div>
        </Card>
      </div>
    </>
  )
}

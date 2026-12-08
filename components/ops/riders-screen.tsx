"use client"

import { PhoneVerifiedBadge } from "@/components/shared/phone-change"
import { ArrowLeft, Download, Pencil, Search } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useState } from "react"
import { TripCard } from "@/components/shared/trip-card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Field, Input, Select } from "@/components/ui/input"
import { Table, TBody, Td, THead, Tr } from "@/components/ui/table"
import * as api from "@/lib/api"
import { downloadCsv } from "@/lib/csv"
import { riderForDriver } from "@/lib/driver"
import { ridersCsv } from "@/lib/exports"
import { formatDay, formatMoney, formatPhone } from "@/lib/format"
import { languages, useT } from "@/lib/i18n"
import type { Language, Rider, Trip } from "@/lib/types"
import { errorText, useOps } from "./ops-context"
import { useOpsData, type OpsData } from "./ops-data"
import { Card, Facts, LoadError, Loading, matches, PageHeader, PlatformOnly } from "./ops-ui"
import { ArchiveAction, ArchivedBadge, BulkArchive, BulkReasonAction, eachRecord, ReasonAction, ReasonField, useShowArchived } from "./record-actions"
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
  const { isPlatform, toast } = useOps()
  const { data, error } = useOpsData()
  const archived = useShowArchived("riders")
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
  const rows = data.riders.filter(archived.visible).filter(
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
      <div className="flex flex-wrap items-start justify-between gap-2">
        <SavedFilters table={table} />
        {archived.toggle}
      </div>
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
                  </Link>{" "}
                  <ArchivedBadge at={rider.archivedAt} />
                  {rider.suspendedAt && <Badge variant="destructive">{t("admin.suspendedBadge")}</Badge>}
                  <span className="block text-xs text-muted-foreground">{formatPhone(rider.phone)}</span>
                  {!rider.phoneVerified && <PhoneVerifiedBadge />}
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
        {(["suspend", "activate"] as const).map((action) => {
          const list = view.picked.filter((rider) => !rider.archivedAt && (action === "suspend" ? !rider.suspendedAt : !!rider.suspendedAt))
          if (!list.length) return null
          return (
            <BulkReasonAction
              key={action}
              label={t(action === "suspend" ? "admin.bulkSuspend" : "admin.bulkActivate", { count: list.length })}
              title={t(action === "suspend" ? "admin.bulkSuspendTitle" : "admin.bulkActivateTitle", { count: list.length })}
              destructive={action === "suspend"}
              run={async (reason) => {
                const failed = await eachRecord(list, (rider) => api.setCustomerSuspended(rider.id, action === "suspend", reason))
                toast(failed ? t("admin.bulkSomeFailed", { done: list.length - failed.count, failed: failed.count, why: failed.message }) : t("admin.bulkDone", { count: list.length }))
                table.clearSelection()
              }}
            />
          )
        })}
        <BulkArchive kind="customer" rows={view.picked} onDone={table.clearSelection} />
      </BulkBar>
    </>
  )
}

function RiderDetail({ riderId, data, onBack }: { riderId: string; data: OpsData; onBack: () => void }) {
  const t = useT()
  const router = useRouter()
  const { toast } = useOps()
  const [editing, setEditing] = useState(false)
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
      <PageHeader
        title={rider.name}
        detail={rider.archivedAt ? `${t("admin.archivedBadge")}: ${rider.archiveReason ?? ""}` : formatPhone(rider.phone)}
        action={
          <div className="flex flex-wrap gap-2">
            {!rider.archivedAt && (
              <Button variant="outline" className="min-h-11" data-testid="customer-edit" onClick={() => setEditing(true)}>
                <Pencil className="size-4" aria-hidden /> {t("admin.customer.edit")}
              </Button>
            )}
            {!rider.archivedAt &&
              (rider.suspendedAt ? (
                <ReasonAction label={t("admin.activate")} title={t("admin.activateTitle", { name: rider.name })} detail={t("admin.customer.activateDetail")} testId="customer-activate" run={async (reason) => { await api.setCustomerSuspended(rider.id, false, reason); toast(t("edit.saved", { name: rider.name })) }} />
              ) : (
                <ReasonAction label={t("admin.suspend")} title={t("admin.suspendTitle", { name: rider.name })} detail={t("admin.customer.suspendDetail")} destructive testId="customer-suspend" run={async (reason) => { await api.setCustomerSuspended(rider.id, true, reason); toast(t("edit.saved", { name: rider.name })) }} />
              ))}
            {company && (
              <ReasonAction label={t("admin.customer.unlink")} title={t("admin.customer.unlinkTitle", { name: rider.name, company: company.name })} detail={t("admin.customer.unlinkDetail")} testId="customer-unlink" run={async (reason) => { await api.unlinkCustomerCompany(rider.id, reason); toast(t("edit.saved", { name: rider.name })) }} />
            )}
            <ArchiveAction kind="customer" id={rider.id} name={rider.name} archivedAt={rider.archivedAt} />
            {back}
          </div>
        }
      />
      {editing && <EditCustomerDialog rider={rider} onClose={() => setEditing(false)} />}
      {rider.suspendedAt && (
        <p role="status" className="mb-4 rounded-xl bg-destructive/10 p-3 text-sm text-destructive">
          {t("admin.customer.suspended", { reason: rider.suspendReason ?? "" })}
        </p>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Card title={t("ops.riders.profile")}>
          <Facts
            rows={[
              [t("ops.riders.phone"), <span key="ph" className="inline-flex flex-wrap items-center gap-2">{formatPhone(rider.phone)} <PhoneVerifiedBadge verified={rider.phoneVerified} at={rider.phoneVerifiedAt} /></span>],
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

/** Platform admins edit a customer's name, phone and language (email is theirs to change). */
function EditCustomerDialog({ rider, onClose }: { rider: Rider; onClose: () => void }) {
  const t = useT()
  const { toast } = useOps()
  const [name, setName] = useState(rider.name)
  const [phone, setPhone] = useState(rider.phone ?? "")
  const [language, setLanguage] = useState<Language>(rider.language)
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  return (
    <Dialog title={t("admin.customer.editTitle", { name: rider.name })} onClose={onClose} closeLabel={t("common.close")}>
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          setBusy(true)
          api
            .opsUpdateCustomer(rider.id, { name, phone, language }, reason)
            .then((saved) => {
              toast(t("edit.saved", { name: saved.name }))
              onClose()
            })
            .catch((caught) => {
              toast(errorText(caught, t("ops.actionFailed")))
              setBusy(false)
            })
        }}
      >
        <Field id="customer-name" label={t("ops.riders.name")}>
          <Input id="customer-name" required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field id="customer-phone" label={t("ops.riders.phone")}>
          <Input id="customer-phone" type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} />
        </Field>
        <Field id="customer-language" label={t("driver.profile.language")}>
          <Select id="customer-language" value={language} onChange={(event) => setLanguage(event.target.value as Language)}>
            {languages.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </Select>
        </Field>
        <ReasonField value={reason} onChange={setReason} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t("ops.form.cancel")}
          </Button>
          <Button type="submit" className="min-h-11" disabled={busy}>
            {busy ? t("common.saving") : t("ops.firms.save")}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

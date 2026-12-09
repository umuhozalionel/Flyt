"use client"

import { DayInput } from "@/components/ui/day-input"
import { ArrowLeft, Download, Pencil, Plus, Search } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useState } from "react"
import { StatusBadge } from "@/components/shared/status-badge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Field, Input, Select } from "@/components/ui/input"
import { Table, TBody, Td, THead, Tr } from "@/components/ui/table"
import * as api from "@/lib/api"
import { defaultPlatformFee, platformFeeChoices } from "@/lib/config"
import { downloadCsv } from "@/lib/csv"
import { EXPIRY_WARNING_DAYS } from "@/lib/documents"
import { firmsCsv } from "@/lib/exports"
import { formatCalendarDay, formatMoney } from "@/lib/format"
import { useT, type TranslationKey } from "@/lib/i18n"
import { feesOwed, worstDocumentStatus } from "@/lib/ops"
import { daysBetween, kigaliDay } from "@/lib/time"
import type { Firm, FirmStatus, FirmType, PlatformFeePercent } from "@/lib/types"
import { errorText, useOps } from "./ops-context"
import { useOpsData, type OpsData } from "./ops-data"
import { Card, Facts, LoadError, Loading, matches, PageHeader } from "./ops-ui"
import { ArchiveAction, ArchivedBadge, BulkArchive, BulkReasonAction, eachRecord, ReasonAction, ReasonField, useShowArchived, withReason } from "./record-actions"
import { BulkBar, Pager, SavedFilters, SelectAllTh, SelectCell, SortTh, useTable } from "./table-tools"

function LicenceExpiry({ day }: { day: string }) {
  const t = useT()
  const left = daysBetween(kigaliDay(), day)
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {formatCalendarDay(day)}
      {left < 0 ? <Badge variant="destructive">{t("status.expired")}</Badge> : left <= EXPIRY_WARNING_DAYS ? <Badge variant="outline">{t("ops.alerts.expiresIn", { days: left })}</Badge> : null}
    </span>
  )
}

export function FirmsScreen() {
  const t = useT()
  const router = useRouter()
  const id = useSearchParams().get("id")
  const { isPlatform } = useOps()
  const { data, error } = useOpsData()
  const [adding, setAdding] = useState(false)
  const archived = useShowArchived("firms")
  const table = useTable<Firm, { query: string; status: string; type: string }>({
    id: "firms",
    getId: (firm) => firm.id,
    sorters: {
      name: (firm) => firm.name,
      licence: (firm) => firm.ruraLicenceNo,
      expiry: (firm) => firm.licenceExpiry,
      status: (firm) => firm.status,
      fee: (firm) => firm.feePercent,
      fleet: (firm) => data?.cars.filter((car) => car.firmId === firm.id).length ?? 0,
      owed: (firm) => (data ? feesOwed(firm, data.trips, data.feeInvoices).total : 0),
    },
    defaultFilters: { query: "", status: "", type: "" },
  })
  if (error && !data) return <LoadError error={error} />
  if (!data) return <Loading />
  if (id) return <FirmDetail firmId={id} data={data} onBack={() => router.push("/ops/firms")} />
  const { filters } = table
  const rows = data.firms.filter(archived.visible).filter(
    (firm) => (!filters.status || firm.status === filters.status) && (!filters.type || firm.type === filters.type) && matches(filters.query, firm.name, firm.ruraLicenceNo, firm.tin),
  )
  const view = table.view(rows)
  const csv = (list: Firm[]) => {
    const csvTable = firmsCsv(list)
    downloadCsv("flyt-firms.csv", csvTable.header, csvTable.rows)
  }

  return (
    <>
      <PageHeader
        title={t("ops.firms.title")}
        detail={t("ops.firms.detail")}
        action={
          isPlatform && (
            <Button className="min-h-11" onClick={() => setAdding(true)}>
              <Plus className="size-4" /> {t("ops.firms.add")}
            </Button>
          )
        }
      />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <SavedFilters table={table} />
        {archived.toggle}
      </div>
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field id="firm-search" label={t("table.search")} className="lg:col-span-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input id="firm-search" type="search" placeholder={t("table.firmSearch")} className="pl-9" value={filters.query} onChange={table.setFilter("query")} />
          </div>
        </Field>
        <Field id="firm-status" label={t("ops.firms.status")}>
          <Select id="firm-status" value={filters.status} onChange={table.setFilter("status")}>
            <option value="">{t("ops.all")}</option>
            {(["active", "pending_licence", "suspended"] as const).map((status) => (
              <option key={status} value={status}>
                {t(`ops.firmStatus.${status}` as TranslationKey)}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="firm-type" label={t("table.firmType")}>
          <Select id="firm-type" value={filters.type} onChange={table.setFilter("type")}>
            <option value="">{t("ops.all")}</option>
            {(["taxi", "rental"] as const).map((type) => (
              <option key={type} value={type}>
                {t(`ops.firmType.${type}` as TranslationKey)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Table>
        <THead>
          <tr>
            <SelectAllTh ids={view.pageRows.map((firm) => firm.id)} selected={table.selected} onChange={table.setMany} />
            <SortTh table={table} column="name">{t("ops.firms.name")}</SortTh>
            <SortTh table={table} column="licence">{t("ops.firms.licence")}</SortTh>
            <SortTh table={table} column="expiry">{t("ops.firms.expiry")}</SortTh>
            <SortTh table={table} column="status">{t("ops.firms.status")}</SortTh>
            <SortTh table={table} column="fee" className="text-right">{t("ops.firms.fee")}</SortTh>
            <SortTh table={table} column="fleet" className="text-right">{t("ops.firms.fleet")}</SortTh>
            <SortTh table={table} column="owed" className="text-right">{t("ops.firms.owed")}</SortTh>
          </tr>
        </THead>
        <TBody>
          {view.pageRows.map((firm) => (
            <Tr key={firm.id}>
              <SelectCell checked={table.selected.has(firm.id)} label={t("table.selectRow", { name: firm.name })} onChange={() => table.toggle(firm.id)} />
              <Td>
                <Link href={`/ops/firms?id=${firm.id}`} className="font-semibold hover:underline py-3 -my-3">
                  {firm.name}
                </Link>{" "}
                <ArchivedBadge at={firm.archivedAt} />
                <span className="block text-xs text-muted-foreground">{t(`ops.firmType.${firm.type}` as TranslationKey)}</span>
              </Td>
              <Td className="whitespace-nowrap">{firm.ruraLicenceNo}</Td>
              <Td className="whitespace-nowrap">
                <LicenceExpiry day={firm.licenceExpiry} />
              </Td>
              <Td>
                <FirmStatusBadge status={firm.status} />
              </Td>
              <Td className="text-right tabular-nums">{firm.feePercent}%</Td>
              <Td className="text-right tabular-nums">{t("ops.firms.fleetCount", { cars: data.cars.filter((car) => car.firmId === firm.id).length, drivers: data.drivers.filter((driver) => driver.firmId === firm.id).length })}</Td>
              <Td className="text-right font-semibold tabular-nums">{formatMoney(feesOwed(firm, data.trips, data.feeInvoices).total)}</Td>
            </Tr>
          ))}
          {!rows.length && (
            <tr>
              <Td colSpan={8} className="py-8 text-center text-muted-foreground">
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
        <FirmBulkStatus firms={view.picked} onDone={table.clearSelection} />
        <BulkArchive kind="firm" rows={view.picked} onDone={table.clearSelection} />
      </BulkBar>
      {adding && <FirmDialog onClose={() => setAdding(false)} onSaved={(firm) => router.push(`/ops/firms?id=${firm.id}`)} />}
    </>
  )
}

/** Bulk suspend or activate, one reason for all. */
function FirmBulkStatus({ firms, onDone }: { firms: Firm[]; onDone: () => void }) {
  const t = useT()
  const { toast } = useOps()
  const run = (status: FirmStatus, list: Firm[]) => async (reason: string) => {
    const failed = await eachRecord(list, (firm) => withReason(reason, () => api.updateFirm(firm.id, { status })))
    toast(failed ? t("admin.bulkSomeFailed", { done: list.length - failed.count, failed: failed.count, why: failed.message }) : t("admin.bulkDone", { count: list.length }))
    onDone()
  }
  const toSuspend = firms.filter((firm) => firm.status !== "suspended" && !firm.archivedAt)
  const toActivate = firms.filter((firm) => firm.status !== "active" && !firm.archivedAt)
  return (
    <>
      {toSuspend.length > 0 && <BulkReasonAction label={t("admin.bulkSuspend", { count: toSuspend.length })} title={t("admin.bulkSuspendTitle", { count: toSuspend.length })} destructive run={run("suspended", toSuspend)} />}
      {toActivate.length > 0 && <BulkReasonAction label={t("admin.bulkActivate", { count: toActivate.length })} title={t("admin.bulkActivateTitle", { count: toActivate.length })} run={run("active", toActivate)} />}
    </>
  )
}

export function FirmStatusBadge({ status }: { status: FirmStatus }) {
  const t = useT()
  return <Badge variant={status === "active" ? "secondary" : status === "suspended" ? "destructive" : "outline"}>{t(`ops.firmStatus.${status}` as TranslationKey)}</Badge>
}

function FirmDetail({ firmId, data, onBack }: { firmId: string; data: OpsData; onBack: () => void }) {
  const t = useT()
  const { isPlatform, toast } = useOps()
  const [editing, setEditing] = useState(false)
  const firm = data.firms.find((item) => item.id === firmId)
  const back = (
    <Button variant="outline" className="min-h-11" onClick={onBack}>
      <ArrowLeft className="size-4" /> {t("ops.firms.back")}
    </Button>
  )
  if (!firm) return <PageHeader title={t("ops.notFound")} action={back} />
  const cars = data.cars.filter((car) => car.firmId === firm.id)
  const drivers = data.drivers.filter((driver) => driver.firmId === firm.id)
  const trips = data.trips.filter((trip) => trip.firmId === firm.id)
  const completed = trips.filter((trip) => trip.status === "completed")
  const owed = feesOwed(firm, data.trips, data.feeInvoices)
  return (
    <>
      <PageHeader
        title={firm.name}
        detail={firm.archivedAt ? `${t("admin.archivedBadge")}: ${firm.archiveReason ?? ""}` : t(`ops.firmType.${firm.type}` as TranslationKey)}
        action={
          <div className="flex flex-wrap gap-2">
            {isPlatform && (
              <Button className="min-h-11" onClick={() => setEditing(true)}>
                <Pencil className="size-4" aria-hidden /> {t("edit.firm")}
              </Button>
            )}
            {!firm.archivedAt &&
              (firm.status === "suspended" ? (
                <ReasonAction label={t("admin.activate")} title={t("admin.activateTitle", { name: firm.name })} testId="firm-activate" run={async (reason) => { await withReason(reason, () => api.updateFirm(firm.id, { status: "active" })); toast(t("edit.saved", { name: firm.name })) }} />
              ) : (
                <ReasonAction label={t("admin.suspend")} title={t("admin.suspendTitle", { name: firm.name })} destructive testId="firm-suspend" run={async (reason) => { await withReason(reason, () => api.updateFirm(firm.id, { status: "suspended" })); toast(t("edit.saved", { name: firm.name })) }} />
              ))}
            {firm.type !== "flyt_direct" && <ArchiveAction kind="firm" id={firm.id} name={firm.name} archivedAt={firm.archivedAt} />}
            {back}
          </div>
        }
      />
      {editing && <FirmDialog firm={firm} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={t("ops.firms.licenceCard")} action={<FirmStatusBadge status={firm.status} />}>
          <Facts
            rows={[
              [t("ops.firms.licence"), firm.ruraLicenceNo],
              [t("ops.firms.expiry"), <LicenceExpiry key="exp" day={firm.licenceExpiry} />],
              [t("ops.firms.tin"), firm.tin],
              [t("payment.momo"), <span key="momo" className="font-mono">{firm.momoMerchantCode}</span>],
              [t("payment.airtel"), <span key="airtel" className="font-mono">{firm.airtelMerchantCode}</span>],
              [t("ops.firms.fee"), t("ops.firms.feeDetail", { percent: firm.feePercent })],
              [t("ops.firms.hourly"), firm.hourlyRate != null ? formatMoney(firm.hourlyRate) : t("ops.firms.noRate")],
              [t("ops.firms.daily"), firm.dailyRate != null ? formatMoney(firm.dailyRate) : t("ops.firms.noRate")],
            ]}
          />
        </Card>
        <Card title={t("ops.firms.money")}>
          <Facts
            rows={[
              [t("ops.firms.trips"), t("ops.firms.tripsDetail", { total: trips.length, completed: completed.length })],
              [t("ops.firms.fares"), formatMoney(completed.reduce((sum, trip) => sum + trip.fare, 0))],
              [t("ops.firms.feesInvoiced"), formatMoney(owed.invoiced)],
              [t("ops.firms.feesThisMonth"), formatMoney(owed.thisMonth)],
              [t("ops.firms.owed"), <strong key="owed">{formatMoney(owed.total)}</strong>],
            ]}
          />
        </Card>
        <Card title={t("ops.firms.cars", { count: cars.length })}>
          {cars.length ? (
            <ul className="divide-y text-sm">
              {cars.map((car) => (
                <li key={car.id} className="flex items-center gap-2 py-2">
                  <Link href={`/ops/cars?id=${car.id}`} className="font-medium hover:underline py-3 -my-3">
                    {car.plate}
                  </Link>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {car.make} {car.model}
                  </span>
                  <StatusBadge status={worstDocumentStatus(car.documents)} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t("ops.firms.noCars")}</p>
          )}
        </Card>
        <Card title={t("ops.firms.drivers", { count: drivers.length })}>
          {drivers.length ? (
            <ul className="divide-y text-sm">
              {drivers.map((driver) => (
                <li key={driver.id} className="flex items-center gap-2 py-2">
                  <Link href={`/ops/drivers?id=${driver.id}`} className="font-medium hover:underline py-3 -my-3">
                    {driver.name}
                  </Link>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{t(`ops.presence.${driver.status}` as TranslationKey)}</span>
                  <StatusBadge status={worstDocumentStatus(driver.documents)} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t("ops.firms.noDrivers")}</p>
          )}
        </Card>
      </div>
    </>
  )
}

const optionalRwf = (value: string) => (value.trim() ? Number(value) : undefined)

/** Add a firm, or (with firm) edit every detail including its status. */
function FirmDialog({ firm: editing, onClose, onSaved }: { firm?: Firm; onClose: () => void; onSaved: (firm: Firm) => void }) {
  const t = useT()
  const { toast } = useOps()
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({
    name: editing?.name ?? "",
    type: editing?.type ?? ("taxi" as FirmType),
    ruraLicenceNo: editing?.ruraLicenceNo ?? "",
    licenceExpiry: editing?.licenceExpiry ?? "",
    tin: editing?.tin ?? "",
    momoMerchantCode: editing?.momoMerchantCode ?? "",
    airtelMerchantCode: editing?.airtelMerchantCode ?? "",
    feePercent: String(editing?.feePercent ?? defaultPlatformFee),
    hourlyRate: editing?.hourlyRate?.toString() ?? "",
    dailyRate: editing?.dailyRate?.toString() ?? "",
    status: editing?.status ?? ("pending_licence" as FirmStatus),
  })
  const [reason, setReason] = useState("")
  const feeChanged = !!editing && Number(form.feePercent) !== editing.feePercent
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value }))

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      const details = {
        name: form.name,
        type: form.type,
        ruraLicenceNo: form.ruraLicenceNo,
        licenceExpiry: form.licenceExpiry,
        tin: form.tin,
        momoMerchantCode: form.momoMerchantCode,
        airtelMerchantCode: form.airtelMerchantCode,
        feePercent: Number(form.feePercent) as PlatformFeePercent,
        status: form.status,
      }
      if (feeChanged && !reason.trim()) throw new Error(t("admin.feeReasonNeeded"))
      const firm = editing
        ? await withReason(reason, () => api.updateFirm(editing.id, { ...details, hourlyRate: optionalRwf(form.hourlyRate) ?? null, dailyRate: optionalRwf(form.dailyRate) ?? null }))
        : await api.addFirm({ ...details, hourlyRate: optionalRwf(form.hourlyRate), dailyRate: optionalRwf(form.dailyRate) })
      toast(editing ? t("edit.saved", { name: firm.name }) : t("ops.firms.added", { name: firm.name }))
      onSaved(firm)
    } catch (caught) {
      toast(errorText(caught, t("ops.actionFailed")))
      setBusy(false)
    }
  }

  return (
    <Dialog title={editing ? t("edit.firmTitle", { name: editing.name }) : t("ops.firms.add")} description={editing ? t("edit.firmDetail") : t("ops.firms.addDetail")} onClose={onClose} closeLabel={t("common.close")} wide>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void submit(event)}>
        <Field id="firm-name" label={t("ops.firms.name")} className="sm:col-span-2">
          <Input id="firm-name" required value={form.name} onChange={set("name")} />
        </Field>
        <Field id="firm-type" label={t("ops.firms.type")}>
          <Select id="firm-type" value={form.type} onChange={set("type")}>
            <option value="taxi">{t("ops.firmType.taxi")}</option>
            <option value="rental">{t("ops.firmType.rental")}</option>
          </Select>
        </Field>
        <Field id="firm-status" label={t("ops.firms.status")}>
          <Select id="firm-status" value={form.status} onChange={set("status")}>
            {((editing ? ["pending_licence", "active", "suspended"] : ["pending_licence", "active"]) as FirmStatus[]).map((status) => (
              <option key={status} value={status}>
                {t(`ops.firmStatus.${status}` as TranslationKey)}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="firm-licence" label={t("ops.firms.licence")}>
          <Input id="firm-licence" required placeholder="RURA/TX/2026/0000" value={form.ruraLicenceNo} onChange={set("ruraLicenceNo")} />
        </Field>
        <Field id="firm-expiry" label={t("ops.firms.expiry")}>
          <DayInput id="firm-expiry" required value={form.licenceExpiry} onChange={set("licenceExpiry")} />
        </Field>
        <Field id="firm-tin" label={t("ops.firms.tin")} hint={t("ops.firms.tinHint")}>
          <Input id="firm-tin" required inputMode="numeric" value={form.tin} onChange={set("tin")} />
        </Field>
        <Field id="firm-fee" label={t("ops.firms.fee")}>
          <Select id="firm-fee" value={form.feePercent} onChange={set("feePercent")}>
            {platformFeeChoices.map((fee) => (
              <option key={fee} value={fee}>
                {fee}%
              </option>
            ))}
          </Select>
        </Field>
        <Field id="firm-momo" label={t("ops.firms.momoCode")}>
          <Input id="firm-momo" required value={form.momoMerchantCode} onChange={set("momoMerchantCode")} />
        </Field>
        <Field id="firm-airtel" label={t("ops.firms.airtelCode")}>
          <Input id="firm-airtel" required value={form.airtelMerchantCode} onChange={set("airtelMerchantCode")} />
        </Field>
        <Field id="firm-hourly" label={t("ops.firms.hourly")} hint={t("ops.firms.rateHint")}>
          <Input id="firm-hourly" type="number" min={1} step={1} inputMode="numeric" value={form.hourlyRate} onChange={set("hourlyRate")} />
        </Field>
        <Field id="firm-daily" label={t("ops.firms.daily")} hint={t("ops.firms.rateHint")}>
          <Input id="firm-daily" type="number" min={1} step={1} inputMode="numeric" value={form.dailyRate} onChange={set("dailyRate")} />
        </Field>
        {editing && <ReasonField value={reason} onChange={setReason} required={feeChanged} />}
        <div className="flex justify-end gap-2 sm:col-span-2">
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

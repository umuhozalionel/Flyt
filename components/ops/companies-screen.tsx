"use client"

import { ArrowLeft, Download, Eye, Pencil, Plus, Search } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useState } from "react"
import { TripCard } from "@/components/shared/trip-card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Field, Input, Select } from "@/components/ui/input"
import { Table, TBody, Td, Th, THead, Tr } from "@/components/ui/table"
import * as api from "@/lib/api"
import { companyMonth, companyStaff, companyTrips } from "@/lib/company"
import { startCompanyView } from "@/lib/company-view"
import { downloadCsv } from "@/lib/csv"
import { companiesCsv } from "@/lib/exports"
import { formatDay, formatMoney, formatMonth, formatPhone } from "@/lib/format"
import { BenefitList } from "@/components/company/benefits"
import { useLive } from "@/lib/use-live"
import { useT, type TranslationKey } from "@/lib/i18n"
import { placeName } from "@/lib/places"
import type { Company, CompanyStatus } from "@/lib/types"
import { errorText, useOps } from "./ops-context"
import { useOpsData, type OpsData } from "./ops-data"
import { InvoiceStatusBadge } from "./invoices-screen"
import { Card, Facts, LoadError, Loading, matches, PageHeader, PlatformOnly } from "./ops-ui"
import { ArchiveAction, ArchivedBadge, BulkArchive, ReasonAction, useShowArchived, withReason } from "./record-actions"
import { BulkBar, Pager, SavedFilters, SelectAllTh, SelectCell, SortTh, useTable } from "./table-tools"

export function CompanyStatusBadge({ status }: { status: CompanyStatus }) {
  const t = useT()
  return <Badge variant={status === "active" ? "secondary" : status === "rejected" || status === "suspended" ? "destructive" : "outline"}>{t(`ops.companyStatus.${status}` as TranslationKey)}</Badge>
}

/** Platform admins: open this company's /company dashboard read-only. The company portal logs the view. */
function ViewDashboardButton({ company, small }: { company: Company; small?: boolean }) {
  const t = useT()
  const router = useRouter()
  return (
    <Button
      variant="outline"
      size={small ? "sm" : undefined}
      className="min-h-11"
      onClick={() => {
        startCompanyView(company.id)
        router.push("/company")
      }}
      aria-label={small ? t("ops.companies.viewDashboardLabel", { name: company.name }) : undefined}
    >
      <Eye className="size-4" aria-hidden /> {t("ops.companies.viewDashboard")}
    </Button>
  )
}

export function CompaniesScreen() {
  const t = useT()
  const router = useRouter()
  const id = useSearchParams().get("id")
  const { isPlatform } = useOps()
  const { data, error } = useOpsData()
  const [adding, setAdding] = useState(false)
  const archived = useShowArchived("companies")
  const table = useTable<Company, { query: string; status: string }>({
    id: "companies",
    getId: (company) => company.id,
    sorters: {
      name: (company) => company.name,
      contact: (company) => company.contactName,
      staff: (company) => company.staffCount,
      trips: (company) => (data ? companyMonth(data.trips, company.id).trips : 0),
      spend: (company) => (data ? companyMonth(data.trips, company.id).spend : 0),
      status: (company) => company.status,
    },
    defaultFilters: { query: "", status: "" },
  })
  if (!isPlatform) return <PlatformOnly />
  if (error && !data) return <LoadError error={error} />
  if (!data) return <Loading />
  if (id) return <CompanyDetail companyId={id} data={data} onBack={() => router.push("/ops/companies")} />
  const { filters } = table
  const rows = data.companies.filter(archived.visible).filter((company) => (!filters.status || company.status === filters.status) && matches(filters.query, company.name, company.contactName, company.phone, company.contactEmail ?? "", company.tin ?? ""))
  const view = table.view(rows)
  const csv = (list: Company[]) => {
    const csvTable = companiesCsv(list)
    downloadCsv("flyt-companies.csv", csvTable.header, csvTable.rows)
  }

  return (
    <>
      <PageHeader
        title={t("ops.companies.title")}
        detail={t("ops.companies.detail")}
        action={
          <Button className="min-h-11" onClick={() => setAdding(true)}>
            <Plus className="size-4" /> {t("ops.companies.add")}
          </Button>
        }
      />
      <Applications companies={data.companies.filter((company) => company.status === "applied" && !company.archivedAt)} />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <SavedFilters table={table} />
        {archived.toggle}
      </div>
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field id="company-search" label={t("table.search")} className="lg:col-span-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input id="company-search" type="search" placeholder={t("table.companySearch")} className="pl-9" value={filters.query} onChange={table.setFilter("query")} />
          </div>
        </Field>
        <Field id="company-status" label={t("ops.companies.status")}>
          <Select id="company-status" value={filters.status} onChange={table.setFilter("status")}>
            <option value="">{t("ops.all")}</option>
            {(["applied", "active", "pending", "suspended", "rejected"] as const).map((status) => (
              <option key={status} value={status}>
                {t(`ops.companyStatus.${status}` as TranslationKey)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Table>
        <THead>
          <tr>
            <SelectAllTh ids={view.pageRows.map((company) => company.id)} selected={table.selected} onChange={table.setMany} />
            <SortTh table={table} column="name">{t("ops.companies.name")}</SortTh>
            <SortTh table={table} column="contact">{t("ops.companies.contact")}</SortTh>
            <SortTh table={table} column="staff" className="text-right">{t("ops.companies.staff")}</SortTh>
            <SortTh table={table} column="trips" className="text-right">{t("ops.companies.monthTrips")}</SortTh>
            <SortTh table={table} column="spend" className="text-right">{t("ops.companies.monthSpend")}</SortTh>
            <SortTh table={table} column="status">{t("ops.companies.status")}</SortTh>
            <Th className="text-right">
              <span className="sr-only">{t("ops.companies.viewDashboard")}</span>
            </Th>
          </tr>
        </THead>
        <TBody>
          {view.pageRows.map((company) => {
            const month = companyMonth(data.trips, company.id)
            return (
              <Tr key={company.id}>
                <SelectCell checked={table.selected.has(company.id)} label={t("table.selectRow", { name: company.name })} onChange={() => table.toggle(company.id)} />
                <Td>
                  <Link href={`/ops/companies?id=${company.id}`} className="font-semibold hover:underline py-3 -my-3">
                    {company.name}
                  </Link>{" "}
                  <ArchivedBadge at={company.archivedAt} />
                </Td>
                <Td>
                  {company.contactName}
                  <span className="block text-xs text-muted-foreground">{formatPhone(company.phone)}</span>
                </Td>
                <Td className="text-right tabular-nums">{t("ops.companies.staffDetail", { onFlyt: companyStaff(data.riders, company.id).length, total: company.staffCount })}</Td>
                <Td className="text-right tabular-nums">{month.trips}</Td>
                <Td className="text-right font-semibold tabular-nums">{formatMoney(month.spend)}</Td>
                <Td>
                  <CompanyStatusBadge status={company.status} />
                </Td>
                <Td className="text-right">
                  <ViewDashboardButton company={company} small />
                </Td>
              </Tr>
            )
          })}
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
        <BulkArchive kind="company" rows={view.picked} onDone={table.clearSelection} />
      </BulkBar>
      {adding && <CompanyDialog onClose={() => setAdding(false)} onSaved={(company) => router.push(`/ops/companies?id=${company.id}`)} />}
    </>
  )
}

function CompanyDetail({ companyId, data, onBack }: { companyId: string; data: OpsData; onBack: () => void }) {
  const t = useT()
  const router = useRouter()
  const { toast } = useOps()
  const [editing, setEditing] = useState(false)
  const benefitData = useLive(() => api.getBenefits(), ["companies"])
  const company = data.companies.find((item) => item.id === companyId)
  const back = (
    <Button variant="outline" className="min-h-11" onClick={onBack}>
      <ArrowLeft className="size-4" /> {t("ops.companies.back")}
    </Button>
  )
  if (!company) return <PageHeader title={t("ops.notFound")} action={back} />
  const staff = companyStaff(data.riders, company.id)
  const trips = companyTrips(data.trips, company.id)
  const month = companyMonth(data.trips, company.id)
  const invoices = data.companyInvoices.filter((invoice) => invoice.companyId === company.id).sort((a, b) => b.period.localeCompare(a.period))
  const routes = data.routes.filter((route) => route.companyId === company.id)
  const benefits = benefitData.data ?? []
  return (
    <>
      <PageHeader
        title={company.name}
        detail={company.archivedAt ? `${t("admin.archivedBadge")}: ${company.archiveReason ?? ""}` : t("ops.companies.detailHint")}
        action={
          <div className="flex flex-wrap gap-2">
            <ViewDashboardButton company={company} />
            <Button variant="outline" className="min-h-11" onClick={() => setEditing(true)}>
              <Pencil className="size-4" aria-hidden /> {t("common.edit")}
            </Button>
            {company.status === "pending" && !company.archivedAt && (
              <ReasonAction label={t("admin.activate")} title={t("admin.activateTitle", { name: company.name })} reasonRequired={false} testId="company-activate" run={async (reason) => { await withReason(reason, () => api.updateCompany(company.id, { status: "active" })); toast(t("edit.saved", { name: company.name })) }} />
            )}
            {company.status === "applied" && !company.archivedAt && <DecideActions company={company} />}
            {company.status === "active" && !company.archivedAt && (
              <ReasonAction label={t("company.suspend")} title={t("company.suspendTitle", { name: company.name })} detail={t("company.suspendDetail")} destructive reasonRequired testId="company-suspend" run={async (reason) => { await api.setCompanySuspended(company.id, true, reason); toast(t("company.suspended", { name: company.name })) }} />
            )}
            {company.status === "suspended" && !company.archivedAt && (
              <ReasonAction label={t("admin.activate")} title={t("admin.activateTitle", { name: company.name })} reasonRequired testId="company-unsuspend" run={async (reason) => { await api.setCompanySuspended(company.id, false, reason); toast(t("edit.saved", { name: company.name })) }} />
            )}
            <ArchiveAction kind="company" id={company.id} name={company.name} archivedAt={company.archivedAt} />
            {back}
          </div>
        }
      />
      {editing && <CompanyDialog company={company} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={t("ops.companies.profile")} action={<CompanyStatusBadge status={company.status} />}>
          <Facts
            rows={[
              [t("ops.companies.contact"), company.contactName],
              [t("ops.companies.phone"), formatPhone(company.phone)],
              [t("ops.companies.headcount"), String(company.staffCount)],
              [t("apply.tin"), company.tin ?? "—"],
              [t("apply.email"), company.contactEmail ?? "—"],
              ...(company.appliedAt ? [[t("apply.appliedOn"), formatDay(company.appliedAt)] as [string, string]] : []),
              ...(company.decisionReason ? [[t("apply.decisionReason"), company.decisionReason] as [string, string]] : []),
              [t("ops.companies.monthTrips"), String(month.trips)],
              [t("ops.companies.monthSpend"), <strong key="spend">{formatMoney(month.spend)}</strong>],
            ]}
          />
        </Card>
        <Card title={t("ops.companies.staffList", { count: staff.length })}>
          {staff.length ? (
            <ul className="divide-y text-sm">
              {staff.map((rider) => (
                <li key={rider.id} className="flex items-center gap-2 py-2">
                  <Link href={`/ops/riders?id=${rider.id}`} className="min-w-0 flex-1 truncate font-medium hover:underline py-3 -my-3">
                    {rider.name}
                  </Link>
                  <span className="text-muted-foreground">{formatPhone(rider.phone)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t("ops.companies.noStaff")}</p>
          )}
        </Card>
        <Card title={t("benefit.title")}>
          <BenefitList companyId={company.id} benefits={benefits.filter((benefit) => benefit.companyId === company.id)} canEdit={company.status === "active" && !company.archivedAt} onSaved={toast} />
        </Card>
        <Card title={t("ops.companies.invoices")}>
          {invoices.length ? (
            <ul className="divide-y text-sm">
              {invoices.map((invoice) => (
                <li key={invoice.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="min-w-0 flex-1 font-medium">{formatMonth(invoice.period)}</span>
                  <span className="text-muted-foreground">{t("ops.invoices.tripCount", { count: invoice.tripCount })}</span>
                  <span className="font-semibold tabular-nums">{formatMoney(invoice.total)}</span>
                  <InvoiceStatusBadge status={invoice.status} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t("ops.invoices.none")}</p>
          )}
        </Card>
        <Card title={t("ops.companies.routes", { count: routes.length })}>
          {routes.length ? (
            <ul className="divide-y text-sm">
              {routes.map((route) => (
                <li key={route.id} className="py-2">
                  <Link href="/ops/commutes" className="font-medium hover:underline py-3 -my-3">
                    {route.name}
                  </Link>
                  <span className="block text-xs text-muted-foreground">
                    {route.stops.map(placeName).join(" → ")} · {route.departureTimes.join(", ")} · {t("ops.commutes.ridersCount", { count: route.riderIds.length })}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t("ops.companies.noRoutes")}</p>
          )}
        </Card>
        <Card title={t("ops.companies.trips", { count: trips.length })} className="lg:col-span-2">
          <p className="mb-3 text-xs text-muted-foreground">{t("ops.companies.tripsNote")}</p>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {trips.length ? trips.slice(0, 20).map((trip) => <TripCard key={trip.id} trip={trip} onClick={() => router.push(`/ops/trips?id=${trip.id}`)} />) : <p className="text-sm text-muted-foreground">{t("ops.drivers.noTrips")}</p>}
          </div>
        </Card>
      </div>
    </>
  )
}

/** Add a company, or (with company) edit its details, status and join code. A new join code stops the old one at once. */
function CompanyDialog({ company: editing, onClose, onSaved }: { company?: Company; onClose: () => void; onSaved: (company: Company) => void }) {
  const t = useT()
  const { toast } = useOps()
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({
    name: editing?.name ?? "",
    contactName: editing?.contactName ?? "",
    phone: editing ? formatPhone(editing.phone) : "",
    staffCount: editing?.staffCount.toString() ?? "",
    status: editing?.status ?? ("active" as CompanyStatus),
  })
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value }))

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      const details = { name: form.name, contactName: form.contactName, phone: form.phone, staffCount: Number(form.staffCount) }
      // Step 10: status changes go through Approve, Reject, Suspend and Activate; join codes are no longer used.
      const company = editing ? await api.updateCompany(editing.id, details) : await api.addCompany({ ...details, status: form.status })
      toast(t("edit.saved", { name: company.name }))
      onSaved(company)
    } catch (caught) {
      toast(errorText(caught, t("ops.actionFailed")))
      setBusy(false)
    }
  }

  return (
    <Dialog title={editing ? t("edit.companyTitle", { name: editing.name }) : t("ops.companies.add")} description={editing ? t("edit.companyDetail") : t("ops.companies.addDetail")} onClose={onClose} closeLabel={t("common.close")} wide>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void submit(event)}>
        <Field id="co-name" label={t("ops.companies.name")} className="sm:col-span-2">
          <Input id="co-name" required value={form.name} onChange={set("name")} />
        </Field>
        <Field id="co-contact" label={t("ops.companies.contact")}>
          <Input id="co-contact" required value={form.contactName} onChange={set("contactName")} />
        </Field>
        <Field id="co-phone" label={t("ops.companies.phone")}>
          <Input id="co-phone" type="tel" required placeholder="0788 123 456" value={form.phone} onChange={set("phone")} />
        </Field>
        <Field id="co-staff" label={t("ops.companies.headcount")}>
          <Input id="co-staff" type="number" min={1} step={1} required inputMode="numeric" value={form.staffCount} onChange={set("staffCount")} />
        </Field>
        {!editing && (
        <Field id="co-status" label={t("ops.companies.status")}>
          <Select id="co-status" value={form.status} onChange={set("status")}>
            {(["active", "pending"] as CompanyStatus[]).map((status) => (
              <option key={status} value={status}>
                {t(`ops.companyStatus.${status}` as TranslationKey)}
              </option>
            ))}
          </Select>
        </Field>
        )}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t("ops.form.cancel")}
          </Button>
          <Button type="submit" className="min-h-11" disabled={busy}>
            {busy ? t("common.saving") : editing ? t("edit.save") : t("ops.companies.save")}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** Step 10: applications from /company/apply, waiting for a platform admin. */
function Applications({ companies }: { companies: Company[] }) {
  const t = useT()
  if (!companies.length) return null
  return (
    <Card title={t("apply.waiting", { count: companies.length })} className="mb-4">
      <ul className="divide-y text-sm">
        {companies.map((company) => (
          <li key={company.id} className="flex flex-wrap items-center gap-2 py-2" data-testid="company-application">
            <span className="min-w-0 flex-1 basis-60 break-words">
              <Link href={`/ops/companies?id=${company.id}`} className="font-semibold hover:underline">
                {company.name}
              </Link>
              <span className="block text-xs text-muted-foreground">
                {t("apply.line", { contact: company.contactName, email: company.contactEmail ?? "—", tin: company.tin ?? "—", count: company.staffCount })}
                {company.appliedAt ? ` · ${formatDay(company.appliedAt)}` : ""}
              </span>
            </span>
            <DecideActions company={company} />
          </li>
        ))}
      </ul>
    </Card>
  )
}

function DecideActions({ company }: { company: Company }) {
  const t = useT()
  const { toast } = useOps()
  return (
    <div className="flex flex-wrap gap-2">
      <ReasonAction
        label={t("apply.approve")}
        variant="default"
        title={t("apply.approveTitle", { name: company.name })}
        detail={t("apply.approveDetail", { email: company.contactEmail ?? "—" })}
        reasonRequired={false}
        testId="company-approve"
        run={async (reason) => {
          await api.decideCompany(company.id, true, reason)
          toast(t("apply.approved", { name: company.name }))
        }}
      />
      <ReasonAction
        label={t("apply.reject")}
        title={t("apply.rejectTitle", { name: company.name })}
        detail={t("apply.rejectDetail")}
        destructive
        reasonRequired
        testId="company-reject"
        run={async (reason) => {
          await api.decideCompany(company.id, false, reason)
          toast(t("apply.rejected", { name: company.name }))
        }}
      />
    </div>
  )
}

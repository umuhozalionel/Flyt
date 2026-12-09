"use client"

import { PhoneVerifiedBadge } from "@/components/shared/phone-change"
import { ArrowLeft, Ban, Download, Pencil, Plus, Search, Star } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useState } from "react"
import { StatusBadge } from "@/components/shared/status-badge"
import { TripCard } from "@/components/shared/trip-card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Field, Input, Select } from "@/components/ui/input"
import { Table, TBody, Td, THead, Tr } from "@/components/ui/table"
import * as api from "@/lib/api"
import { downloadCsv } from "@/lib/csv"
import { driverDocumentTypes } from "@/lib/documents"
import { driversCsv } from "@/lib/exports"
import { formatPhone } from "@/lib/format"
import { useT, type TranslationKey } from "@/lib/i18n"
import { worstDocumentStatus } from "@/lib/ops"
import { placeName, places } from "@/lib/places"
import type { DocumentType, Driver, DriverApproval, PlaceId } from "@/lib/types"
import { DocumentInputs, DocumentList } from "./document-list"
import { DriverTipsCard } from "./driver-tips"
import { DriverRecordCard, LeavingBadge, useLeaving } from "./recruit-screen"
import { Presence } from "./not-seen"
import { errorText, useOps } from "./ops-context"
import { useOpsData, type OpsData } from "./ops-data"
import { Card, Facts, LoadError, Loading, matches, PageHeader } from "./ops-ui"
import { ArchiveAction, ArchivedBadge, BulkArchive, BulkReasonAction, eachRecord, MoveFirmAction, useShowArchived } from "./record-actions"
import { BulkBar, Pager, SavedFilters, SelectAllTh, SelectCell, SortTh, useTable } from "./table-tools"

export function ApprovalBadge({ approval }: { approval: DriverApproval }) {
  const t = useT()
  return <Badge variant={approval === "approved" ? "secondary" : approval === "suspended" ? "destructive" : "outline"}>{t(`ops.approval.${approval}` as TranslationKey)}</Badge>
}

export function DriversScreen() {
  const t = useT()
  const router = useRouter()
  const id = useSearchParams().get("id")
  const { data, error } = useOpsData()
  const { isPlatform, toast } = useOps()
  const [adding, setAdding] = useState(false)
  const [suspending, setSuspending] = useState<Driver[] | undefined>()
  const [busy, setBusy] = useState(false)
  const archived = useShowArchived("drivers")
  const leaving = useLeaving()
  const table = useTable<Driver, { query: string; approval: string; presence: string; firm: string }>({
    id: "drivers",
    getId: (driver) => driver.id,
    sorters: {
      name: (driver) => driver.name,
      firm: (driver) => data?.allFirms.find((firm) => firm.id === driver.firmId)?.name,
      car: (driver) => data?.cars.find((car) => car.id === driver.carId)?.plate,
      presence: (driver) => driver.status,
      approval: (driver) => driver.approval,
      documents: (driver) => worstDocumentStatus(driver.documents),
      rating: (driver) => driver.rating,
    },
    defaultFilters: { query: "", approval: "", presence: "", firm: "" },
  })
  if (error && !data) return <LoadError error={error} />
  if (!data) return <Loading />
  if (id) return <DriverDetail driverId={id} data={data} onBack={() => router.push("/ops/drivers")} />
  const { filters } = table
  const rows = data.drivers.filter(archived.visible).filter(
    (driver) =>
      (!filters.approval || driver.approval === filters.approval) &&
      (!filters.presence || driver.status === filters.presence) &&
      (!filters.firm || driver.firmId === filters.firm) &&
      matches(filters.query, driver.name, driver.phone, data.cars.find((car) => car.id === driver.carId)?.plate, data.allFirms.find((firm) => firm.id === driver.firmId)?.name),
  )
  const view = table.view(rows)
  const csv = (list: Driver[]) => {
    const csvTable = driversCsv(list, { firms: data.allFirms, cars: data.cars })
    downloadCsv("flyt-drivers.csv", csvTable.header, csvTable.rows)
  }

  async function suspendAll(list: Driver[]) {
    setBusy(true)
    let done = 0
    try {
      for (const driver of list) {
        await api.setDriverApproval(driver.id, "suspended")
        done += 1
      }
      toast(t("table.suspendDone", { count: done }))
      table.clearSelection()
    } catch (caught) {
      toast(errorText(caught, t("ops.actionFailed")))
    } finally {
      setBusy(false)
      setSuspending(undefined)
    }
  }

  return (
    <>
      <PageHeader
        title={t("ops.drivers.title")}
        detail={t("ops.drivers.detail", { count: data.drivers.length })}
        action={
          <Button className="min-h-11" onClick={() => setAdding(true)} disabled={!data.firms.length}>
            <Plus className="size-4" /> {t("ops.drivers.add")}
          </Button>
        }
      />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <SavedFilters table={table} />
        {archived.toggle}
      </div>
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field id="driver-search" label={t("table.search")} className="lg:col-span-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input id="driver-search" type="search" placeholder={t("ops.drivers.search")} className="pl-9" value={filters.query} onChange={table.setFilter("query")} />
          </div>
        </Field>
        <Field id="driver-approval" label={t("ops.drivers.approval")}>
          <Select id="driver-approval" value={filters.approval} onChange={table.setFilter("approval")}>
            <option value="">{t("ops.all")}</option>
            {(["pending", "approved", "suspended"] as const).map((approval) => (
              <option key={approval} value={approval}>
                {t(`ops.approval.${approval}` as TranslationKey)}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="driver-presence" label={t("ops.drivers.presence")}>
          <Select id="driver-presence" value={filters.presence} onChange={table.setFilter("presence")}>
            <option value="">{t("ops.all")}</option>
            {(["online", "on_trip", "offline"] as const).map((presence) => (
              <option key={presence} value={presence}>
                {t(`ops.presence.${presence}` as TranslationKey)}
              </option>
            ))}
          </Select>
        </Field>
        {isPlatform && (
          <Field id="driver-firm" label={t("ops.drivers.firm")}>
            <Select id="driver-firm" value={filters.firm} onChange={table.setFilter("firm")}>
              <option value="">{t("ops.all")}</option>
              {data.allFirms.map((firm) => (
                <option key={firm.id} value={firm.id}>
                  {firm.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </div>
      <Table>
        <THead>
          <tr>
            <SelectAllTh ids={view.pageRows.map((driver) => driver.id)} selected={table.selected} onChange={table.setMany} />
            <SortTh table={table} column="name">{t("ops.drivers.name")}</SortTh>
            <SortTh table={table} column="firm">{t("ops.drivers.firm")}</SortTh>
            <SortTh table={table} column="car">{t("ops.drivers.car")}</SortTh>
            <SortTh table={table} column="presence">{t("ops.drivers.presence")}</SortTh>
            <SortTh table={table} column="approval">{t("ops.drivers.approval")}</SortTh>
            <SortTh table={table} column="documents">{t("ops.drivers.documents")}</SortTh>
            <SortTh table={table} column="rating" className="text-right">{t("ops.drivers.rating")}</SortTh>
          </tr>
        </THead>
        <TBody>
          {view.pageRows.map((driver) => (
            <Tr key={driver.id}>
              <SelectCell checked={table.selected.has(driver.id)} label={t("table.selectRow", { name: driver.name })} onChange={() => table.toggle(driver.id)} />
              <Td>
                <Link href={`/ops/drivers?id=${driver.id}`} className="font-semibold hover:underline py-3 -my-3">
                  {driver.name}
                </Link>{" "}
                <ArchivedBadge at={driver.archivedAt} />
                <span className="block text-xs text-muted-foreground">{formatPhone(driver.phone)}</span>
                {!driver.phoneVerified && <PhoneVerifiedBadge />}
              </Td>
              <Td>{data.allFirms.find((firm) => firm.id === driver.firmId)?.name}</Td>
              <Td>{data.cars.find((car) => car.id === driver.carId)?.plate ?? "—"}</Td>
              <Td>
                <Presence driver={driver} />
              </Td>
              <Td>
                <ApprovalBadge approval={driver.approval} />
                {driver.suspendAfterTrip && <span className="mt-1 block text-xs text-warning-foreground">{t("ops.drivers.suspendAfterTripShort")}</span>}
                <LeavingBadge until={leaving.get(driver.id)} />
              </Td>
              <Td>
                <StatusBadge status={worstDocumentStatus(driver.documents)} />
              </Td>
              <Td className="text-right tabular-nums">{driver.rating.toFixed(1)}</Td>
            </Tr>
          ))}
          {!rows.length && (
            <tr>
              <Td colSpan={8} className="py-8 text-center text-muted-foreground">
                {t("ops.drivers.none")}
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
        <Button
          variant="destructive"
          className="min-h-11"
          disabled={busy || !view.picked.some((driver) => driver.approval !== "suspended" && !driver.suspendAfterTrip)}
          onClick={() => setSuspending(view.picked.filter((driver) => driver.approval !== "suspended" && !driver.suspendAfterTrip))}
        >
          <Ban className="size-4" aria-hidden /> {t("table.suspendSelected")}
        </Button>
        {isPlatform && view.picked.some((driver) => driver.approval !== "approved" && !driver.archivedAt) && (
          <BulkReasonAction
            label={t("admin.bulkActivate", { count: view.picked.filter((driver) => driver.approval !== "approved" && !driver.archivedAt).length })}
            title={t("admin.bulkActivateTitle", { count: view.picked.filter((driver) => driver.approval !== "approved" && !driver.archivedAt).length })}
            run={async (reason) => {
              const list = view.picked.filter((driver) => driver.approval !== "approved" && !driver.archivedAt)
              const failed = await eachRecord(list, (driver) => api.setChangeReason(reason).then(() => api.setDriverApproval(driver.id, "approved")))
              toast(failed ? t("admin.bulkSomeFailed", { done: list.length - failed.count, failed: failed.count, why: failed.message }) : t("admin.bulkDone", { count: list.length }))
              table.clearSelection()
            }}
          />
        )}
        <BulkArchive kind="driver" rows={view.picked} onDone={table.clearSelection} />
      </BulkBar>
      {suspending && (
        <Dialog title={t("table.suspendSelected")} description={t("table.suspendConfirm", { count: suspending.length })} onClose={() => setSuspending(undefined)} closeLabel={t("common.close")}>
          <ul className="mb-4 max-h-48 overflow-auto text-sm">
            {suspending.map((driver) => (
              <li key={driver.id}>{driver.name}</li>
            ))}
          </ul>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" className="min-h-11" onClick={() => setSuspending(undefined)}>
              {t("table.keep")}
            </Button>
            <Button variant="destructive" className="min-h-11" disabled={busy} onClick={() => void suspendAll(suspending)}>
              {t("table.suspendSelected")}
            </Button>
          </div>
        </Dialog>
      )}
      {adding && <AddDriverDialog data={data} onClose={() => setAdding(false)} onAdded={(driver) => router.push(`/ops/drivers?id=${driver.id}`)} />}
    </>
  )
}

function DriverDetail({ driverId, data, onBack }: { driverId: string; data: OpsData; onBack: () => void }) {
  const t = useT()
  const router = useRouter()
  const { isPlatform, toast } = useOps()
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const driver = data.drivers.find((item) => item.id === driverId)
  const back = (
    <Button variant="outline" className="min-h-11" onClick={onBack}>
      <ArrowLeft className="size-4" /> {t("ops.drivers.back")}
    </Button>
  )
  if (!driver) return <PageHeader title={t("ops.notFound")} action={back} />
  const car = data.cars.find((item) => item.id === driver.carId)
  const firm = data.allFirms.find((item) => item.id === driver.firmId)
  const trips = data.trips.filter((trip) => trip.driverId === driver.id)
  const completed = trips.filter((trip) => trip.status === "completed")

  async function setApproval(approval: "approved" | "suspended") {
    setBusy(true)
    try {
      const updated = await api.setDriverApproval(driverId, approval)
      toast(t(approval === "approved" ? "ops.drivers.approved" : updated.suspendAfterTrip ? "ops.drivers.suspendQueued" : "ops.drivers.suspended", { name: driver!.name }))
    } catch (caught) {
      toast(errorText(caught, t("ops.actionFailed")))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader
        title={driver.name}
        detail={driver.archivedAt ? `${t("admin.archivedBadge")}: ${driver.archiveReason ?? ""}` : firm?.name}
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="min-h-11" onClick={() => setEditing(true)}>
              <Pencil className="size-4" aria-hidden /> {t("common.edit")}
            </Button>
            {/* Step 3b: firm admins approve their own firm's drivers; sole drivers (Flyt Ltd) need a platform admin. */}
            {(isPlatform || firm?.type !== "flyt_direct") && driver.approval !== "approved" && (
              <Button className="min-h-11" disabled={busy} onClick={() => void setApproval("approved")}>
                {t("ops.drivers.approve")}
              </Button>
            )}
            {driver.approval !== "suspended" && !driver.suspendAfterTrip && (
              <Button variant="destructive" className="min-h-11" disabled={busy} onClick={() => void setApproval("suspended")}>
                {t("ops.drivers.suspend")}
              </Button>
            )}
            {isPlatform && !driver.archivedAt && <MoveFirmAction kind="driver" id={driver.id} name={driver.name} firmId={driver.firmId} firms={data.allFirms} />}
            <ArchiveAction kind="driver" id={driver.id} name={driver.name} archivedAt={driver.archivedAt} />
            {back}
          </div>
        }
      />
      {editing && <EditDriverDialog driver={driver} data={data} onClose={() => setEditing(false)} />}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={t("ops.drivers.profile")} action={<ApprovalBadge approval={driver.approval} />}>
          <Facts
            rows={[
              [t("ops.drivers.phone"), <span key="ph" className="inline-flex flex-wrap items-center gap-2">{formatPhone(driver.phone)} <PhoneVerifiedBadge verified={driver.phoneVerified} at={driver.phoneVerifiedAt} /></span>],
              [t("driver.email"), driver.email ?? "—"],
              [t("ops.drivers.firm"), firm ? <Link key="f" href={`/ops/firms?id=${firm.id}`} className="text-foreground underline underline-offset-4 py-3 -my-3">{firm.name}</Link> : "—"],
              [t("ops.drivers.car"), car ? <Link key="c" href={`/ops/cars?id=${car.id}`} className="text-foreground underline underline-offset-4 py-3 -my-3">{`${car.plate} · ${car.make} ${car.model}`}</Link> : "—"],
              [t("ops.drivers.presence"), <Presence key="p" driver={driver} />],
              [t("ops.drivers.zone"), placeName(driver.zone)],
              [
                t("ops.drivers.rating"),
                <span key="r" className="inline-flex items-center gap-1">
                  <Star className="size-3.5 fill-primary text-ink" /> {driver.rating.toFixed(1)}
                </span>,
              ],
              [t("ops.drivers.trips"), t("ops.firms.tripsDetail", { total: trips.length, completed: completed.length })],
            ]}
          />
          {driver.suspendAfterTrip && (
            <p role="status" className="mt-3 rounded-xl bg-warning-soft p-3 text-sm text-warning-foreground">
              {t("ops.drivers.suspendPending")}
            </p>
          )}
          {!isPlatform && driver.approval === "pending" && <p className="mt-3 text-xs text-muted-foreground">{t("ops.drivers.platformApproves")}</p>}
        </Card>
        <Card title={t("ops.drivers.documents")}>
          <DocumentList documents={driver.documents} owner="driver" ownerId={driver.id} />
        </Card>
        <Card title={t("ops.drivers.recentTrips")} className="lg:col-span-2">
          {trips.length ? (
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {trips.slice(0, 6).map((trip) => (
                <TripCard key={trip.id} trip={trip} onClick={() => router.push(`/ops/trips?id=${trip.id}`)} />
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("ops.drivers.noTrips")}</p>
          )}
        </Card>
        <DriverRecordCard driverId={driver.id} />
        <DriverTipsCard driverId={driver.id} />
      </div>
    </>
  )
}

function AddDriverDialog({ data, onClose, onAdded }: { data: OpsData; onClose: () => void; onAdded: (driver: Driver) => void }) {
  const t = useT()
  const { toast } = useOps()
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ firmId: data.firms[0]?.id ?? "", name: "", phone: "", email: "", zone: "city-centre" as PlaceId, carId: "" })
  const [documents, setDocuments] = useState<Partial<Record<DocumentType, string>>>({})
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value, ...(key === "firmId" ? { carId: "" } : {}) }))
  const freeCars = data.cars.filter((car) => car.firmId === form.firmId && !data.drivers.some((driver) => driver.carId === car.id))

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      const driver = await api.addDriver({ ...form, email: form.email.trim() || undefined, carId: form.carId || undefined, documents })
      toast(t("ops.drivers.added", { name: driver.name }))
      onAdded(driver)
    } catch (caught) {
      toast(errorText(caught, t("ops.actionFailed")))
      setBusy(false)
    }
  }

  return (
    <Dialog title={t("ops.drivers.add")} description={t("ops.drivers.addDetail")} onClose={onClose} closeLabel={t("common.close")} wide>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void submit(event)}>
        <Field id="driver-name" label={t("ops.drivers.name")}>
          <Input id="driver-name" required value={form.name} onChange={set("name")} />
        </Field>
        <Field id="driver-phone" label={t("ops.drivers.phone")} hint={t("ops.drivers.phoneHint")}>
          <Input id="driver-phone" required type="tel" inputMode="tel" value={form.phone} onChange={set("phone")} />
        </Field>
        <Field id="driver-email" label={t("driver.email")} hint={t("driver.emailHint")}>
          <Input id="driver-email" type="email" inputMode="email" autoCapitalize="none" value={form.email} onChange={set("email")} />
        </Field>
        <Field id="driver-firm" label={t("ops.drivers.firm")}>
          <Select id="driver-firm" value={form.firmId} onChange={set("firmId")} disabled={data.firms.length === 1}>
            {data.firms.map((firm) => (
              <option key={firm.id} value={firm.id}>
                {firm.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="driver-zone" label={t("ops.drivers.zone")}>
          <Select id="driver-zone" value={form.zone} onChange={set("zone")}>
            {places.map((place) => (
              <option key={place.id} value={place.id}>
                {place.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="driver-car" label={t("ops.drivers.car")} hint={t("ops.drivers.carHint")} className="sm:col-span-2">
          <Select id="driver-car" value={form.carId} onChange={set("carId")}>
            <option value="">{t("ops.drivers.noCarYet")}</option>
            {freeCars.map((car) => (
              <option key={car.id} value={car.id}>
                {car.plate} · {car.make} {car.model}
              </option>
            ))}
          </Select>
        </Field>
        <DocumentInputs idPrefix="driver-doc" types={driverDocumentTypes} values={documents} onChange={(type, value) => setDocuments((current) => ({ ...current, [type]: value }))} />
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t("ops.form.cancel")}
          </Button>
          <Button type="submit" className="min-h-11" disabled={busy}>
            {busy ? t("common.saving") : t("ops.drivers.save")}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** Name, phone, zone and car. A driver on a trip keeps their car until the trip ends. */
function EditDriverDialog({ driver, data, onClose }: { driver: Driver; data: OpsData; onClose: () => void }) {
  const t = useT()
  const { toast } = useOps()
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ name: driver.name, phone: formatPhone(driver.phone), email: driver.email ?? "", zone: driver.zone, carId: driver.carId ?? "" })
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value }))
  const cars = data.cars.filter((car) => car.firmId === driver.firmId && (car.id === driver.carId || !data.drivers.some((other) => other.carId === car.id)))

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      const updated = await api.updateDriver(driver.id, { name: form.name, phone: form.phone, ...(form.email.trim() !== (driver.email ?? "") ? { email: form.email } : {}), zone: form.zone, carId: form.carId || null })
      toast(t("edit.saved", { name: updated.name }))
      onClose()
    } catch (caught) {
      toast(errorText(caught, t("ops.actionFailed")))
      setBusy(false)
    }
  }

  return (
    <Dialog title={t("edit.driverTitle", { name: driver.name })} onClose={onClose} closeLabel={t("common.close")} wide>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void submit(event)}>
        <Field id="edit-driver-name" label={t("ops.drivers.name")}>
          <Input id="edit-driver-name" required value={form.name} onChange={set("name")} />
        </Field>
        <Field id="edit-driver-phone" label={t("ops.drivers.phone")} hint={t("ops.drivers.phoneHint")}>
          <Input id="edit-driver-phone" required type="tel" inputMode="tel" value={form.phone} onChange={set("phone")} />
        </Field>
        <Field id="edit-driver-email" label={t("driver.email")} hint={t("driver.emailHint")}>
          <Input id="edit-driver-email" type="email" inputMode="email" autoCapitalize="none" value={form.email} onChange={set("email")} />
        </Field>
        <Field id="edit-driver-zone" label={t("ops.drivers.zone")}>
          <Select id="edit-driver-zone" value={form.zone} onChange={set("zone")}>
            {places.map((place) => (
              <option key={place.id} value={place.id}>
                {place.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="edit-driver-car" label={t("ops.drivers.car")} hint={driver.status === "on_trip" ? t("edit.onTripCar") : undefined}>
          <Select id="edit-driver-car" value={form.carId} onChange={set("carId")} disabled={driver.status === "on_trip"}>
            <option value="">{t("ops.drivers.noCarYet")}</option>
            {cars.map((car) => (
              <option key={car.id} value={car.id}>
                {car.plate} · {car.make} {car.model}
              </option>
            ))}
          </Select>
        </Field>
        <p className="text-xs text-muted-foreground sm:col-span-2">{t("edit.driverNote")}</p>
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t("ops.form.cancel")}
          </Button>
          <Button type="submit" className="min-h-11" disabled={busy}>
            {busy ? t("common.saving") : t("edit.save")}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

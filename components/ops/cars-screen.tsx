"use client"

import { ArrowLeft, Download, Pencil, Plus, Search } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useState } from "react"
import { DocumentBadge } from "@/components/shared/status-badge"
import { TripCard } from "@/components/shared/trip-card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Field, Input, Select } from "@/components/ui/input"
import { Table, TBody, Td, THead, Tr } from "@/components/ui/table"
import * as api from "@/lib/api"
import { downloadCsv } from "@/lib/csv"
import { carDocumentTypes, documentStatus } from "@/lib/documents"
import { carsCsv } from "@/lib/exports"
import { useT, type TranslationKey } from "@/lib/i18n"
import { placeName, places } from "@/lib/places"
import type { Car, CarAvailability, DocumentType, PlaceId } from "@/lib/types"
import { DocumentInputs, DocumentList } from "./document-list"
import { errorText, useOps } from "./ops-context"
import { useOpsData, type OpsData } from "./ops-data"
import { Card, Facts, LoadError, Loading, matches, PageHeader } from "./ops-ui"
import { ArchiveAction, ArchivedBadge, BulkArchive, MoveFirmAction, ReasonAction, useShowArchived, withReason } from "./record-actions"
import { BulkBar, Pager, SavedFilters, SelectAllTh, SelectCell, SortTh, useTable } from "./table-tools"

function AvailabilityBadge({ availability }: { availability: CarAvailability }) {
  const t = useT()
  return <Badge variant={availability === "available" ? "secondary" : availability === "out_of_service" ? "destructive" : "outline"}>{t(`ops.availability.${availability}` as TranslationKey)}</Badge>
}

function DocCell({ car, type }: { car: Car; type: DocumentType }) {
  const doc = car.documents.find((item) => item.type === type)
  if (!doc) return <>—</>
  return (
    <span className="flex flex-col items-start gap-1">
      <span className="text-xs tabular-nums">{doc.expiryDate ?? "—"}</span>
      <DocumentBadge status={documentStatus(doc)} />
    </span>
  )
}

export function CarsScreen() {
  const t = useT()
  const router = useRouter()
  const id = useSearchParams().get("id")
  const { data, error } = useOpsData()
  const { isPlatform } = useOps()
  const [adding, setAdding] = useState(false)
  const archived = useShowArchived("cars")
  const docExpiry = (car: Car, type: DocumentType) => car.documents.find((item) => item.type === type)?.expiryDate
  const table = useTable<Car, { query: string; availability: string; power: string; firm: string }>({
    id: "cars",
    getId: (car) => car.id,
    sorters: {
      plate: (car) => car.plate,
      car: (car) => `${car.make} ${car.model}`,
      firm: (car) => data?.allFirms.find((firm) => firm.id === car.firmId)?.name,
      power: (car) => car.power,
      availability: (car) => car.availability,
      inspection: (car) => docExpiry(car, "inspection"),
      insurance: (car) => docExpiry(car, "insurance"),
    },
    defaultFilters: { query: "", availability: "", power: "", firm: "" },
  })
  if (error && !data) return <LoadError error={error} />
  if (!data) return <Loading />
  if (id) return <CarDetail carId={id} data={data} onBack={() => router.push("/ops/cars")} />
  const { filters } = table
  const rows = data.cars.filter(archived.visible).filter(
    (car) =>
      (!filters.availability || car.availability === filters.availability) &&
      (!filters.power || car.power === filters.power) &&
      (!filters.firm || car.firmId === filters.firm) &&
      matches(filters.query, car.plate, car.make, car.model, data.allFirms.find((firm) => firm.id === car.firmId)?.name),
  )
  const view = table.view(rows)
  const csv = (list: Car[]) => {
    const csvTable = carsCsv(list, data.allFirms)
    downloadCsv("flyt-cars.csv", csvTable.header, csvTable.rows)
  }

  return (
    <>
      <PageHeader
        title={t("ops.cars.title")}
        detail={t("ops.cars.detail", { count: data.cars.length, electric: data.cars.filter((car) => car.power === "electric").length })}
        action={
          <Button className="min-h-11" onClick={() => setAdding(true)} disabled={!data.firms.length}>
            <Plus className="size-4" /> {t("ops.cars.add")}
          </Button>
        }
      />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <SavedFilters table={table} />
        {archived.toggle}
      </div>
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field id="car-search" label={t("table.search")} className="lg:col-span-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input id="car-search" type="search" placeholder={t("ops.cars.search")} className="pl-9" value={filters.query} onChange={table.setFilter("query")} />
          </div>
        </Field>
        <Field id="car-availability" label={t("ops.cars.availability")}>
          <Select id="car-availability" value={filters.availability} onChange={table.setFilter("availability")}>
            <option value="">{t("ops.all")}</option>
            {(["available", "in_use", "out_of_service"] as const).map((availability) => (
              <option key={availability} value={availability}>
                {t(`ops.availability.${availability}` as TranslationKey)}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="car-power" label={t("ops.cars.power")}>
          <Select id="car-power" value={filters.power} onChange={table.setFilter("power")}>
            <option value="">{t("ops.all")}</option>
            {(["electric", "fuel"] as const).map((power) => (
              <option key={power} value={power}>
                {t(`ops.power.${power}` as TranslationKey)}
              </option>
            ))}
          </Select>
        </Field>
        {isPlatform && (
          <Field id="car-firm" label={t("ops.cars.firm")}>
            <Select id="car-firm" value={filters.firm} onChange={table.setFilter("firm")}>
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
            <SelectAllTh ids={view.pageRows.map((car) => car.id)} selected={table.selected} onChange={table.setMany} />
            <SortTh table={table} column="plate">{t("ops.cars.plate")}</SortTh>
            <SortTh table={table} column="car">{t("ops.cars.car")}</SortTh>
            <SortTh table={table} column="firm">{t("ops.cars.firm")}</SortTh>
            <SortTh table={table} column="power">{t("ops.cars.power")}</SortTh>
            <SortTh table={table} column="availability">{t("ops.cars.availability")}</SortTh>
            <SortTh table={table} column="inspection">{t("doc.inspection")}</SortTh>
            <SortTh table={table} column="insurance">{t("doc.insurance")}</SortTh>
          </tr>
        </THead>
        <TBody>
          {view.pageRows.map((car) => (
            <Tr key={car.id}>
              <SelectCell checked={table.selected.has(car.id)} label={t("table.selectRow", { name: car.plate })} onChange={() => table.toggle(car.id)} />
              <Td>
                <Link href={`/ops/cars?id=${car.id}`} className="font-semibold hover:underline py-3 -my-3">
                  {car.plate}
                </Link>{" "}
                <ArchivedBadge at={car.archivedAt} />
              </Td>
              <Td>
                {car.make} {car.model}
                <span className="block text-xs text-muted-foreground">{t("ops.cars.yearSeats", { year: car.year, seats: car.seats })}</span>
              </Td>
              <Td>{data.allFirms.find((firm) => firm.id === car.firmId)?.name}</Td>
              <Td>{t(`ops.power.${car.power}` as TranslationKey)}</Td>
              <Td>
                <AvailabilityBadge availability={car.availability} />
              </Td>
              <Td>
                <DocCell car={car} type="inspection" />
              </Td>
              <Td>
                <DocCell car={car} type="insurance" />
              </Td>
            </Tr>
          ))}
          {!rows.length && (
            <tr>
              <Td colSpan={8} className="py-8 text-center text-muted-foreground">
                {t("ops.cars.none")}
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
        <BulkArchive kind="car" rows={view.picked} onDone={table.clearSelection} />
      </BulkBar>
      {adding && <CarDialog data={data} onClose={() => setAdding(false)} onSaved={(car) => router.push(`/ops/cars?id=${car.id}`)} />}
    </>
  )
}

function CarDetail({ carId, data, onBack }: { carId: string; data: OpsData; onBack: () => void }) {
  const t = useT()
  const router = useRouter()
  const { isPlatform, toast } = useOps()
  const [editing, setEditing] = useState(false)
  const car = data.cars.find((item) => item.id === carId)
  const back = (
    <Button variant="outline" className="min-h-11" onClick={onBack}>
      <ArrowLeft className="size-4" /> {t("ops.cars.back")}
    </Button>
  )
  if (!car) return <PageHeader title={t("ops.notFound")} action={back} />
  const firm = data.allFirms.find((item) => item.id === car.firmId)
  const driver = data.drivers.find((item) => item.carId === car.id)
  const trips = data.trips.filter((trip) => trip.carId === car.id)
  return (
    <>
      <PageHeader
        title={car.plate}
        detail={car.archivedAt ? `${t("admin.archivedBadge")}: ${car.archiveReason ?? ""}` : `${car.colour} ${car.make} ${car.model}`}
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="min-h-11" onClick={() => setEditing(true)}>
              <Pencil className="size-4" aria-hidden /> {t("common.edit")}
            </Button>
            {!car.archivedAt &&
              (car.availability === "out_of_service" ? (
                <ReasonAction label={t("admin.backInService")} title={t("admin.backInServiceTitle", { name: car.plate })} anyone testId="car-in-service" run={async (reason) => { await withReason(reason, () => api.updateCar(car.id, { availability: "available" })); toast(t("edit.saved", { name: car.plate })) }} />
              ) : (
                <ReasonAction label={t("admin.outOfService")} title={t("admin.outOfServiceTitle", { name: car.plate })} anyone destructive testId="car-out-of-service" run={async (reason) => { await withReason(reason, () => api.updateCar(car.id, { availability: "out_of_service" })); toast(t("edit.saved", { name: car.plate })) }} />
              ))}
            {isPlatform && !car.archivedAt && <MoveFirmAction kind="car" id={car.id} name={car.plate} firmId={car.firmId} firms={data.allFirms} />}
            <ArchiveAction kind="car" id={car.id} name={car.plate} archivedAt={car.archivedAt} />
            {back}
          </div>
        }
      />
      {editing && <CarDialog car={car} data={data} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={t("ops.cars.details")} action={<AvailabilityBadge availability={car.availability} />}>
          <Facts
            rows={[
              [t("ops.cars.plate"), car.plate],
              [t("ops.cars.makeModel"), `${car.make} ${car.model}`],
              [t("ops.cars.colour"), car.colour],
              [t("ops.cars.year"), String(car.year)],
              [t("ops.cars.seats"), String(car.seats)],
              [t("ops.cars.power"), t(`ops.power.${car.power}` as TranslationKey)],
              [t("ops.cars.firm"), firm ? <Link key="f" href={`/ops/firms?id=${firm.id}`} className="text-foreground underline underline-offset-4 py-3 -my-3">{firm.name}</Link> : "—"],
              [t("ops.cars.driver"), driver ? <Link key="d" href={`/ops/drivers?id=${driver.id}`} className="text-foreground underline underline-offset-4 py-3 -my-3">{driver.name}</Link> : "—"],
              [t("ops.drivers.zone"), placeName(car.zone)],
            ]}
          />
        </Card>
        <Card title={t("ops.drivers.documents")}>
          <DocumentList documents={car.documents} owner="car" ownerId={car.id} />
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
      </div>
    </>
  )
}

/** Add a car, or (with car) edit its details and whether it is in service. The firm and documents are not changed here. */
function CarDialog({ car: editing, data, onClose, onSaved }: { car?: Car; data: OpsData; onClose: () => void; onSaved: (car: Car) => void }) {
  const t = useT()
  const { toast } = useOps()
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({
    firmId: editing?.firmId ?? data.firms[0]?.id ?? "",
    plate: editing?.plate ?? "",
    make: editing?.make ?? "",
    model: editing?.model ?? "",
    colour: editing?.colour ?? "",
    year: String(editing?.year ?? new Date().getFullYear()),
    seats: String(editing?.seats ?? 4),
    power: editing?.power ?? ("electric" as Car["power"]),
    zone: editing?.zone ?? ("city-centre" as PlaceId),
    availability: editing?.availability ?? ("available" as CarAvailability),
  })
  const [documents, setDocuments] = useState<Partial<Record<DocumentType, string>>>({})
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value }))

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      const { firmId, availability, ...details } = form
      const car = editing
        ? await api.updateCar(editing.id, { ...details, year: Number(form.year), seats: Number(form.seats), ...(editing.availability === "in_use" ? {} : { availability }) })
        : await api.addCar({ ...details, firmId, year: Number(form.year), seats: Number(form.seats), documents })
      toast(editing ? t("edit.saved", { name: car.plate }) : t("ops.cars.added", { plate: car.plate }))
      onSaved(car)
    } catch (caught) {
      toast(errorText(caught, t("ops.actionFailed")))
      setBusy(false)
    }
  }

  return (
    <Dialog title={editing ? t("edit.carTitle", { plate: editing.plate }) : t("ops.cars.add")} description={editing ? undefined : t("ops.cars.addDetail")} onClose={onClose} closeLabel={t("common.close")} wide>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void submit(event)}>
        <Field id="car-plate" label={t("ops.cars.plate")} hint={t("ops.cars.plateHint")}>
          <Input id="car-plate" required autoCapitalize="characters" value={form.plate} onChange={set("plate")} />
        </Field>
        <Field id="car-firm" label={t("ops.cars.firm")}>
          <Select id="car-firm" value={form.firmId} onChange={set("firmId")} disabled={Boolean(editing) || data.firms.length === 1}>
            {data.firms.map((firm) => (
              <option key={firm.id} value={firm.id}>
                {firm.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="car-make" label={t("ops.cars.make")}>
          <Input id="car-make" required value={form.make} onChange={set("make")} />
        </Field>
        <Field id="car-model" label={t("ops.cars.model")}>
          <Input id="car-model" required value={form.model} onChange={set("model")} />
        </Field>
        <Field id="car-colour" label={t("ops.cars.colour")}>
          <Input id="car-colour" required value={form.colour} onChange={set("colour")} />
        </Field>
        <Field id="car-power" label={t("ops.cars.power")}>
          <Select id="car-power" value={form.power} onChange={set("power")}>
            <option value="electric">{t("ops.power.electric")}</option>
            <option value="fuel">{t("ops.power.fuel")}</option>
          </Select>
        </Field>
        <Field id="car-year" label={t("ops.cars.year")}>
          <Input id="car-year" required type="number" min={2000} step={1} value={form.year} onChange={set("year")} />
        </Field>
        <Field id="car-seats" label={t("ops.cars.seats")}>
          <Input id="car-seats" required type="number" min={1} max={8} step={1} value={form.seats} onChange={set("seats")} />
        </Field>
        <Field id="car-zone" label={t("ops.drivers.zone")} className="sm:col-span-2">
          <Select id="car-zone" value={form.zone} onChange={set("zone")}>
            {places.map((place) => (
              <option key={place.id} value={place.id}>
                {place.name}
              </option>
            ))}
          </Select>
        </Field>
        {editing ? (
          <Field id="car-availability" label={t("edit.availability")} hint={editing.availability === "in_use" ? t("edit.inUseHint") : undefined} className="sm:col-span-2">
            <Select id="car-availability" value={form.availability} onChange={set("availability")} disabled={editing.availability === "in_use"}>
              {(editing.availability === "in_use" ? ["in_use"] : ["available", "out_of_service"]).map((value) => (
                <option key={value} value={value}>
                  {t(`ops.availability.${value}` as TranslationKey)}
                </option>
              ))}
            </Select>
          </Field>
        ) : (
          <DocumentInputs idPrefix="car-doc" types={carDocumentTypes} values={documents} onChange={(type, value) => setDocuments((current) => ({ ...current, [type]: value }))} />
        )}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t("ops.form.cancel")}
          </Button>
          <Button type="submit" className="min-h-11" disabled={busy}>
            {busy ? t("common.saving") : editing ? t("edit.save") : t("ops.cars.save")}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

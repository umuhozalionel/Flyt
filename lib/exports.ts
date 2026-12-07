import type { CsvCell } from "./csv"
import { placeName, tripPlaceLabel } from "./places"
import type { pilotReport } from "./report"
import { KIGALI_TZ } from "./time"
import type { Car, Company, CompanyInvoice, Driver, EventExportRow, FeeInvoice, Firm, Rider, Trip } from "./types"

// CSV exports for Ops (trips, invoices, pilot report, and the selected rows of the Ops tables), for RRA and RURA. Pure functions so tests can check every figure.
// Money is whole Rwf, without "Rwf" or separators, so spreadsheets can add it up. Times are Kigali time.
// Rider names and phone numbers are left out: these files go to tax and transport offices.

export interface CsvTable { header: string[]; rows: CsvCell[][] }

const stamp = new Intl.DateTimeFormat("en-CA", { timeZone: KIGALI_TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })

/** "2026-11-20 14:05" in Kigali time. */
export function kigaliStamp(value: string | undefined) {
  if (!value) return ""
  return stamp.format(new Date(value)).replace(",", "")
}

export function tripsCsv(trips: Trip[], ref: { firms: Firm[]; drivers: Driver[]; cars: Car[]; companies: Company[] }): CsvTable {
  const name = <T extends { id: string }>(list: T[], id: string | undefined, pick: (item: T) => string) => {
    const item = id ? list.find((row) => row.id === id) : undefined
    return item ? pick(item) : ""
  }
  return {
    header: ["Trip", "Booked (Kigali)", "Completed (Kigali)", "Type", "Status", "Firm", "Driver", "Car plate", "Company", "Pickup", "Drop-off", "Km", "Fare (Rwf)", "Flyt fee (Rwf)", "Firm keeps (Rwf)", "Payment method", "Payment status", "Receipt", "Price plan"],
    rows: trips.map((trip) => [
      trip.id,
      kigaliStamp(trip.createdAt),
      kigaliStamp(trip.completedAt),
      trip.type,
      trip.status,
      name(ref.firms, trip.firmId, (firm) => firm.name),
      name(ref.drivers, trip.driverId, (driver) => driver.name),
      name(ref.cars, trip.carId, (car) => car.plate),
      name(ref.companies, trip.companyId, (company) => company.name),
      tripPlaceLabel(trip, "pickup"),
      tripPlaceLabel(trip, "dropoff"),
      trip.distanceKm,
      trip.fare,
      trip.platformFee,
      trip.fare - trip.platformFee,
      trip.paymentMethod,
      trip.paymentStatus,
      trip.receiptNo ?? "",
      trip.planName,
    ]),
  }
}

export function feeInvoicesCsv(invoices: FeeInvoice[], firms: Firm[]): CsvTable {
  return {
    header: ["Invoice", "Period", "Firm", "Firm TIN", "RURA licence", "Trips", "Fares (Rwf)", "Flyt fee (Rwf)", "Adjustment lines", "Status"],
    rows: invoices.map((invoice) => {
      const firm = firms.find((item) => item.id === invoice.firmId)
      return [invoice.id, invoice.period, firm?.name ?? invoice.firmId, firm?.tin ?? "", firm?.ruraLicenceNo ?? "", invoice.tripCount, invoice.faresTotal, invoice.feeTotal, invoice.adjustments.length, invoice.status]
    }),
  }
}

export function companyInvoicesCsv(invoices: CompanyInvoice[], companies: Company[]): CsvTable {
  return {
    header: ["Invoice", "Period", "Company", "Trips", "Total (Rwf)", "Adjustment lines", "Status"],
    rows: invoices.map((invoice) => [invoice.id, invoice.period, companies.find((item) => item.id === invoice.companyId)?.name ?? invoice.companyId, invoice.tripCount, invoice.total, invoice.adjustments.length, invoice.status]),
  }
}

/** One row per measure, one column per price plan, the same figures as the Pilot report screen. */
export function pilotReportCsv(report: ReturnType<typeof pilotReport>): CsvTable {
  const plans = report.plans
  const row = (label: string, pick: (plan: (typeof plans)[number]) => CsvCell): CsvCell[] => [label, ...plans.map(pick)]
  return {
    header: ["Measure", ...plans.map((plan) => plan.period.plan)],
    rows: [
      row("From (Kigali day)", (plan) => plan.period.from),
      row("To (Kigali day)", (plan) => plan.period.to),
      row("Days", (plan) => plan.period.days),
      row("Trips booked", (plan) => plan.booked),
      row("Trips completed", (plan) => plan.completed),
      row("Fares of completed trips (Rwf)", (plan) => plan.fares),
      row("Trips per car per day", (plan) => plan.tripsPerCarPerDay),
      row("Fares per car per day (Rwf)", (plan) => plan.faresPerCarPerDay),
      row("Riders", (plan) => plan.riders),
      row("Repeat customers", (plan) => plan.repeatRiders),
      row("Repeat customers (%)", (plan) => plan.repeatPercent),
      row("Shared commute runs", (plan) => plan.sharedRuns),
      row("Seats filled per shared run", (plan) => plan.seatsPerSharedTrip),
      row("Average wait (minutes)", (plan) => plan.avgWaitMinutes),
      row("Cancelled trips", (plan) => plan.cancelled),
      row("Cancellations (%)", (plan) => plan.cancellationPercent),
      row("Receipts issued", (plan) => plan.receipts),
      row("Incidents", (plan) => plan.incidents),
    ],
  }
}

const nameOf = <T extends { id: string; name: string }>(list: T[], id: string | undefined) => (id ? (list.find((item) => item.id === id)?.name ?? id) : "")

/** Phase 11 bulk action: the selected drivers. Phone numbers are left out (the file may leave Ops). */
export function driversCsv(drivers: Driver[], ref: { firms: Firm[]; cars: Car[] }): CsvTable {
  return {
    header: ["Driver", "Name", "Firm", "Car plate", "Presence", "Approval", "Zone", "Rating", "Documents expiring first"],
    rows: drivers.map((driver) => [
      driver.id,
      driver.name,
      nameOf(ref.firms, driver.firmId),
      ref.cars.find((car) => car.id === driver.carId)?.plate ?? "",
      driver.status,
      driver.approval,
      placeName(driver.zone),
      driver.rating,
      driver.documents.map((doc) => doc.expiryDate).filter(Boolean).sort()[0] ?? "",
    ]),
  }
}

export function carsCsv(cars: Car[], firms: Firm[]): CsvTable {
  return {
    header: ["Car", "Plate", "Firm", "Make", "Model", "Colour", "Year", "Seats", "Power", "Availability", "Zone"],
    rows: cars.map((car) => [car.id, car.plate, nameOf(firms, car.firmId), car.make, car.model, car.colour, car.year, car.seats, car.power, car.availability, placeName(car.zone)]),
  }
}

export function firmsCsv(firms: Firm[]): CsvTable {
  return {
    header: ["Firm", "Name", "Type", "RURA licence", "Licence expiry", "TIN", "Flyt fee (%)", "Hourly rate (Rwf)", "Daily rate (Rwf)", "Status"],
    rows: firms.map((firm) => [firm.id, firm.name, firm.type, firm.ruraLicenceNo, firm.licenceExpiry, firm.tin, firm.feePercent, firm.hourlyRate ?? "", firm.dailyRate ?? "", firm.status]),
  }
}

export function companiesCsv(companies: Company[]): CsvTable {
  return {
    header: ["Company", "Name", "Contact", "Staff", "Status"],
    rows: companies.map((company) => [company.id, company.name, company.contactName, company.staffCount, company.status]),
  }
}

/** Riders: no names or phone numbers, only what Ops needs to count. */
export function ridersCsv(riders: Rider[], ref: { companies: Company[]; trips: Trip[] }): CsvTable {
  return {
    header: ["Customer", "Company", "Language", "Joined (Kigali)", "Trips"],
    rows: riders.map((rider) => [rider.id, nameOf(ref.companies, rider.companyId), rider.language, kigaliStamp(rider.createdAt), ref.trips.filter((trip) => trip.riderId === rider.id).length]),
  }
}

/** Phase 13: the anonymised events export. People and trips are codes; the event's details are one JSON column. */
export function eventsCsv(rows: EventExportRow[]): CsvTable {
  return {
    header: ["Time (Kigali)", "Kind", "Trip code", "Firm", "Driver code", "Customer code", "Details"],
    rows: rows.map((row) => [kigaliStamp(row.at), row.kind, row.trip ?? "", row.firm ?? "", row.driver ?? "", row.rider ?? "", JSON.stringify(row.data)]),
  }
}

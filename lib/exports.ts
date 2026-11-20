import type { CsvCell } from "./csv"
import { placeName } from "./places"
import type { pilotReport } from "./report"
import { KIGALI_TZ } from "./time"
import type { Car, Company, CompanyInvoice, Driver, FeeInvoice, Firm, Trip } from "./types"

// CSV exports for Ops (trips, invoices, pilot report), for RRA and RURA. Pure functions so tests can check every figure.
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
      placeName(trip.pickup),
      placeName(trip.dropoff),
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
      row("Repeat riders", (plan) => plan.repeatRiders),
      row("Repeat riders (%)", (plan) => plan.repeatPercent),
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

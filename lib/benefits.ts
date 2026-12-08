import { kigaliMonth } from "./time"
import type { Company, CompanyBenefit, PaymentMethod, PaymentStatus, Rider, Trip, TripType } from "./types"

// Step 10: who pays what. The same rules run in Postgres (supabase/migrations/20261208000400_companies_commutes.sql:
// app.benefit_split, app.benefit_used, app.benefit_for, app.split_fare). The split is fixed when the trip is booked.

const KIGALI_OFFSET_MS = 2 * 60 * 60 * 1000

/** Kigali hour (0 to 23) and ISO weekday (1 = Monday ... 7 = Sunday) of a moment. */
export function kigaliHourAndDay(at: string | Date) {
  const local = new Date(new Date(at).getTime() + KIGALI_OFFSET_MS)
  const day = local.getUTCDay()
  return { hour: local.getUTCHours(), day: day === 0 ? 7 : day }
}

/**
 * The company's part of a fare: 0 when the benefit does not cover this ride (ride type, Kigali hour or day,
 * trips used up this month); a % is rounded to the nearest Rwf (halves up); never more than the fare, nor more
 * than what is left of the monthly Rwf limit.
 */
export function benefitSplit(fare: number, benefit: CompanyBenefit | undefined, usedRwf: number, usedTrips: number, type: TripType, at: string | Date) {
  if (!benefit || !benefit.active || fare <= 0) return 0
  if (benefit.rideTypes?.length && !benefit.rideTypes.includes(type)) return 0
  const { hour, day } = kigaliHourAndDay(at)
  if (benefit.hoursFrom != null && benefit.hoursTo != null && !(hour >= benefit.hoursFrom && hour < benefit.hoursTo)) return 0
  if (benefit.days?.length && !benefit.days.includes(day)) return 0
  if (benefit.monthlyLimitTrips != null && usedTrips >= benefit.monthlyLimitTrips) return 0
  let part = benefit.kind === "full" ? fare : benefit.kind === "percent" ? Math.floor((fare * benefit.value + 50) / 100) : Math.min(benefit.value, fare)
  if (benefit.monthlyLimitRwf != null) part = Math.min(part, Math.max(benefit.monthlyLimitRwf - usedRwf, 0))
  return Math.min(part, fare)
}

const cancelled: Trip["status"][] = ["cancelled_by_rider", "cancelled_by_driver", "no_driver_found"]

/** What the company already paid for this person this Kigali month (trips not cancelled and not void). */
export function benefitUsed(trips: Trip[], riderId: string, companyId: string, at: string | Date) {
  const month = kigaliMonth(at)
  const mine = trips.filter(
    (trip) =>
      trip.riderId === riderId && trip.companyId === companyId && companyPart(trip) > 0 && !trip.voidedAt && !cancelled.includes(trip.status) && kigaliMonth(trip.scheduledFor ?? trip.createdAt) === month,
  )
  return { rwf: mine.reduce((total, trip) => total + companyPart(trip), 0), trips: mine.length }
}

/** The benefit that applies to a person: their staff group, else their company's first active one. */
export function benefitFor(rider: Pick<Rider, "companyId" | "benefitId">, benefits: CompanyBenefit[]) {
  const active = benefits
    .filter((benefit) => benefit.companyId === rider.companyId && benefit.active)
    .sort((a, b) => Number(b.id === rider.benefitId) - Number(a.id === rider.benefitId) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  return active[0]
}

/** The company's part of a trip. Older trips have no split: company account = the company pays it all. */
export const companyPart = (trip: Pick<Trip, "companyPays" | "paymentMethod" | "fare">) => trip.companyPays ?? (trip.paymentMethod === "company_account" ? trip.fare : 0)
/** The customer's part of a trip. */
export const customerPart = (trip: Pick<Trip, "companyPays" | "customerPays" | "paymentMethod" | "fare">) => trip.customerPays ?? trip.fare - companyPart(trip)

export interface SplitInput {
  fare: number
  type: TripType
  paymentMethod: PaymentMethod
  at: string | Date
  rider: Pick<Rider, "id" | "companyId" | "benefitId">
  company?: Pick<Company, "id" | "status" | "archivedAt">
  benefits: CompanyBenefit[]
  trips: Trip[]
  /** Shared commute: the route is public (customer pays) or a company's (company pays). */
  publicRoute?: boolean
  publicRidesOn?: boolean
}
export interface Split { companyPays: number; customerPays: number; companyId?: string; paymentMethod: PaymentMethod; paymentStatus: PaymentStatus }

/** Who pays what for a new booking (app.split_fare). Throws the same messages as Postgres. */
export function splitFare(input: SplitInput): Split {
  const { fare, rider, company } = input
  let part = 0
  if (input.type === "shared_commute") {
    if (input.publicRoute) {
      if (!input.publicRidesOn) throw new Error("Public shared rides are not open yet")
      part = 0
    } else part = fare
  } else if (company && company.status === "active" && !company.archivedAt) {
    const benefit = benefitFor(rider, input.benefits)
    if (!benefit) part = input.paymentMethod === "company_account" ? fare : 0
    else {
      const used = benefitUsed(input.trips, rider.id, company.id, input.at)
      part = benefitSplit(fare, benefit, used.rwf, used.trips, input.type, input.at)
      if (input.paymentMethod === "company_account" && part === 0) throw new Error("Your company benefit does not cover this ride. Pick MoMo or Airtel")
      if (input.paymentMethod === "company_account" && part < fare) throw new Error(`Your company pays Rwf ${part} of this ride. Pick MoMo or Airtel for your part`)
    }
  } else if (input.paymentMethod === "company_account") throw new Error("Your company account is not active")
  const customerPays = fare - part
  let paymentMethod = input.paymentMethod
  let paymentStatus: PaymentStatus = "pending"
  if (customerPays === 0 && fare > 0) {
    paymentMethod = "company_account"
    paymentStatus = "billed_to_company"
  } else if (paymentMethod === "company_account") paymentMethod = "momo"
  return { companyPays: part, customerPays, companyId: part > 0 ? rider.companyId : undefined, paymentMethod, paymentStatus }
}

/** A fare corrected or voided later (app.keep_split): a company that paid all keeps paying all; otherwise its part stays (capped). */
export function keepSplit(trip: Pick<Trip, "companyPays" | "customerPays" | "paymentMethod" | "fare">, newFare: number) {
  const company = companyPart(trip)
  const customer = customerPart(trip)
  const companyPays = customer === 0 && company > 0 ? newFare : Math.min(company, newFare)
  return { companyPays, customerPays: newFare - companyPays }
}

/** A short line for the customer: what the company pays and what they pay. */
export const benefitLabel = (benefit: Pick<CompanyBenefit, "kind" | "value">) =>
  benefit.kind === "full" ? "full" : benefit.kind === "percent" ? `${benefit.value}%` : `Rwf ${benefit.value.toLocaleString("en-US")}`

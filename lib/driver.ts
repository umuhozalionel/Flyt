import { kigaliDay, kigaliMonth } from "./time"
import { activeStatuses } from "./trip-rules"
import type { Rider, Tip, Trip } from "./types"

// Rules and figures for the driver app. Pure functions, so tests can check them.

/** What a driver may see about the rider on a trip. The phone number only while the trip is active (assigned to the end of the trip). */
export interface RiderForDriver { firstName: string; phone?: string; rating?: number; tripCount: number }

export function riderForDriver(trip: Trip, rider: Rider | undefined, riderTrips: Trip[]): RiderForDriver {
  const rated = riderTrips.filter((item) => item.status === "completed" && item.driverRating != null)
  const rating = rated.length ? Math.round((rated.reduce((sum, item) => sum + item.driverRating!, 0) / rated.length) * 10) / 10 : undefined
  return {
    firstName: rider?.name.split(/\s+/)[0] ?? "",
    phone: rider && activeStatuses.includes(trip.status) ? rider.phone : undefined,
    rating,
    tripCount: riderTrips.filter((item) => item.status === "completed").length,
  }
}

/** Monday (Kigali calendar) of the week a "YYYY-MM-DD" day is in. */
export function weekStart(day: string) {
  const date = new Date(`${day}T00:00:00Z`)
  const back = (date.getUTCDay() + 6) % 7
  return new Date(date.getTime() - back * 86_400_000).toISOString().slice(0, 10)
}

/** fares: the driver's completed trips. tips: what riders said they sent by MoMo (Flyt never holds it). */
export interface EarningsPeriod { trips: number; fares: number; tips: number }
export interface DriverEarnings { today: EarningsPeriod; week: EarningsPeriod; month: EarningsPeriod }

/** Fares and tips for today, this week (from Monday) and this month, in Kigali time. A tip counts on the day the rider sent it. */
export function driverEarnings(trips: Trip[], driverId: string, now: Date = new Date(), tips: Tip[] = []): DriverEarnings {
  const today = kigaliDay(now)
  const monday = weekStart(today)
  const month = kigaliMonth(now)
  const done = trips.filter((trip) => trip.driverId === driverId && trip.status === "completed" && !trip.voidedAt && trip.completedAt)
  const mine = tips.filter((tip) => tip.driverId === driverId)
  const inToday = (at: string) => kigaliDay(at) === today
  const inWeek = (at: string) => kigaliDay(at) >= monday && kigaliDay(at) <= today
  const inMonth = (at: string) => kigaliMonth(at) === month
  const sum = (inPeriod: (at: string) => boolean): EarningsPeriod => {
    const rows = done.filter((trip) => inPeriod(trip.completedAt!))
    return { trips: rows.length, fares: rows.reduce((total, trip) => total + trip.fare, 0), tips: mine.filter((tip) => inPeriod(tip.riderSentAt)).reduce((total, tip) => total + tip.amount, 0) }
  }
  return { today: sum(inToday), week: sum(inWeek), month: sum(inMonth) }
}

const pastStatuses: Trip["status"][] = ["completed", "cancelled_by_rider", "cancelled_by_driver", "no_driver_found"]
const currentStatuses: Trip["status"][] = ["driver_arriving", "driver_arrived", "in_progress"]

/**
 * The driver's Trips tab. current: the active trip. incoming: trips with an open offer to
 * this driver, and scheduled rides given to them that are still ahead. past: completed and cancelled, newest first.
 */
export function driverTripLists(trips: Trip[], driverId: string, pendingOfferTripIds: string[] = [], now: number = Date.now()) {
  const mine = trips.filter((trip) => trip.driverId === driverId)
  // A scheduled ride accepted ahead of time stays in Incoming until its pickup time.
  const ahead = (trip: Trip) => !!trip.scheduledFor && Date.parse(trip.scheduledFor) > now && ["scheduled", "assigned", "driver_arriving"].includes(trip.status)
  const current = mine.find((trip) => currentStatuses.includes(trip.status) && !ahead(trip))
  const incoming = mine
    .filter((trip) => trip !== current && ((trip.status === "assigned" && pendingOfferTripIds.includes(trip.id)) || ahead(trip)))
    .sort((a, b) => (a.scheduledFor ?? a.createdAt).localeCompare(b.scheduledFor ?? b.createdAt))
  const ended = (trip: Trip) => trip.completedAt ?? trip.cancelledAt ?? trip.updatedAt
  const past = mine.filter((trip) => pastStatuses.includes(trip.status)).sort((a, b) => ended(b).localeCompare(ended(a)))
  return { incoming, current, past }
}

/** Google Maps directions link to a place, opened from the driver app. */
export function directionsUrl(place: { lat?: number; lng?: number; name: string }) {
  const destination = place.lat != null && place.lng != null ? `${place.lat},${place.lng}` : `${place.name}, Kigali`
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`
}

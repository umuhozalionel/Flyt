import type { TripAssignment } from "@/lib/api"
import type { GeoPoint, PaymentMethod, PlaceId, TripType } from "@/lib/types"

export type Screen = "home" | "book" | "finding" | "trip" | "complete" | "receipt" | "trips" | "detail" | "account" | "places" | "contacts" | "signin" | "pick"

export interface BookingDraft {
  /** The nearest of our places to each point (kept in step with the points). */
  pickup: PlaceId
  dropoff: PlaceId
  /** Step 4: the points picked on the map, with the address shown. */
  pickupAt: GeoPoint
  dropoffAt: GeoPoint
  type: TripType
  payment: PaymentMethod
  schedule: boolean
  scheduledFor: string
  hireQuantity: number
}

export type { TripAssignment }

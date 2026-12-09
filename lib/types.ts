import type { LoginControls } from "./accounts"
// Shared data types. Every money value is a whole number of Rwandan francs (Rwf).
// Every timestamp is an ISO 8601 string in UTC; screens show it in Africa/Kigali time.

export type Language = "en" | "rw" | "fr"

/** A place id: one of our places (the 10 Kigali places to start with; Ops can add more). */
export type PlaceId = string

export interface Place { id: PlaceId; name: string; lat?: number; lng?: number; archivedAt?: string; archiveReason?: string }
export interface PlaceDistance { from: PlaceId; to: PlaceId; km: number }

/** flyt_direct: Flyt Ltd's own firm record, for sole drivers (behind the privateOwnerCars flag). */
export type FirmType = "taxi" | "rental" | "flyt_direct"
export type FirmStatus = "active" | "pending_licence" | "suspended"
export type PlatformFeePercent = 10 | 12 | 15
/** Step 10: applied = waiting for a platform admin; rejected; suspended = benefits and invites stop. */
export type CompanyStatus = "active" | "pending" | "applied" | "rejected" | "suspended"
export type DriverPresence = "offline" | "online" | "on_trip"
export type DriverApproval = "pending" | "approved" | "suspended"
export type CarAvailability = "available" | "in_use" | "out_of_service"
export type TripType = "private" | "shared_commute" | "hourly" | "daily" | "airport"
export type TripStatus =
  | "requested"
  | "scheduled"
  | "assigned"
  | "driver_arriving"
  | "driver_arrived"
  | "in_progress"
  | "completed"
  | "cancelled_by_rider"
  | "cancelled_by_driver"
  | "no_driver_found"
export type CancelledBy = "rider" | "driver" | "ops" | "system"
export type PaymentMethod = "momo" | "airtel" | "company_account"
export type PaymentStatus = "pending" | "paid" | "billed_to_company" | "failed"
export type DocumentType =
  | "driving_licence"
  | "national_id"
  | "criminal_record"
  | "professional_certificate"
  | "registration"
  | "inspection"
  | "insurance"
  /** Sole drivers: the car owner's written permission. */
  | "owner_permission"
/** Stored review state. The status shown to people is worked out from this and the expiry date. */
export type DocumentReview = "on_file" | "missing" | "pending_review" | "rejected"
/** Status shown in the UI (see documentStatus in lib/documents.ts). */
export type DocumentStatus = "valid" | "expiring_soon" | "expired" | "missing" | "pending_review" | "rejected"
export type OfferStatus = "pending" | "accepted" | "declined" | "expired"
export type InvoiceStatus = "draft" | "sent" | "paid"
export type IncidentType = "safety" | "complaint" | "damage" | "lost_item" | "other"
export type IncidentStatus = "open" | "investigating" | "closed"
export type AdminRole = "platform_admin" | "firm_admin" | "company_admin"
export type PlanName = "Baseline" | "Test"

export interface ComplianceDocument {
  id: string
  type: DocumentType
  expiryDate?: string
  review: DocumentReview
  /** Why Flyt Operations rejected the document. Shown to the driver. */
  rejectReason?: string
  /** A file was sent (Supabase only). Opened through a short-lived signed link. */
  hasFile?: boolean
}
export interface SavedPlace { id: string; label: string; placeId: PlaceId }
export interface EmergencyContact { id: string; name: string; phone: string }

export interface Rider extends LoginControls {
  id: string
  name: string
  phone: string
  /** Step 11: proven by SMS code (later, behind phoneVerification). Starts false; back to false when the phone changes. */
  phoneVerified?: boolean
  phoneVerifiedAt?: string
  language: Language
  /** Sign-in email (Step 3b). Older accounts may have none. */
  email?: string
  companyId?: string
  savedPlaces: SavedPlace[]
  emergencyContacts: EmergencyContact[]
  consentAt?: string
  createdAt: string
  /** Step 9: archived (hidden from lists, kept; platform admins can restore). */
  archivedAt?: string
  archiveReason?: string
  /** Step 9: suspended by a platform admin: cannot book. */
  suspendedAt?: string
  suspendReason?: string
  /** Step 10: the staff group (benefit) this person is in. */
  benefitId?: string
}

export interface Company {
  id: string
  name: string
  contactName: string
  phone: string
  staffCount: number
  status: CompanyStatus
  joinCode: string
  archivedAt?: string
  archiveReason?: string
  /** Step 10: from the application form. */
  tin?: string
  contactEmail?: string
  consentAt?: string
  appliedAt?: string
  decidedAt?: string
  decisionReason?: string
}

/** Step 10: what a company pays for a group of its staff. */
export type BenefitKind = "full" | "percent" | "amount"
export interface CompanyBenefit {
  id: string
  companyId: string
  name: string
  kind: BenefitKind
  /** percent: 1 to 100; amount: Rwf per trip; full: 0. */
  value: number
  monthlyLimitRwf?: number
  monthlyLimitTrips?: number
  /** Empty: every ride type. */
  rideTypes?: TripType[]
  /** Kigali hours, from (inclusive) to (exclusive). */
  hoursFrom?: number
  hoursTo?: number
  /** 1 = Monday ... 7 = Sunday. Empty: every day. */
  days?: number[]
  active: boolean
  createdAt: string
}

/** Step 10: a company asked a person (by email) to join as staff. */
export interface CompanyInvite {
  id: string
  companyId: string
  email: string
  benefitId?: string
  invitedBy?: string
  createdAt: string
  acceptedAt?: string
  declinedAt?: string
  revokedAt?: string
  riderId?: string
}

/** Step 10: a company application from /company/apply. */
export interface CompanyApplication { name: string; tin: string; contactName: string; contactEmail: string; phone: string; staffCount: number; consent: boolean }

export interface Firm {
  id: string
  name: string
  type: FirmType
  ruraLicenceNo: string
  licenceExpiry: string
  tin: string
  momoMerchantCode: string
  airtelMerchantCode: string
  feePercent: PlatformFeePercent
  hourlyRate?: number
  dailyRate?: number
  status: FirmStatus
  /** Riders may tip this firm's drivers by MoMo (drivers opt in). Off by default. */
  tipsEnabled?: boolean
  /** Automatic offers go to this firm's drivers. On unless Ops switched it off. */
  autoOffer?: boolean
  /** Step 10: the firm is VAT registered: receipts show "of which VAT". */
  vatRegistered?: boolean
  /** Step 9: archived (hidden from lists, kept; platform admins can restore). */
  archivedAt?: string
  archiveReason?: string
  /** Step 21: too many declined offers: no recruiting until then. */
  recruitBlockedUntil?: string
}

export interface Driver extends LoginControls {
  id: string
  firmId: string
  name: string
  phone: string
  /** Step 11: see Rider.phoneVerified. */
  phoneVerified?: boolean
  phoneVerifiedAt?: string
  /** Sign-in email. A firm can record it so the driver can sign in; the driver sets their password with an email code. */
  email?: string
  rating: number
  status: DriverPresence
  approval: DriverApproval
  zone: PlaceId
  carId?: string
  documents: ComplianceDocument[]
  /** Suspended while on a trip: the suspension takes effect when that trip ends. */
  suspendAfterTrip?: boolean
  /** The driver opted in to tips. */
  tipsOptIn?: boolean
  /** The driver's own MoMo number for tips. Shown to a rider only on the tip screen, for 24 hours after a trip. */
  tipMomoNumber?: string
  /** Step 6: when the driver's app was last seen (heartbeat, GPS or going online). Unseen for 2 minutes = no automatic offers. */
  lastSeenAt?: string
  /** Step 9: archived (hidden from lists, kept; platform admins can restore). */
  archivedAt?: string
  archiveReason?: string
  /** Step 21: "Open to offers" (off by default), what the driver wants and where. */
  openToOffers?: boolean
  openWants?: ("join" | "rent")[]
  openZones?: PlaceId[]
  openSince?: string
  /** Step 21: after a move, not open to offers again until then. */
  openBlockedUntil?: string
}

export interface Car {
  id: string
  firmId: string
  plate: string
  make: string
  model: string
  colour: string
  year: number
  seats: number
  power: "electric" | "fuel"
  availability: CarAvailability
  zone: PlaceId
  documents: ComplianceDocument[]
  /** Step 9: archived (hidden from lists, kept; platform admins can restore). */
  archivedAt?: string
  archiveReason?: string
}

/** A point the customer picked on the map (Step 4), with the address shown to them when they booked. */
export interface GeoPoint {
  lat: number
  lng: number
  address?: string
  /** Step 13: the place picked from search (name, area, district). Kept while the pin stays within 100 m of it. */
  name?: string
}

export interface Trip {
  id: string
  type: TripType
  riderId: string
  companyId?: string
  firmId: string
  driverId?: string
  carId?: string
  /** The nearest of our places to the pickup (zones, busy areas, commute routes). */
  pickup: PlaceId
  dropoff: PlaceId
  /** Step 4: the exact points picked. Trips booked before Step 4 have none and use their places. */
  pickupAt?: GeoPoint
  dropoffAt?: GeoPoint
  distanceKm: number
  /** Step 13: "road" when distanceKm came from openrouteservice, "estimated" for straight km x the road factor. */
  distanceSource?: DistanceSource
  /** Step 13: road minutes from openrouteservice (road km only). */
  routeMinutes?: number
  /** Hours for hourly hire, days for daily hire. */
  hireQuantity?: number
  scheduledFor?: string
  fare: number
  /** Step 10: who pays what, fixed at booking. companyPays + customerPays = fare. Older data: from paymentMethod. */
  companyPays?: number
  customerPays?: number
  platformFee: number
  planName: PlanName
  status: TripStatus
  paymentMethod: PaymentMethod
  paymentStatus: PaymentStatus
  receiptNo?: string
  riderRating?: number
  ratingTags?: string[]
  ratingComment?: string
  driverRating?: number
  cancelReason?: string
  cancelledBy?: CancelledBy
  commuteRouteId?: string
  createdAt: string
  updatedAt: string
  assignedAt?: string
  acceptedAt?: string
  arrivedAt?: string
  startedAt?: string
  completedAt?: string
  cancelledAt?: string
  /** The rider tapped "I have paid"; waiting for the driver or firm to confirm. */
  riderPaidAt?: string
  paidAt?: string
  /** Fare corrections made after the trip ended, oldest first. */
  corrections?: FareCorrection[]
  /** Automatic offers: how many drivers the system offered this trip to (at most 3). */
  autoOfferTries?: number
  /** "tries": no driver took it after 3 automatic offers; "ops": a person took the trip over. */
  autoOfferEnded?: "tries" | "ops"
  /** Step 7: the driver paused the trip (in progress only); the fare never changes. */
  pausedAt?: string
  /** Step 7: total seconds of pauses that have ended. */
  pausedSeconds?: number
  /** Step 9: archived (hidden from lists, kept; platform admins can restore). */
  archivedAt?: string
  archiveReason?: string
  /** Step 9: a note from Ops. */
  opsNote?: string
  /** Step 9: voided by a platform admin (fare 0, record kept, never archived). */
  voidedAt?: string
  voidReason?: string
  /** Step 9: the trip had an EBM receipt, so the firm must issue an EBM credit note. */
  ebmCreditNoteNeeded?: boolean
  ebmCreditNoteAt?: string
}

export interface JobOffer { id: string; tripId: string; driverId: string; status: OfferStatus; createdAt: string; expiresAt: string; /** Sent by the system (automatic offers), not by a person. */ auto?: boolean }

export interface CommuteRoute { id: string; /** Empty for a public route. */ companyId?: string; /** Step 10: any customer can book a seat (only while public shared rides are on). */ isPublic?: boolean; name: string; stops: PlaceId[]; departureTimes: string[]; seatsPerCar: number; riderIds: string[]; archivedAt?: string; archiveReason?: string; /** Step 9: paused: no new seats can be booked. */ paused?: boolean }

/** One trip on an invoice, at its fare and platform fee when the invoice was made. */
export interface InvoiceLine { tripId: string; fare: number; fee: number }
/**
 * A change to a trip from an earlier, already sent invoice (a corrected or voided fare).
 * Sent invoices never change, so the difference goes on the next invoice as an adjustment line.
 * fare and fee are the differences (negative when the trip now costs less).
 */
/** A correction of a trip on an earlier sent invoice (tripId, fromPeriod), or a credit line added by a platform admin (creditId, Step 9). */
export interface InvoiceAdjustment { tripId?: string; fromPeriod?: string; creditId?: string; fare: number; fee: number; reason: string }
/** Issued by Flyt Ltd to a firm for its platform fees. period is "YYYY-MM" in Kigali time. Totals include the adjustment lines. */
export interface FeeInvoice { id: string; firmId: string; period: string; tripCount: number; faresTotal: number; feeTotal: number; status: InvoiceStatus; lines: InvoiceLine[]; adjustments: InvoiceAdjustment[] }
export interface CompanyInvoice { id: string; companyId: string; period: string; tripCount: number; total: number; status: InvoiceStatus; lines: InvoiceLine[]; adjustments: InvoiceAdjustment[] }

/** A platform admin's correction to a completed trip's fare. A fare of 0 voids the trip. Kept as a record on the trip. */
export interface FareCorrection { at: string; byAdminId: string; fromFare: number; toFare: number; reason: string; /** The trip's fee rate, kept so a voided trip can be corrected again. */ feePercent: number; /** Set when the trip was voided. */ void?: boolean }

export interface Incident { id: string; tripId?: string; type: IncidentType; description: string; status: IncidentStatus; notes: string[]; reportedBy?: string; createdAt: string; archivedAt?: string; archiveReason?: string; /** Step 21: confirmed against the driver by a platform admin (counts in the driver's record). */ confirmedAt?: string; confirmedBy?: string }

export interface PricingPlan { name: PlanName; firstKm: number; perKm: number; sharedSeatPercent: number; isActive: boolean }
/** Fixed price for a trip between the airport and a place. No price means the private-ride formula is used. */
export interface AirportZone { placeId: PlaceId; price?: number }
export interface PricingConfig { plans: PricingPlan[]; airportZones: AirportZone[]; /** Step 13. Missing on older local data. */ tariff?: Tariff }

/** Step 13: where a trip's km came from. */
export type DistanceSource = "road" | "estimated"

/**
 * Step 13: the RURA taxi tariff the prices follow. The ordinary first-km and per-km prices are the active plan's;
 * the tariff adds its name and date, the airport prices (used when no zone price applies) and the waiting rule.
 */
export interface Tariff {
  name: string
  /** "YYYY-MM-DD", the date of RURA's decision. */
  decidedOn?: string
  airportFirstKm?: number
  airportPerKm?: number
  /** Waiting: free minutes, then waitingBlockRwf for each started block of waitingBlockMinutes. Charged only with the live meter (Step 14). */
  waitingFreeMinutes: number
  waitingBlockMinutes: number
  waitingBlockRwf: number
}

/** Step 13: a place found by name (Photon, via our server), or one of ours, saved or recent. */
export interface PlaceHit {
  name: string
  area?: string
  district?: string
  lat: number
  lng: number
  /** Search fix: our own place's id (OpenStreetMap n.., w.., r.., or p:.. for a picked one). */
  id?: string
  /** Search fix: where the result came from: our own places, Photon or Nominatim. */
  source?: "flyt" | "photon" | "nominatim"
}

/** Step 13: road distance between two points, or "estimated" when routing is not available. */
export type RouteResult = { source: "road"; km: number; minutes: number } | { source: "estimated" }

export interface AdminUser extends LoginControls {
  id: string
  name: string
  /** Older team rows were added by phone; new ones are invited by email. */
  phone?: string
  /** Step 11: see Rider.phoneVerified. */
  phoneVerified?: boolean
  phoneVerifiedAt?: string
  /** Team members sign in with a code sent to this email. */
  email?: string
  role: AdminRole
  firmId?: string
  companyId?: string
  /** false: access is turned off. */
  active?: boolean
  deactivatedAt?: string
  /** Step 9: archived (hidden from lists, kept; platform admins can restore). */
  archivedAt?: string
  archiveReason?: string
}

/** One audit log row: who changed what and when. Written by the database (or the local store), never edited. */
export interface AuditEntry {
  id: string
  at: string
  actorName: string
  actorRole: string
  action: "added" | "changed" | "removed" | "viewed"
  /** The table or kind of record, e.g. "firms", "pricing_plans", "admins". */
  entity: string
  entityId: string
  /** For a change: { field: { from, to } }. For an add or remove: the record's fields. */
  changes: Record<string, unknown>
}

export interface CronJobHealth { name: string; schedule: string; active: boolean; lastRun?: string; lastStatus?: string; lastMessage?: string }
export interface SystemHealth {
  database: boolean
  checkedAt: string
  /** The newest database migration applied, e.g. "20261120000600". */
  migration?: string
  cronJobs: CronJobHealth[]
  push: { configured: boolean; subscriptions: number }
  errors: { at: string; source: string; message: string }[]
}

export interface PushSettings { functionUrl?: string; secretSet: boolean; subscriptions: number }

// ── Additions (Phase 6B): notifications, chat, sharing, lost and found, favourites, preferences,
// busy areas, bonuses, points, tips, verified badge. All free and code-only.

export type NotificationType =
  | "offer_new"
  | "trip_changed"
  | "trip_cancelled_by_rider"
  | "trip_cancelled_by_ops"
  | "scheduled_reminder"
  | "document_expiring_30"
  | "document_expiring_7"
  | "document_approved"
  | "document_rejected"
  | "account_approved"
  | "account_suspended"
  | "payment_confirmed"
  | "driver_assigned"
  | "driver_arriving"
  | "driver_arrived"
  | "trip_started"
  | "receipt_ready"
  | "invoice_sent"
  | "incident_opened"
  | "request_waiting"
  | "chat_message"
  | "trip_paused_long"
  | "recruit_offer"
  | "recruit_answer"
  | "recruit_move_done"

export interface AppNotification { id: string; type: NotificationType; title: string; body: string; link?: string; tripId?: string; createdAt: string; readAt?: string }

/** Who is looking: the mock needs it (it has no sign-in sessions); Supabase uses the signed-in person instead. */
export interface Viewer { kind: "rider" | "driver" | "admin"; id: string }

export type ChatChannel = "rider_driver" | "company_driver"
export type ChatSender = "rider" | "driver" | "company"
export interface ChatMessage { id: string; tripId: string; channel: ChatChannel; sender: ChatSender; senderId: string; body: string; quickReply: boolean; createdAt: string }

export interface DriverPreferences { driverId: string; rideTypes: TripType[]; headingHomeZone?: PlaceId; headingHomeUntil?: string }
export interface FavouriteDriver { riderId: string; driverId: string; createdAt: string }
/** Why a waiting request is not one this driver can be offered now (Step 6). */
export type BusyReason = "dispatch_only" | "ride_type" | "hire_firm" | "firm_off" | "heading_home" | "already_offered"
/**
 * Waiting requests per pickup zone. waiting = requests this driver could be offered now (the same checks as automatic
 * offers); notForYou = the others, with the most common reason. Ops and firm admins see every request as waiting.
 */
export interface BusyArea { zone: PlaceId; waiting: number; notForYou?: number; reason?: BusyReason }

/** A free car for the map: an opaque key and its zone. No driver, car or firm details. */
export interface FreeCar { key: string; zone: PlaceId }

/** The public trip-sharing page: no phone numbers, no fare. */
export interface SharedTripView {
  status: TripStatus
  type: TripType
  pickup: PlaceId
  dropoff: PlaceId
  pickupAt?: GeoPoint
  dropoffAt?: GeoPoint
  acceptedAt?: string
  arrivedAt?: string
  startedAt?: string
  pickupEtaMinutes?: number
  driverFirstName?: string
  car?: { plate: string; make: string; model: string; colour: string }
  /** Step 7: paused now, and the pauses so far. */
  pausedAt?: string
  pausedSeconds?: number
  /** Step 19: the trip's km, to estimate where the car is when there is no GPS. */
  distanceKm?: number
  /** Steps 7 and 19: the driver's last position, up to 10 minutes old ("Live" only while under 30 seconds). */
  position?: { lat: number; lng: number; speedMps?: number; at: string }
}

export type LostItemStatus = "open" | "found" | "returned" | "not_found"
export interface LostItem { id: string; tripId: string; riderId: string; incidentId: string; description: string; status: LostItemStatus; chatOpenUntil: string; createdAt: string }

export type BonusPeriod = "day" | "week" | "month"
export interface BonusTarget { id: string; name: string; metric: "completed_trips"; period: BonusPeriod; target: number; firmId?: string; active: boolean; createdAt: string }
export interface BonusProgress { targetId: string; name: string; period: BonusPeriod; target: number; done: number }

export interface AppSettings {
  bonusesEnabled: boolean
  pointsPer1000Rwf: number
  pointsRedemptionEnabled: boolean
  requestWaitingMinutes: number
  scheduledReminderMinutes: number
  /** Straight-line GPS km times this = road km to a pickup (Phase 10). 1.0 to 2.0, tuned after the pilot. */
  gpsRoadFactor: number
  /** Phase 13: days the events log is kept, 30 to 730. */
  eventsKeepDays: number
  /** "Now" bookings are offered to the best driver automatically. Each firm can also be switched off. */
  autoOfferEnabled: boolean
  /** Step 6: how long a driver has to answer an offer, 20 to 600 seconds (default 160). */
  offerSeconds: number
  /** Step 6: drivers the system tries before the trip waits in the Dispatch queue, 1 to 20 (default 5). */
  autoOfferMaxTries: number
  /** Step 6: set drivers offline when their app has not been seen for 2 minutes. Platform admins only; default off. */
  offlineWhenUnseen: boolean
  /** Step 10: VAT rate in % (default 18). */
  vatRate: number
  /** Step 10: fares already include VAT (receipts show "of which VAT"). */
  vatIncluded: boolean
}

/** Phase 13: what kind of thing happened. */
export type EventKind = "trip_status" | "offer_expired" | "incident_reported" | "document_reviewed" | "driver_approval" | "trip_paused" | "trip_resumed"

/**
 * Phase 13: one thing that happened, for later AI features and reports. Written only by the database (or the local
 * store). No names, phone numbers, free text or GPS: only ids, statuses, places and Rwf amounts.
 */
export interface FlytEvent {
  id: string
  at: string
  kind: EventKind
  tripId?: string
  firmId?: string
  driverId?: string
  riderId?: string
  data: Record<string, string | number | boolean | null>
}

/** Phase 13: an event in the anonymised export. People and trips are codes; the same person always gets the same code. */
export interface EventExportRow {
  at: string
  kind: EventKind
  trip?: string
  firm?: string
  driver?: string
  rider?: string
  data: FlytEvent["data"]
}

/** A driver's last GPS position (Phase 10). Kept only while they are online or on a trip. */
export interface DriverPosition { driverId: string; lat: number; lng: number; accuracyM?: number; heading?: number; speedMps?: number; at: string }
/** One point of a trip's route, kept 30 days for incidents. */
export interface RoutePoint { tripId: string; lat: number; lng: number; at: string }
export interface PositionInput { lat: number; lng: number; accuracy?: number; heading?: number; speed?: number }

export interface RewardPointsEntry { tripId?: string; points: number; reason: string; createdAt: string }
export interface RewardPoints { total: number; entries: RewardPointsEntry[] }

export interface TipDetails { driverFirstName: string; momoNumber: string; until: string; alreadyTipped: boolean }
export interface Tip { id: string; tripId: string; riderId: string; driverId: string; amount: number; riderSentAt: string; /** The driver marked it received. */ driverReceivedAt?: string }

export interface PushSubscriptionInput { endpoint: string; p256dh: string; auth: string }

/** Step 9: the kinds of record a platform admin can archive and restore. */
export type ArchiveKind = "firm" | "driver" | "car" | "customer" | "company" | "route" | "place" | "incident" | "trip" | "admin"
/** Step 9: what Ops can change on a trip. Fare stays as booked. */
export interface TripEdit { scheduledFor?: string; pickup?: PlaceId; dropoff?: PlaceId; opsNote?: string }
/** Step 9: a credit (negative) or charge line a platform admin adds to a firm's fee invoice or a company invoice. */
export interface InvoiceCredit { id: string; kind: "fee" | "company"; targetId: string; period: string; fare: number; fee: number; reason: string; createdAt: string; createdBy?: string }
/** Step 9: a price plan change that starts at a set time. */
export interface PricingChange { id: string; planName: PlanName; firstKm: number; perKm: number; sharedSeatPercent: number; startsAt: string; reason: string; createdAt: string; createdBy?: string; appliedAt?: string; cancelledAt?: string }

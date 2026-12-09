import type { AccountKind, LoginAccount } from "../accounts"
import type { ComplianceItem, ComplianceStatus, FeatureSwitch, FeatureSwitches, RegulatedFeature } from "../compliance"
import type { RiderForDriver } from "../driver"
import type { DriverScore, DriverStats, MyRecord, RecruitActivity, RecruitOfferInput, RecruitRow, RecruitSettings, RecruitWant } from "../recruiting"
import type { FareQuote } from "../pricing"
import type {
  ArchiveKind,
  InvoiceCredit,
  PricingChange,
  TripEdit,
  DriverPosition,
  GeoPoint,
  PositionInput,
  RoutePoint,
  AdminUser,
  FirmType,
  AirportZone,
  Car,
  CancelledBy,
  CommuteRoute,
  ComplianceDocument,
  DocumentType,
  DriverApproval,
  Company,
  CompanyApplication,
  CompanyBenefit,
  CompanyInvite,
  CompanyInvoice,
  Driver,
  DriverPresence,
  EmergencyContact,
  FeeInvoice,
  Firm,
  Incident,
  IncidentStatus,
  InvoiceStatus,
  JobOffer,
  Language,
  PaymentMethod,
  PlaceId,
  PlanName,
  PlatformFeePercent,
  PricingConfig,
  PricingPlan,
  Rider,
  SavedPlace,
  Trip,
  TripType,
  AppNotification,
  AppSettings,
  BonusProgress,
  BonusTarget,
  BusyArea,
  FreeCar,
  ChatChannel,
  ChatMessage,
  ChatSender,
  DriverPreferences,
  FavouriteDriver,
  LostItem,
  LostItemStatus,
  NotificationType,
  PushSubscriptionInput,
  RewardPoints,
  SharedTripView,
  Tip,
  TipDetails,
  Viewer,
  AuditEntry,
  EventExportRow,
  FlytEvent,
  Place,
  PlaceDistance,
  PushSettings,
  SystemHealth,
  Tariff,
} from "../types"

/** Change topics. A subscriber is called when data in one of its topics changes, in this tab or another. */
export type Topic =
  | "firms"
  | "companies"
  | "riders"
  | "drivers"
  | "cars"
  | "trips"
  | "offers"
  | "routes"
  | "invoices"
  | "incidents"
  | "pricing"
  | "admins"
  | "notifications"
  | "chat"
  | "extras"
  | "places"
  | "audit"
  | "positions"
  | "events"
  | "compliance"

export interface BookingInput {
  riderId: string
  /** Old place-based booking. Step 4 screens send pickupAt and dropoffAt instead; these are then ignored. */
  pickup: PlaceId
  dropoff: PlaceId
  /** Step 4: the exact points picked anywhere in Rwanda, with the address shown to the customer. */
  pickupAt?: GeoPoint
  dropoffAt?: GeoPoint
  type: TripType
  paymentMethod: PaymentMethod
  hireQuantity?: number
  scheduledFor?: string
}

export interface QuoteInput { pickup: PlaceId; dropoff: PlaceId; pickupAt?: GeoPoint; dropoffAt?: GeoPoint; type: TripType; hireQuantity?: number }
export interface RideQuote extends FareQuote { firmId: string }

/** A trip as the driver sees it: the rider's first name, and their phone only while the trip is active. */
export interface DriverJob { trip: Trip; rider: RiderForDriver & { verified?: boolean }; car?: Car; firm?: Firm }

export interface SendChatInput { tripId: string; channel: ChatChannel; body: string; quickReply?: boolean; /** Mock only: who is writing. Supabase works it out from the signed-in person. */ from: { sender: ChatSender; senderId: string } }
export interface BonusTargetInput { id?: string; name: string; period: BonusTarget["period"]; target: number; firmId?: string; active: boolean }
export interface TipSettingsInput { optIn: boolean; momoNumber?: string }

export interface TripAssignment { trip: Trip; driver?: Driver; car?: Car; firm?: Firm; rider?: Rider }

export type NewFirmInput = Pick<Firm, "name" | "type" | "ruraLicenceNo" | "licenceExpiry" | "tin" | "momoMerchantCode" | "airtelMerchantCode" | "feePercent" | "hourlyRate" | "dailyRate" | "status">

/** Expiry dates ("YYYY-MM-DD") by document type. A type left out is recorded as missing. */
export type DocumentExpiries = Partial<Record<DocumentType, string>>

/** email: so the driver can sign in (they set their password with a code sent there). */
export interface NewDriverInput { firmId: string; name: string; phone: string; email?: string; zone: PlaceId; carId?: string; documents: DocumentExpiries }
export interface NewCarInput {
  firmId: string
  plate: string
  make: string
  model: string
  colour: string
  year: number
  seats: number
  power: Car["power"]
  zone: PlaceId
  documents: DocumentExpiries
}

export type NewCompanyInput = Pick<Company, "name" | "contactName" | "phone" | "staffCount" | "status"> & { joinCode?: string }
export interface NewStaffInput { name: string; phone: string }
export interface NewAdminInput { name: string; phone: string; role: AdminUser["role"]; firmId?: string; companyId?: string }
/** Invite a team member by email (Phase 9). They sign in with a code sent to that email. */
export interface InviteAdminInput { name: string; email: string; phone?: string; role: AdminUser["role"]; firmId?: string; companyId?: string }
export interface AdminUpdate { name: string; phone?: string; role: AdminUser["role"]; firmId?: string; companyId?: string }

/** Admin sign-in state (Supabase): the team rows, and whether the authenticator-app step is still needed. */
export interface AdminSession { admins: AdminUser[]; needsMfa: boolean; hasAuthenticator: boolean }
/** A new authenticator-app link: show the QR code (or the secret to type in), then verify one code. */
export interface MfaEnrolment { factorId: string; qrCode: string; secret: string }

/** null clears an optional rate. */
export type FirmUpdate = Partial<Omit<NewFirmInput, "hourlyRate" | "dailyRate">> & { hourlyRate?: number | null; dailyRate?: number | null }
/** email: only while the driver has not signed in yet; after that they change it themselves. */
export type DriverUpdate = Partial<{ name: string; phone: string; email: string; zone: PlaceId; carId: string | null }>
export type CarUpdate = Partial<Pick<Car, "plate" | "make" | "model" | "colour" | "year" | "seats" | "power" | "zone" | "availability">>
export type CompanyUpdate = Partial<Pick<Company, "name" | "contactName" | "phone" | "staffCount" | "status" | "joinCode">>
export type CommuteRouteInput = Omit<CommuteRoute, "id"> & { id?: string }
export interface PlaceInput { id?: string; name: string; lat: number; lng: number }
export interface PlaceData { places: Place[]; distances: PlaceDistance[] }

/** A platform admin's decision on a document sent for review. A rejection needs a reason, which the driver sees. */
export interface DocumentReviewInput { adminId: string; owner: "driver" | "car"; ownerId: string; type: DocumentType; decision: "approve" | "reject"; reason?: string }

export interface FareCorrectionInput { adminId: string; tripId: string; fare: number; reason: string }

export type FirmRates = Pick<Firm, "hourlyRate" | "dailyRate">

export type AdminPortal = "ops" | "company"
export interface SignInCodeResult { sent: boolean; note?: string }

// ── Step 3b: email and password sign-in ──
/** Which sign-in page someone used. */
export type AuthPortal = "customer" | "driver" | "staff"
export interface CustomerSignUpInput { name: string; email: string; phone: string; password: string; consent: boolean }
/** firmId: the firm the driver drives for, or Flyt Ltd ("On my own with Flyt", only while privateOwnerCars is on). */
export interface DriverSignUpInput extends CustomerSignUpInput { firmId: string }
/** "check_email": the account is made, but "confirm your email" is on: they open the email, then sign in. */
export type SignUpResult<T> = { status: "signed_in"; account: T } | { status: "check_email" }
/** The signed-in person's staff roles in each portal, and whether the authenticator step is still needed. */
export interface StaffSignIn { ops: AdminUser[]; company: AdminUser[]; needsMfa: boolean }
/** Step 6b: who is signed in on this device, and which accounts they have (customer, driver, staff roles). */
export interface MyAccounts { signedIn: boolean; customerId?: string; driverId?: string; staff: StaffSignIn }
export interface SignupFirm { id: string; name: string; type: FirmType }
/** login: the phone number or email the person typed (Step 11). */
export interface PasswordCodeInput { login: string; code: string; password: string; portal: AuthPortal }
export type SignInEventType = "sign_in" | "failed_sign_in" | "sign_in_locked" | "reset_requested" | "password_reset" | "sign_out"
export interface SignInEvent { id: string; at: string; email: string; event: SignInEventType; portal: AuthPortal; userAgent?: string }

export interface InvoiceRun { period: string; created: number; refreshed: number }

export interface RiderProfileUpdate {
  name?: string
  language?: Language
  savedPlaces?: SavedPlace[]
  emergencyContacts?: EmergencyContact[]
}

/**
 * The one data interface behind lib/api.ts. The mock adapter (lib/data/mock.ts) and the
 * Supabase adapter (lib/data/supabase.ts) both implement it. Money and status rules are
 * enforced inside the adapter (mock) or in Postgres RPC functions (Supabase), never by screens.
 */
export interface DataSource {
  subscribe(topics: Topic[], callback: () => void): () => void

  // Reads
  getFirms(): Promise<Firm[]>
  getCompanies(): Promise<Company[]>
  /** Step 21: the signed-in customer's own company only (plain customers get none). */
  getMyCompany(): Promise<Company | undefined>
  getRiders(): Promise<Rider[]>
  getRider(id: string): Promise<Rider | undefined>
  getDrivers(): Promise<Driver[]>
  getCars(): Promise<Car[]>
  getTrips(): Promise<Trip[]>
  getTrip(id: string): Promise<Trip | undefined>
  getRiderTrips(riderId: string): Promise<Trip[]>
  getTripAssignment(tripId: string): Promise<TripAssignment | undefined>
  getOffers(driverId?: string): Promise<JobOffer[]>
  getCommuteRoutes(): Promise<CommuteRoute[]>
  getFeeInvoices(): Promise<FeeInvoice[]>
  getCompanyInvoices(): Promise<CompanyInvoice[]>
  getIncidents(): Promise<Incident[]>
  getPricing(): Promise<PricingConfig>
  getAdmins(): Promise<AdminUser[]>

  // Sign-in with a phone number or an email, and a password (Step 3b, Step 11). Staff are invite only; their first
  // sign-in and every password reset use a 6-digit code sent to the account's email, which proves the email is theirs.
  // `login` is what the person typed: a Rwandan mobile number in any common form, or an email.
  signUpCustomer(input: CustomerSignUpInput): Promise<SignUpResult<Rider>>
  signInCustomer(login: string, password: string): Promise<Rider>
  signUpDriver(input: DriverSignUpInput): Promise<SignUpResult<Driver>>
  signInDriverByEmail(login: string, password: string): Promise<Driver>
  signInStaff(login: string, password: string): Promise<StaffSignIn>
  /** The current session's staff roles (after the authenticator step, or when a staff page opens). */
  getStaffSignIn(): Promise<StaffSignIn>
  /**
   * Step 6b: the signed-in person's accounts, for the app gate. Supabase: one session per browser. Local data keeps
   * one sign-in per app on this device (so one browser can play customer, driver and Ops side by side); `app` says
   * which app is asking.
   */
  getMyAccounts(app: "customer" | "driver" | "ops" | "company"): Promise<MyAccounts>
  /** "First time or forgot password": a 6-digit code to the account's email (asked for by phone number or email). */
  requestPasswordCode(login: string, portal: AuthPortal): Promise<SignInCodeResult>
  /**
   * Step 11: the signed-in person changes their phone number (all their accounts keep the same one). It must be free,
   * and "phone verified" goes back to off. `id` is the customer, driver or team row of that app (local data needs it).
   */
  changeMyPhone(app: "customer" | "driver" | "staff", id: string, phone: string): Promise<string>
  /** Checks the code, sets the new password and links the account (staff invite, firm-made driver). */
  setPasswordWithCode(input: PasswordCodeInput): Promise<void>
  /** Firms a new driver can pick: active firms only. */
  getSignupFirms(): Promise<SignupFirm[]>
  /** Sign-ins, failed sign-ins and password resets: all for platform admins, otherwise the person's own. */
  getSignInHistory(): Promise<SignInEvent[]>

  // Step 17: Ops > Accounts (platform admins). Each action needs a reason and is in the audit log; never on your own login.
  getAccounts(): Promise<LoginAccount[]>
  setAccountAccess(kind: AccountKind, id: string, on: boolean, reason: string): Promise<void>
  /** 12 random characters, returned once only. Must be changed at the next sign-in; stops working after 24 hours. */
  giveTempPassword(kind: AccountKind, id: string, reason: string): Promise<string>
  signOutEverywhere(kind: AccountKind, id: string, reason: string): Promise<void>
  /** A 6-digit code to the login's email ("First time or forgot password"). */
  sendResetCode(kind: AccountKind, id: string, reason: string): Promise<{ note?: string }>
  /** After a temporary password: the person sets their own (sign-in then goes on as usual). */
  changeMyPassword(input: { login: string; current: string; password: string; portal: AuthPortal }): Promise<void>

  // Step 21: driver recruiting. Locked until the Compliance question "rura-driver-moves" is Approved and switched on.
  /** The signed-in driver's record, score, "Open to offers", offers and move. */
  getMyRecord(): Promise<MyRecord>
  /** A driver's record for Ops (platform admins, and the admin of the driver's own firm). */
  getDriverRecord(driverId: string): Promise<{ stats: DriverStats; score: DriverScore; open: boolean }>
  setOpenToOffers(on: boolean, wants: RecruitWant[], zones: string[]): Promise<void>
  /** Open drivers, best first (firm admins: bands only, no contact details; platform admins: everything). */
  getRecruitList(): Promise<RecruitRow[]>
  makeRecruitOffer(input: RecruitOfferInput): Promise<void>
  answerRecruitOffer(offerId: string, accept: boolean): Promise<void>
  withdrawRecruitOffer(offerId: string, reason: string): Promise<void>
  decideDriverMove(moveId: string, approve: boolean, reason?: string): Promise<void>
  getRecruitActivity(): Promise<RecruitActivity>
  setRecruitSettings(settings: RecruitSettings, reason: string): Promise<void>
  /** Platform admins: the incident counts against the driver from now on. */
  confirmIncident(incidentId: string, reason: string): Promise<void>

  // Phone sign-in: kept for later behind featureFlags.phoneSignIn (off). Nothing on screen uses it while it is off.
  requestSignInCode(phone: string): Promise<SignInCodeResult>
  /** Ops (platform and firm admins) or the company portal: the signed-in person's team roles there. */
  signInAdmin(input: { phone: string; code?: string; portal: AdminPortal }): Promise<AdminUser[]>
  /** The signed-in team roles for a portal, or [] when nobody is signed in. The mock has no sessions and returns []. */
  getSignedInAdmins(portal: AdminPortal): Promise<AdminUser[]>
  signOut(): Promise<void>

  // Riders
  signInRider(input: { phone: string; code?: string; name?: string; consent: boolean; joinCode?: string }): Promise<Rider>
  updateRider(riderId: string, update: RiderProfileUpdate): Promise<Rider>

  // Booking and trip status (each move is checked against lib/trip-rules.ts)
  quoteTrip(input: QuoteInput): Promise<RideQuote>
  /** Minutes until the nearest free car could reach the pickup, per ride type. Riders never see where drivers are. */
  /** A place id, or (Step 4) a picked point. */
  getPickupEtas(pickup: PlaceId | GeoPoint, types: TripType[]): Promise<Partial<Record<TripType, number>>>
  /** The Ops road factor, for price previews (readable before sign-in). */
  getRoadFactor(): Promise<number>
  createBooking(input: BookingInput): Promise<Trip>
  /** The open queue is for platform admins. byAdminId is for the mock; Supabase checks the signed-in person. */
  assignDriver(tripId: string, driverId: string, byAdminId?: string): Promise<Trip>
  /** Platform admins, or a firm admin for a trip already given to their firm, to their own drivers. */
  reassignDriver(tripId: string, driverId: string, byAdminId?: string): Promise<Trip>
  /** Platform admins: the system stops automatic offers for this trip (a pending offer stays open). */
  stopAutoOffer(tripId: string): Promise<Trip>
  /** Platform admins: automatic offers on or off for one firm's drivers. */
  setFirmAutoOffer(firmId: string, on: boolean): Promise<Firm>
  respondOffer(offerId: string, accept: boolean): Promise<Trip>
  driverArrived(tripId: string): Promise<Trip>
  /** The driver must enter the rider's 4-digit trip PIN. Five wrong tries block it; Ops can then help. */
  startTrip(tripId: string, pin: string): Promise<Trip>
  endTrip(tripId: string): Promise<Trip>
  /** Step 7: the trip's own driver pauses a trip in progress (the customer's stop), then resumes. The fare never changes. */
  pauseTrip(tripId: string): Promise<Trip>
  resumeTrip(tripId: string): Promise<Trip>
  cancelTrip(tripId: string, by: CancelledBy, reason: string): Promise<Trip>
  markNoDriverFound(tripId: string): Promise<Trip>

  // Payment and ratings
  riderMarkPaid(tripId: string): Promise<Trip>
  confirmPayment(tripId: string, received: boolean): Promise<Trip>
  rateTrip(tripId: string, rating: number, tags?: string[], comment?: string): Promise<Trip>
  rateRider(tripId: string, rating: number): Promise<Trip>

  // Fleet (Ops)
  addFirm(input: NewFirmInput): Promise<Firm>
  addDriver(input: NewDriverInput): Promise<Driver>
  addCar(input: NewCarInput): Promise<Car>
  setDriverApproval(driverId: string, approval: Exclude<DriverApproval, "pending">): Promise<Driver>
  /** Platform admins only. */
  reviewDocument(input: DocumentReviewInput): Promise<ComplianceDocument>

  // Companies and staff (Ops and the company portal)
  addCompany(input: NewCompanyInput): Promise<Company>
  /** Adds a person to a company: links their rider account by phone, or creates one. */
  addStaff(companyId: string, input: NewStaffInput): Promise<Rider>
  /** Unlinks a person from the company and its commute routes. Their account and past trips stay. */
  removeStaff(companyId: string, riderId: string): Promise<Rider>

  // Invoices (totals are calculated here, or in Postgres generate_invoices, never on screens)
  generateInvoices(period: string): Promise<InvoiceRun>
  setInvoiceStatus(kind: "fee" | "company", invoiceId: string, status: InvoiceStatus): Promise<FeeInvoice | CompanyInvoice>
  /**
   * Platform admins only: correct a completed trip's fare (0 voids it), with a reason. The platform fee follows
   * at the trip's fee rate. Sent invoices stay as they are; the difference goes on the next invoice.
   */
  correctTripFare(input: FareCorrectionInput): Promise<Trip>

  // Team (Ops settings)
  addAdmin(input: NewAdminInput): Promise<AdminUser>
  removeAdmin(adminId: string, byAdminId: string): Promise<void>
  /** Platform admins only. byAdminId is for the mock; Supabase checks the signed-in person. */
  inviteAdmin(input: InviteAdminInput, byAdminId?: string): Promise<AdminUser>
  updateAdmin(adminId: string, update: AdminUpdate, byAdminId?: string): Promise<AdminUser>
  /** Turn access off (at once, and signed out everywhere) or back on. */
  setAdminActive(adminId: string, active: boolean, byAdminId?: string): Promise<AdminUser>

  // Admin email sign-in (Phase 9). The mock has no sessions: Ops uses the "Viewing as" switcher instead.
  requestAdminCode(email: string): Promise<SignInCodeResult>
  verifyAdminCode(input: { email: string; code: string; portal: AdminPortal }): Promise<AdminSession>
  getAdminSession(portal: AdminPortal): Promise<AdminSession>
  enrolAuthenticator(): Promise<MfaEnrolment>
  verifyAuthenticator(code: string, factorId?: string): Promise<void>

  // Run Flyt from Ops (Phase 9). Every change goes into the audit log.
  updateFirm(firmId: string, update: FirmUpdate): Promise<Firm>
  updateDriver(driverId: string, update: DriverUpdate, byAdminId?: string): Promise<Driver>
  updateCar(carId: string, update: CarUpdate, byAdminId?: string): Promise<Car>
  updateCompany(companyId: string, update: CompanyUpdate): Promise<Company>
  saveCommuteRoute(input: CommuteRouteInput): Promise<CommuteRoute>
  getPlaces(): Promise<PlaceData>
  savePlace(input: PlaceInput): Promise<Place>
  setDistance(from: PlaceId, to: PlaceId, km: number): Promise<void>
  getPushSettings(): Promise<PushSettings>
  setPushSettings(functionUrl: string, secret?: string): Promise<PushSettings>
  getAuditLog(): Promise<AuditEntry[]>
  /** A platform admin opened a company's dashboard read-only: goes into the audit log. Platform admins only. */
  logCompanyView(companyId: string, byAdminId?: string): Promise<void>
  getSystemHealth(): Promise<SystemHealth>

  // Drivers
  signInDriver(input: { phone: string; code?: string }): Promise<Driver>
  getDriverTrips(driverId: string): Promise<Trip[]>
  getDriverJob(tripId: string, driverId: string): Promise<DriverJob | undefined>
  /** Send a new document for review. With Supabase the file goes to the private documents bucket; the mock keeps no files. */
  submitDocument(driverId: string, type: DocumentType, expiryDate: string, file?: Blob): Promise<Driver>
  /** A signed link to a document's file that works for 60 seconds, or undefined when there is no file. */
  getDocumentFileUrl(owner: "driver" | "car", ownerId: string, type: DocumentType): Promise<string | undefined>
  setDriverPresence(driverId: string, presence: Exclude<DriverPresence, "on_trip">): Promise<Driver>
  /** Phase 10: the driver's phone sends its position about every 10 seconds while online or on a trip. */
  reportPosition(driverId: string, position: PositionInput): Promise<void>
  /** Step 6: the driver's app is open. Sent every 30 seconds; unseen for 2 minutes = no automatic offers. */
  driverSeen(driverId: string): Promise<void>
  /** Step 6: when the open offer on a waiting trip runs out (the server's time), for the customer's countdown. */
  getOfferEndsAt(tripId: string): Promise<string | undefined>
  /** Positions this person may see (see the RLS rules in the GPS migration). Offline drivers never appear. */
  getDriverPositions(): Promise<DriverPosition[]>
  /** A trip's route points, for incidents. Ops only; kept 30 days. */
  getTripRoute(tripId: string): Promise<RoutePoint[]>

  // Phase 13: events (AI-ready foundations). Read only: the database writes them.
  /** The newest events this admin may see (platform: all; firm admin: their firm), at most 1,000. */
  /** All recent events, or one trip's (Step 7: its pauses on the Ops timeline). */
  getEvents(tripId?: string): Promise<FlytEvent[]>
  /** Platform admins only: events between two Kigali days (inclusive), with people and trips as codes. */
  exportEvents(fromDay: string, toDay: string): Promise<EventExportRow[]>

  // Pricing
  setActivePlan(name: PlanName): Promise<PricingConfig>
  updatePlan(name: PlanName, values: Partial<Pick<PricingPlan, "firstKm" | "perKm" | "sharedSeatPercent">>): Promise<PricingConfig>
  updateAirportZones(zones: AirportZone[]): Promise<PricingConfig>
  /** Step 13: the RURA tariff's name, date, airport prices and waiting rule. Platform admins; audited. */
  setTariff(tariff: Tariff): Promise<PricingConfig>
  setFirmFee(firmId: string, feePercent: PlatformFeePercent): Promise<Firm>
  /** A firm's own hire rates, set by its firm admin (or a platform admin). A rate left out means the firm does not offer that hire. */
  setFirmRates(firmId: string, rates: FirmRates): Promise<Firm>

  // Incidents
  reportIncident(input: Pick<Incident, "type" | "description"> & { tripId?: string; reportedBy?: string }): Promise<Incident>
  updateIncident(incidentId: string, update: { status?: IncidentStatus; note?: string }): Promise<Incident>

  // ── Phase 6B additions ──
  // 1. Notifications (in-app centre; browser push through the service worker). Each person can mute types.
  getNotifications(viewer: Viewer): Promise<AppNotification[]>
  markNotificationsRead(viewer: Viewer, ids?: string[]): Promise<void>
  getNotificationMutes(viewer: Viewer): Promise<NotificationType[]>
  setNotificationMute(viewer: Viewer, type: NotificationType, muted: boolean): Promise<void>
  savePushSubscription(viewer: Viewer, subscription: PushSubscriptionInput): Promise<void>
  deletePushSubscription(endpoint: string): Promise<void>

  // 2. Trip PIN: the rider sees it; the driver enters it to start the trip (startTrip).
  getTripPin(tripId: string): Promise<string | undefined>

  // 3 and 4. Chat: rider and driver, and company admin and driver on company-billed trips. Active trips only (or 24 h after a lost-item report).
  getChat(tripId: string, channel: ChatChannel): Promise<ChatMessage[]>
  sendChat(input: SendChatInput): Promise<ChatMessage>

  // 5. Favourite drivers
  getFavouriteDrivers(riderId?: string): Promise<FavouriteDriver[]>
  setFavouriteDriver(riderId: string, driverId: string, favourite: boolean): Promise<void>

  // 6. Driver preferences (ride types, heading home)
  getDriverPreferences(): Promise<DriverPreferences[]>
  setDriverPreferences(driverId: string, preferences: Omit<DriverPreferences, "driverId">): Promise<DriverPreferences>

  // 7. Busy areas for the driver home screen
  getBusyAreas(driverId?: string): Promise<BusyArea[]>
  /** Free cars for the map. Works signed out. */
  getFreeCars(): Promise<FreeCar[]>

  // 8. Live trip sharing: a read-only page with a signed token that stops working when the trip ends.
  createTripShare(tripId: string): Promise<string>
  revokeTripShares(tripId: string): Promise<void>
  getSharedTrip(token: string): Promise<SharedTripView | undefined>

  // 9. Lost and found
  getLostItems(): Promise<LostItem[]>
  reportLostItem(tripId: string, description: string): Promise<LostItem>
  updateLostItem(itemId: string, status: LostItemStatus): Promise<LostItem>

  // 10. Bonuses (tracking only) and settings
  getSettings(): Promise<AppSettings>
  setSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]): Promise<AppSettings>
  getBonusTargets(): Promise<BonusTarget[]>
  saveBonusTarget(input: BonusTargetInput): Promise<BonusTarget>
  getBonusProgress(driverId: string): Promise<BonusProgress[]>

  // 11. Reward points (tracking only, no redemption)
  getRewardPoints(riderId: string): Promise<RewardPoints>

  // 12. Tips: straight to the driver's own MoMo number. Flyt never holds the money.
  getTipDetails(tripId: string): Promise<TipDetails | undefined>
  recordTip(tripId: string, amount: number): Promise<Tip>
  getTips(): Promise<Tip[]>
  setFirmTips(firmId: string, enabled: boolean): Promise<Firm>
  /** The driver marks a tip as received on MoMo. */
  markTipReceived(tipId: string): Promise<Tip>
  setTipSettings(driverId: string, input: TipSettingsInput): Promise<Driver>

  /** Local data only: put every record back to the start data. */
  resetLocalData?(): Promise<void>
  // ── Step 9: platform-admin controls (each checked in the database) ──
  /** The reason for the next change, kept for 2 minutes and written to the audit log with it. Empty clears it. */
  setChangeReason(reason: string): Promise<void>
  archiveRecord(kind: ArchiveKind, id: string, reason: string): Promise<void>
  restoreRecord(kind: ArchiveKind, id: string, reason: string): Promise<void>
  opsUpdateCustomer(riderId: string, update: Pick<Rider, "name" | "phone" | "language">, reason?: string): Promise<Rider>
  setCustomerSuspended(riderId: string, suspended: boolean, reason: string): Promise<Rider>
  unlinkCustomerCompany(riderId: string, reason: string): Promise<Rider>
  opsEditTrip(tripId: string, edit: TripEdit, reason: string): Promise<Trip>
  opsEndTrip(tripId: string, reason: string): Promise<Trip>
  opsSetPayment(tripId: string, status: "paid" | "failed", reason: string): Promise<Trip>
  opsBookAgain(tripId: string, reason: string): Promise<Trip>
  voidTrip(tripId: string, reason: string): Promise<Trip>
  markCreditNoteIssued(tripId: string): Promise<Trip>
  getInvoiceCredits(): Promise<InvoiceCredit[]>
  addInvoiceCredit(kind: "fee" | "company", targetId: string, fare: number, fee: number, reason: string): Promise<InvoiceCredit>
  getPricingChanges(): Promise<PricingChange[]>
  schedulePlanChange(name: PlanName, values: Pick<PricingPlan, "firstKm" | "perKm" | "sharedSeatPercent">, startsAt: string, reason: string): Promise<PricingChange>
  cancelPlanChange(id: string, reason: string): Promise<void>
  setRoutePaused(routeId: string, paused: boolean, reason: string): Promise<void>
  /** Platform admins only: move a driver or a car to another firm (not while on a trip). */
  moveToFirm(kind: "driver" | "car", id: string, firmId: string, reason: string): Promise<void>
  // ── Step 10: company applications, staff groups (benefits), email invites, seats, VAT ──
  /** Public /company/apply (works signed out). Returns the new company id. */
  applyCompany(input: CompanyApplication): Promise<string>
  /** Platform admins: approve (the contact becomes company admin) or reject with a reason. */
  decideCompany(companyId: string, approve: boolean, reason?: string): Promise<Company>
  setCompanySuspended(companyId: string, suspended: boolean, reason: string): Promise<Company>
  getBenefits(): Promise<CompanyBenefit[]>
  saveBenefit(input: BenefitInput): Promise<CompanyBenefit>
  setStaffBenefit(riderId: string, benefitId: string | undefined): Promise<Rider>
  /** Company admins of an approved company: invite people by email. Returns how many new invites were made. */
  inviteStaff(companyId: string, emails: string[], benefitId?: string): Promise<number>
  /** The company's invites (company admins, platform admins), or the signed-in customer's own (customer app). */
  getInvites(): Promise<CompanyInvite[]>
  revokeInvite(inviteId: string): Promise<void>
  acceptInvite(inviteId: string): Promise<Rider>
  declineInvite(inviteId: string): Promise<void>
  leaveCompany(): Promise<Rider>
  /** Seats left on a commute route for the departure nearest to a time. */
  getSeatsLeft(routeId: string, at: string): Promise<number>
  setFirmVat(firmId: string, registered: boolean): Promise<Firm>

  // ── Step 20: compliance questions and the features they unlock (platform admins; switches readable by everyone) ──
  getComplianceItems(): Promise<ComplianceItem[]>
  updateComplianceItem(id: string, input: ComplianceInput): Promise<ComplianceItem>
  /** Uploads the authority's letter (PDF or image, up to 5 MB) and links it to the question. */
  uploadComplianceLetter(id: string, file: File): Promise<ComplianceItem>
  /** A link to the letter that works for 60 seconds (undefined with local data, which keeps no files). */
  getComplianceLetterUrl(id: string): Promise<string | undefined>
  getFeatureSwitchRows(): Promise<FeatureSwitch[]>
  /** What is on now: switched on AND its question Approved. Works signed out (sign-up pages need it). */
  getFeatureSwitches(): Promise<FeatureSwitches>
  setFeatureSwitch(feature: RegulatedFeature, on: boolean): Promise<FeatureSwitch[]>
}

export interface ComplianceInput { status: ComplianceStatus; askedOn?: string; reference?: string; note?: string }

export type BenefitInput = Omit<CompanyBenefit, "id" | "createdAt" | "active"> & { id?: string; active?: boolean }

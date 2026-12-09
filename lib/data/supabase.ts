import { DEFAULT_RECRUIT_SETTINGS, type DriverScore, type DriverStats, type MyRecord, type RecruitActivity, type RecruitRow } from "../recruiting"
import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js"
import { ALL_FEATURES_OFF, type ComplianceItem, type FeatureSwitch, type FeatureSwitches } from "../compliance"
import { isLocalSupabase, supabaseAnonKey, supabaseUrl } from "../config"
import { accountReason, MustChangePasswordError, type LoginAccount } from "../accounts"
import type { Database } from "../database.types"
import { isEmailLogin, normalizePhone } from "../format"
import { defaultSettings } from "../additions"
import { deviceId } from "../device-id"
import type {
  ArchiveKind,
  InvoiceCredit,
  PricingChange,
  AdminUser,
  AuditEntry,
  EventExportRow,
  FlytEvent,
  Place,
  PushSettings,
  SystemHealth,
  AppNotification,
  AppSettings,
  BonusProgress,
  BonusTarget,
  BusyArea,
  FreeCar,
  Car,
  ChatMessage,
  CommuteRoute,
  Company,
  CompanyBenefit,
  CompanyInvite,
  CompanyInvoice,
  ComplianceDocument,
  Driver,
  DriverPreferences,
  FavouriteDriver,
  FeeInvoice,
  Firm,
  Incident,
  JobOffer,
  LostItem,
  NotificationType,
  PricingConfig,
  RewardPoints,
  Rider,
  SharedTripView,
  Tariff,
  Tip,
  TipDetails,
  Trip,
} from "../types"
import type { AuthPortal, DataSource, SignInEvent, SignInEventType, SignupFirm, StaffSignIn, Topic } from "./types"

// Supabase data source. Every write is an RPC function in Postgres (supabase/migrations), which checks who is
// calling, works out fares, fees and invoice totals, and allows only the agreed status moves. RLS limits every read.
// Only the public anon key is used here; the service-role key never goes in client code.
// Auto-assign does not exist in this adapter: dispatch is always by hand in Supabase mode.

type Row = Record<string, unknown>
let client: SupabaseClient<Database> | undefined

function db(): SupabaseClient<Database> {
  if (!supabaseAnonKey) throw new Error("Set NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local (printed by supabase start).")
  client ??= createClient<Database>(supabaseUrl, supabaseAnonKey, { auth: { persistSession: true, storageKey: "flyt-auth" } })
  return client
}

// ── Mapping: snake_case rows to the app's camelCase types; null becomes undefined ────────────
const camelKey = (key: string) => key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())
function camel<T>(row: Row | null | undefined): T {
  const out: Row = {}
  for (const [key, value] of Object.entries(row ?? {})) if (value !== null) out[camelKey(key)] = value
  // Step 4: trips keep picked points in pickup_lat, pickup_lng, pickup_address (and the same for drop-off).
  for (const end of ["pickup", "dropoff"]) {
    const lat = out[`${end}Lat`]
    const lng = out[`${end}Lng`]
    const address = out[`${end}Address`]
    const name = out[`${end}Name`]
    delete out[`${end}Lat`]
    delete out[`${end}Lng`]
    delete out[`${end}Address`]
    delete out[`${end}Name`]
    if (typeof lat === "number" && typeof lng === "number") out[`${end}At`] = { lat, lng, ...(typeof address === "string" ? { address } : {}), ...(typeof name === "string" ? { name } : {}) }
  }
  return out as T
}
const camelAll = <T,>(rows: Row[] | null | undefined) => (rows ?? []).map((row) => camel<T>(row))

function fail(error: { message: string; code?: string } | null): never | void {
  if (!error) return
  // Postgres raises plain-language messages (see the RPC functions); show them as they are.
  throw new Error(error.message)
}

async function rpc<T>(name: string, args: Row = {}): Promise<T> {
  // The generated types know every function; a loose call keeps this one helper simple.
  const { data, error } = await (db().rpc as unknown as (fn: string, args: Row) => Promise<{ data: unknown; error: { message: string } | null }>)(name, args)
  fail(error)
  return data as T
}

async function select<T>(table: keyof Database["public"]["Tables"], match?: Record<string, string>): Promise<T[]> {
  let query = db().from(table).select("*")
  for (const [column, value] of Object.entries(match ?? {})) query = query.eq(column as never, value as never)
  const { data, error } = await query
  fail(error)
  return camelAll<T>(data as Row[] | null)
}

// ── Change notices: local listeners, plus Supabase Realtime for trips, offers and drivers ────
const listeners = new Set<{ topics: Topic[]; callback: () => void }>()
let channel: RealtimeChannel | undefined
const realtimeTopics: Record<string, Topic> = { trips: "trips", job_offers: "offers", drivers: "drivers", notifications: "notifications", chat_messages: "chat", driver_positions: "positions", compliance_items: "compliance", feature_switches: "compliance" }

function notify(topics: Topic[]) {
  for (const listener of listeners) if (listener.topics.some((topic) => topics.includes(topic))) listener.callback()
}

const allTopics: Topic[] = ["firms", "companies", "riders", "drivers", "cars", "trips", "offers", "routes", "invoices", "incidents", "pricing", "admins", "notifications", "chat", "extras", "places", "audit", "positions", "compliance"]

function ensureRealtime() {
  if (channel || typeof window === "undefined" || !supabaseAnonKey) return
  // Signing in or out changes what RLS lets this person read: reload everything on screen.
  db().auth.onAuthStateChange((event) => {
    if (event === "SIGNED_IN" || event === "SIGNED_OUT") setTimeout(() => notify(allTopics), 0)
  })
  channel = db().channel("flyt-live")
  for (const [table, topic] of Object.entries(realtimeTopics)) {
    // RLS applies: each person only receives rows they may read.
    channel.on("postgres_changes", { event: "*", schema: "public", table }, () => notify([topic, ...(topic === "trips" ? (["offers"] as Topic[]) : [])]))
  }
  channel.subscribe()
}

/** Run a write and tell this tab's screens which data changed. */
async function write<T>(topics: Topic[], action: () => Promise<T>): Promise<T> {
  const result = await action()
  notify(topics)
  return result
}

// Step 20: a compliance row as Postgres keeps it.
type ComplianceRow = Omit<ComplianceItem, "askedOn" | "reference" | "note" | "letterPath" | "letterName" | "updatedAt"> & { askedOn: string | null; reference: string | null; note: string | null; letterPath: string | null; letterName: string | null; updatedAt: string }
const toComplianceItem = (row: ComplianceRow): ComplianceItem => ({
  id: row.id, authority: row.authority, question: row.question, status: row.status, sort: row.sort, updatedAt: row.updatedAt,
  askedOn: row.askedOn ?? undefined, reference: row.reference ?? undefined, note: row.note ?? undefined, letterPath: row.letterPath ?? undefined, letterName: row.letterName ?? undefined,
})

// ── Loading full app objects ──────────────────────────────────────────────────────────────
type DocRow = ComplianceDocument & { driverId?: string; carId?: string; filePath?: string }
const toDoc = ({ id, type, expiryDate, review, rejectReason, filePath }: DocRow): ComplianceDocument => ({ id, type, expiryDate, review, rejectReason, hasFile: !!filePath })

async function loadDocuments() {
  return select<DocRow>("documents")
}

async function loadDrivers(): Promise<Driver[]> {
  const [rows, docs, seen] = await Promise.all([select<Driver>("drivers"), loadDocuments(), select<{ driverId: string; at: string }>("driver_seen")])
  // Step 6: when each driver's app was last seen (kept in its own table, so the heartbeat does not touch drivers).
  const seenAt = new Map(seen.map((row) => [row.driverId, row.at]))
  return rows.map((driver) => ({ ...driver, suspendAfterTrip: driver.suspendAfterTrip || undefined, lastSeenAt: seenAt.get(driver.id), documents: docs.filter((doc) => doc.driverId === driver.id).map(toDoc) }))
}

async function loadCars(): Promise<Car[]> {
  const [rows, docs] = await Promise.all([select<Car>("cars"), loadDocuments()])
  return rows.map((car) => ({ ...car, documents: docs.filter((doc) => doc.carId === car.id).map(toDoc) }))
}

const byNewest = (trips: Trip[]) => trips.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
const expire = () => rpc<number>("expire_offers").catch(() => 0)

async function sessionPhone(phone: string, code?: string) {
  const { data: existing } = await db().auth.getSession()
  // Dev sign-in (local only) already made a session; no phone is typed.
  if (!phone && existing.session) return
  const normalized = normalizePhone(phone)
  if (!normalized) throw new Error("Enter a valid Rwandan mobile number")
  const e164 = `+${normalized.replace(/\D/g, "")}`
  const { data } = await db().auth.getSession()
  const current = data.session?.user.phone
  // Already signed in with this phone: no new code needed.
  if (current && current.replace(/\D/g, "") === e164.slice(1)) return
  if (!code || !/^\d{6}$/.test(code)) throw new Error("Enter the 6-digit code from the SMS")
  const { error } = await db().auth.verifyOtp({ phone: e164, token: code, type: "sms" })
  if (error) throw new Error(error.message === "Token has expired or is invalid" ? "That code is wrong or has expired" : error.message)
}

const one = <T,>(row: unknown) => camel<T>(row as Row)

// app_settings keys in Postgres for each AppSettings field.
const settingKeys: Record<keyof AppSettings, string> = {
  bonusesEnabled: "bonuses_enabled",
  autoOfferEnabled: "auto_offer_enabled",
  pointsPer1000Rwf: "points_per_1000_rwf",
  pointsRedemptionEnabled: "points_redemption_enabled",
  requestWaitingMinutes: "request_waiting_minutes",
  scheduledReminderMinutes: "scheduled_reminder_minutes",
  gpsRoadFactor: "gps_road_factor",
  eventsKeepDays: "events_keep_days",
  offerSeconds: "offer_seconds",
  autoOfferMaxTries: "auto_offer_max_tries",
  offlineWhenUnseen: "offline_when_unseen",
  vatRate: "vat_rate",
  vatIncluded: "vat_included",
}

async function loadSettings(): Promise<AppSettings> {
  const { data, error } = await db().from("app_settings").select("key, value")
  fail(error)
  const settings: AppSettings = { ...defaultSettings }
  for (const [field, key] of Object.entries(settingKeys) as [keyof AppSettings, string][]) {
    const row = (data ?? []).find((item) => item.key === key)
    if (row) (settings as unknown as Record<string, unknown>)[field] = row.value
  }
  return settings
}

// ── Step 3b: email and password sign-in ───────────────────────────────────────────────────────
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const cleanEmail = (email: string) => {
  const address = email.trim().toLowerCase()
  if (!EMAIL.test(address)) throw new Error("Enter a valid email address")
  return address
}
function checkPassword(password: string) {
  if (password.length < 8) throw new Error("Use at least 8 characters for your password")
}
/** Supabase Auth messages, in Flyt's plain words. */
function authMessage(message: string) {
  if (/invalid login credentials/i.test(message)) return WRONG_LOGIN
  if (/email not confirmed/i.test(message)) return "Confirm your email first: open the email we sent you, then sign in"
  if (/already registered|already been registered|already exists/i.test(message)) return "An account with this email already exists. Sign in instead"
  if (/password should be|password is too short|weak password/i.test(message)) return "Use at least 8 characters for your password"
  if (/rate limit|too many|security purposes/i.test(message)) return "Too many tries. Wait a few minutes and try again"
  if (/expired|invalid/i.test(message) && /token|otp|code/i.test(message)) return "That code is wrong or has expired"
  if (/signups not allowed/i.test(message)) return "No account with this email. Sign up first"
  return message
}
const WRONG_LOGIN = "Wrong phone number, email or password"
/** Step 11: a phone number (any common form) or an email, checked before anything is sent. */
function cleanLogin(login: string) {
  const text = (login ?? "").trim()
  if (!text) throw new Error("Enter your phone number or email")
  if (isEmailLogin(text)) return cleanEmail(text)
  const phone = normalizePhone(text)
  if (!phone) throw new Error("Enter a valid Rwandan mobile number or an email")
  return phone
}
/** The account-code function (server side): finds the email of a phone number and sends or checks the code. */
async function accountCode<T>(body: Record<string, unknown>): Promise<T> {
  const response = await fetch(`${supabaseUrl}/functions/v1/account-code`, {
    method: "POST",
    headers: { "content-type": "application/json", apikey: supabaseAnonKey },
    body: JSON.stringify({ ...body, agent: typeof navigator === "undefined" ? undefined : navigator.userAgent.slice(0, 300), device: deviceId() }),
  }).catch(() => undefined)
  if (!response) throw new Error("Can't reach Flyt. Check your connection and try again")
  const data = (await response.json().catch(() => ({}))) as T & { error?: string }
  if (!response.ok || data.error) throw new Error(data.error || "Something went wrong. Try again in a minute")
  return data
}
/** Sign-in history (Postgres limits and cleans it). Never blocks signing in. */
async function logAuth(event: SignInEventType, email: string, portal: AuthPortal) {
  const agent = typeof navigator === "undefined" ? null : navigator.userAgent.slice(0, 300)
  await rpc("log_auth_event", { p_event: event, p_email: email, p_portal: portal, p_agent: agent }).catch(() => undefined)
}
/**
 * Step 11: Postgres checks the phone or email and the password first (sign_in_check): it counts wrong tries (5, then a
 * 15-minute wait, on this device only since Step 18) and logs them. A phone number is matched to its account there, never in the browser; only the right
 * password gets the login email back, to open the session.
 */
async function passwordSignIn(login: string, password: string, portal: AuthPortal) {
  const key = cleanLogin(login)
  if (!password) throw new Error("Enter your password")
  const agent = typeof navigator === "undefined" ? null : navigator.userAgent.slice(0, 300)
  const { data: found, error: checkError } = await db().rpc("sign_in_check", { p_login: key, p_password: password, p_portal: portal, p_agent: agent ?? undefined, p_device: deviceId() })
  if (checkError) throw new Error(/too many tries|switched off|temporary password/i.test(checkError.message) ? checkError.message : authMessage(checkError.message))
  if (!found) throw new Error(WRONG_LOGIN)
  const address = String(found)
  const { error } = await db().auth.signInWithPassword({ email: address, password })
  if (error) {
    await logAuth("failed_sign_in", address, portal)
    throw new Error(authMessage(error.message))
  }
  // Step 17: a temporary password from Ops must be changed first (every role check says no until then).
  const state = await rpc<{ mustChangePassword?: boolean }>("my_login_state").catch(() => ({ mustChangePassword: false }))
  if (state.mustChangePassword) throw new MustChangePasswordError()
  return address
}
/** Make the login, or (an existing login with the right password) sign in to it. False: "confirm your email" is on. */
async function signUpOrIn(email: string, password: string, portal: AuthPortal, data: Record<string, unknown>) {
  const address = cleanEmail(email)
  checkPassword(password)
  const { data: made, error } = await db().auth.signUp({ email: address, password, options: { data } })
  if (error) {
    if (!/already registered|already been registered|already exists/i.test(error.message)) throw new Error(authMessage(error.message))
    await passwordSignIn(address, password, portal)
    return true
  }
  // With "confirm your email" on, Supabase makes the login but gives no session until the email link is opened.
  return !!made.session
}
async function staffRoles(): Promise<StaffSignIn> {
  const [status, mine] = await Promise.all([rpc<{ needsMfa: boolean }>("my_admin_status"), db().auth.getSession()])
  const id = mine.data.session?.user.id
  const rows = id ? await select<AdminUser & { authUserId?: string }>("admins", { auth_user_id: id }) : []
  const active = rows.filter((admin) => admin.active !== false).map((admin) => ({ id: admin.id, name: admin.name, phone: admin.phone, email: admin.email, role: admin.role, firmId: admin.firmId, companyId: admin.companyId, active: admin.active }))
  return { ops: active.filter((admin) => admin.role !== "company_admin"), company: active.filter((admin) => admin.role === "company_admin"), needsMfa: !!status?.needsMfa }
}
async function claimStaff() {
  for (const portal of ["ops", "company"]) await rpc("claim_admin", { p_portal: portal }).catch(() => undefined)
}
async function loadDriver(id: string, fallback: Driver): Promise<Driver> {
  return (await loadDrivers()).find((driver) => driver.id === id) ?? { ...fallback, documents: [] }
}

/** Step 9: what to reload after archiving or restoring each kind of record. */
const archiveTopics: Record<ArchiveKind, Topic[]> = {
  firm: ["firms"], driver: ["drivers"], car: ["cars", "drivers"], customer: ["riders"], company: ["companies"], route: ["routes"],
  place: ["places"], incident: ["incidents"], trip: ["trips"], admin: ["admins"],
}

export const supabaseSource: DataSource = {
  subscribe(topics, callback) {
    ensureRealtime()
    const listener = { topics, callback }
    listeners.add(listener)
    return () => listeners.delete(listener)
  },

  // ── Reads (RLS decides what each person gets) ──
  async getFirms() {
    return select<Firm>("firms")
  },
  getCompanies: () => select<Company>("companies"),
  // Step 21: the database only lets a customer read their own company (policy "companies").
  async getMyCompany() {
    const uid = (await db().auth.getSession()).data.session?.user.id
    if (!uid) return undefined
    const { data: me } = await db().from("riders").select("company_id").eq("auth_user_id", uid).maybeSingle()
    if (!me?.company_id) return undefined
    return (await select<Company>("companies", { id: me.company_id }))[0]
  },
  getRiders: () => select<Rider>("riders"),
  async getRider(id) {
    return (await select<Rider>("riders", { id: id }))[0]
  },
  getDrivers: async () => {
    await expire()
    return loadDrivers()
  },
  getCars: loadCars,
  async getTrips() {
    await expire()
    return byNewest(await select<Trip>("trips"))
  },
  async getTrip(id) {
    await expire()
    return (await select<Trip>("trips", { id: id }))[0]
  },
  async getRiderTrips(riderId) {
    await expire()
    return byNewest(await select<Trip>("trips", { rider_id: riderId }))
  },
  async getTripAssignment(tripId) {
    const trip = await this.getTrip(tripId)
    if (!trip) return undefined
    const [drivers, cars, firms, riders] = await Promise.all([trip.driverId ? loadDrivers() : Promise.resolve([]), trip.carId ? loadCars() : Promise.resolve([]), select<Firm>("firms"), select<Rider>("riders")])
    return { trip, driver: drivers.find((item) => item.id === trip.driverId), car: cars.find((item) => item.id === trip.carId), firm: firms.find((item) => item.id === trip.firmId), rider: riders.find((item) => item.id === trip.riderId) }
  },
  async getOffers(driverId) {
    await expire()
    const rows = await select<JobOffer>("job_offers")
    return rows.filter((offer) => !driverId || offer.driverId === driverId)
  },
  getCommuteRoutes: () => select<CommuteRoute>("commute_routes"),
  getFeeInvoices: () => select<FeeInvoice>("fee_invoices"),
  getCompanyInvoices: () => select<CompanyInvoice>("company_invoices"),
  getIncidents: () => select<Incident>("incidents"),
  async getPricing(): Promise<PricingConfig> {
    const [plans, zones, tariffs] = await Promise.all([select<PricingConfig["plans"][number]>("pricing_plans"), select<PricingConfig["airportZones"][number]>("airport_zones"), select<Tariff & { id: number }>("pricing_tariff")])
    const row = tariffs[0] as (Tariff & { id?: number; updatedAt?: string }) | undefined
    const tariff: Tariff | undefined = row ? { ...row } : undefined
    if (tariff) {
      delete (tariff as { id?: number }).id
      delete (tariff as { updatedAt?: string }).updatedAt
    }
    return { plans: plans.sort((a, b) => a.name.localeCompare(b.name)), airportZones: zones, ...(tariff ? { tariff } : {}) }
  },
  getAdmins: () => select<AdminUser>("admins"),

  // ── Sign-in ──
  async requestSignInCode(phone) {
    const normalized = normalizePhone(phone)
    if (!normalized) throw new Error("Enter a valid Rwandan mobile number")
    const { error } = await db().auth.signInWithOtp({ phone: `+${normalized.replace(/\D/g, "")}` })
    if (!error) return { sent: true }
    // No SMS provider is set up yet (it needs Flyt Ltd's approval). Local Supabase has test codes for seeded phones.
    if ((error as { code?: string }).code === "phone_provider_disabled" || /phone provider/i.test(error.message)) {
      if (isLocalSupabase) return { sent: false, note: "No SMS is sent on local Supabase. Seeded phones use the test code from supabase/config.toml." }
      throw new Error("SMS sign-in is not set up yet")
    }
    throw new Error(error.message)
  },
  async signInAdmin({ phone, code, portal }) {
    await sessionPhone(phone, code)
    return camelAll<AdminUser>(await rpc<Row[]>("claim_admin", { p_portal: portal }))
  },
  async getSignedInAdmins(portal) {
    const { data } = await db().auth.getSession()
    if (!data.session) return []
    const roles = portal === "ops" ? ["platform_admin", "firm_admin"] : ["company_admin"]
    const mine = await select<AdminUser & { authUserId?: string }>("admins", { auth_user_id: data.session!.user.id })
    return mine.filter((admin) => roles.includes(admin.role) && admin.active !== false).map((admin) => ({ id: admin.id, name: admin.name, phone: admin.phone, email: admin.email, role: admin.role, firmId: admin.firmId, companyId: admin.companyId, active: admin.active }))
  },
  async signOut() {
    const { data } = await db().auth.getSession()
    if (data.session?.user.email) await logAuth("sign_out", data.session.user.email, "customer")
    await db().auth.signOut()
    notify(["riders", "drivers", "admins"])
  },

  // ── Step 3b: email and password ──
  async signUpCustomer(input) {
    if (!input.name.trim()) throw new Error("Enter your name")
    if (!normalizePhone(input.phone)) throw new Error("Enter a valid Rwandan mobile number")
    if (!input.consent) throw new Error("Accept the Terms and Privacy Policy to continue")
    const signedIn = await signUpOrIn(input.email, input.password, "customer", { name: input.name.trim(), phone: input.phone, consent: true })
    if (!signedIn) return { status: "check_email" }
    const rider = await write(["riders"], async () => one<Rider>(await rpc("register_rider", { p_name: input.name.trim(), p_phone: input.phone, p_consent: true })))
    await logAuth("sign_in", input.email, "customer")
    return { status: "signed_in", account: rider }
  },
  async signInCustomer(email, password) {
    const address = await passwordSignIn(email, password, "customer")
    // First sign-in after confirming the email: the account is made from what was given at sign-up.
    const rider = await write(["riders"], async () => one<Rider>(await rpc("register_rider")))
    await logAuth("sign_in", address, "customer")
    return rider
  },
  async signUpDriver(input) {
    if (!input.firmId) throw new Error("Choose how you drive")
    if (!input.name.trim()) throw new Error("Enter your name")
    if (!normalizePhone(input.phone)) throw new Error("Enter a valid Rwandan mobile number")
    if (!input.consent) throw new Error("Accept the Terms and Privacy Policy to continue")
    const signedIn = await signUpOrIn(input.email, input.password, "driver", { name: input.name.trim(), phone: input.phone, consent: true, firmId: input.firmId })
    if (!signedIn) return { status: "check_email" }
    const row = await write(["drivers"], async () => one<Driver>(await rpc("register_driver", { p_firm: input.firmId, p_name: input.name.trim(), p_phone: input.phone, p_consent: true })))
    await logAuth("sign_in", input.email, "driver")
    return { status: "signed_in", account: await loadDriver(row.id, row) }
  },
  async signInDriverByEmail(email, password) {
    const address = await passwordSignIn(email, password, "driver")
    let row: Driver
    try {
      row = one<Driver>(await rpc("claim_driver"))
    } catch (error) {
      // Signed up while "confirm your email" was on: make the driver account from the sign-up details now.
      const meta = (await db().auth.getUser()).data.user?.user_metadata ?? {}
      if (!(error instanceof Error && /no driver account/i.test(error.message)) || !meta.firmId) throw error
      row = one<Driver>(await rpc("register_driver", { p_firm: meta.firmId, p_name: meta.name, p_phone: meta.phone, p_consent: !!meta.consent }))
    }
    await logAuth("sign_in", address, "driver")
    notify(["drivers"])
    return loadDriver(row.id, row)
  },
  async signInStaff(email, password) {
    const address = await passwordSignIn(email, password, "staff")
    // Links nothing new unless the email was proven; reports "no access" clearly.
    let ops: unknown, company: unknown
    try {
      ops = await rpc("claim_admin", { p_portal: "ops" })
    } catch (error) {
      ops = error
    }
    try {
      company = await rpc("claim_admin", { p_portal: "company" })
    } catch (error) {
      company = error
    }
    const roles = await staffRoles()
    if (!roles.ops.length && !roles.company.length) {
      await logAuth("failed_sign_in", address, "staff")
      await db().auth.signOut()
      throw ops instanceof Error ? ops : company instanceof Error ? company : new Error("This email has no access here. Ask a Flyt platform admin to add you.")
    }
    await logAuth("sign_in", address, "staff")
    notify(allTopics)
    return roles
  },
  async getStaffSignIn() {
    const { data } = await db().auth.getSession()
    if (!data.session) return { ops: [], company: [], needsMfa: false }
    return staffRoles()
  },
  async getMyAccounts() {
    // One session per browser: the same answer for every app. No session = signed out (no network needed).
    const { data } = await db().auth.getSession()
    const uid = data.session?.user.id
    if (!uid) return { signedIn: false, staff: { ops: [], company: [], needsMfa: false } }
    const [riders, drivers, staff] = await Promise.all([select<Rider>("riders", { auth_user_id: uid }), select<Driver>("drivers", { auth_user_id: uid }), staffRoles()])
    return { signedIn: true, customerId: riders[0]?.id, driverId: drivers[0]?.id, staff }
  },
  async requestPasswordCode(login, portal) {
    const key = cleanLogin(login)
    // A phone number: the account-code function finds its email on the server and sends the code there.
    if (!isEmailLogin(key)) {
      await accountCode({ action: "send", login: key, portal })
      return { sent: true, note: isLocalSupabase ? "Local Supabase: the code is in the local inbox at http://127.0.0.1:54324" : undefined }
    }
    const address = key
    // Staff and firm-made drivers may have no login yet: the code makes one. Customers sign up instead.
    const { error } = await db().auth.signInWithOtp({ email: address, options: { shouldCreateUser: portal !== "customer" } })
    if (error) throw new Error(authMessage(error.message))
    await logAuth("reset_requested", address, portal)
    return { sent: true, note: isLocalSupabase ? "Local Supabase: the code is in the local inbox at http://127.0.0.1:54324" : undefined }
  },
  async setPasswordWithCode({ login, code, password, portal }) {
    const key = cleanLogin(login)
    if (!/^\d{6}$/.test(code)) throw new Error("Enter the 6-digit code from the email")
    checkPassword(password)
    if (isEmailLogin(key)) {
      const { error } = await db().auth.verifyOtp({ email: key, token: code, type: "email" })
      if (error) throw new Error(authMessage(error.message))
    } else {
      const session = await accountCode<{ access_token: string; refresh_token: string }>({ action: "verify", login: key, code, portal })
      const { error } = await db().auth.setSession(session)
      if (error) throw new Error(authMessage(error.message))
    }
    const address = (await db().auth.getUser()).data.user?.email ?? key
    const { error: passwordError } = await db().auth.updateUser({ password })
    if (passwordError && !/same.*password|different from the old/i.test(passwordError.message)) throw new Error(authMessage(passwordError.message))
    // The email is proven in this session: link a staff invite or a driver a firm added.
    if (portal === "staff") await claimStaff()
    if (portal === "driver") await rpc("claim_driver").catch(() => undefined)
    await logAuth("password_reset", address, portal)
  },
  async getSignupFirms() {
    return camelAll<SignupFirm>(await rpc<Row[]>("signup_firms"))
  },
  // Step 21: driver recruiting (every rule in Postgres: 20261209000100_driver_recruiting.sql).
  getMyRecord: () => rpc<MyRecord>("my_record").then((row) => ({ ...row, settings: row.settings ?? DEFAULT_RECRUIT_SETTINGS, offers: row.offers ?? [], move: row.move ?? undefined })),
  getDriverRecord: (driverId) => rpc<{ stats: DriverStats; score: DriverScore; open: boolean }>("driver_record", { p_driver: driverId }),
  setOpenToOffers: (on, wants, zones) => write(["drivers"], () => rpc<void>("set_open_to_offers", { p_on: on, p_wants: wants, p_zones: zones })),
  getRecruitList: () => rpc<RecruitRow[]>("recruit_list"),
  makeRecruitOffer: async (input) => {
    await write(["drivers"], () => rpc("make_recruit_offer", { p_driver: input.driverId, p_kind: input.kind, p_car: input.carId ?? null, p_weekly: input.weeklyRwf ?? null, p_deposit: input.depositRwf ?? null, p_start: input.startOn ?? null, p_note: input.note ?? null }))
  },
  answerRecruitOffer: (offerId, accept) => write(["drivers", "notifications"], () => rpc<void>("answer_recruit_offer", { p_offer: offerId, p_accept: accept })),
  withdrawRecruitOffer: (offerId, reason) => write(["drivers"], () => rpc<void>("withdraw_recruit_offer", { p_offer: offerId, p_reason: reason })),
  decideDriverMove: (moveId, approve, reason) => write(["drivers"], () => rpc<void>("decide_driver_move", { p_move: moveId, p_approve: approve, p_reason: reason ?? null })),
  getRecruitActivity: () => rpc<RecruitActivity>("recruit_activity").then((row) => ({ ...row, blockedUntil: row.blockedUntil ?? undefined })),
  setRecruitSettings: (settings, reason) => write(["drivers", "audit"], () => rpc<void>("set_recruit_settings", { p_settings: settings, p_reason: reason })),
  confirmIncident: (incidentId, reason) => write(["incidents", "drivers"], () => rpc<void>("confirm_incident", { p_incident: incidentId, p_reason: reason })),
  getAccounts: async () => (await rpc<LoginAccount[]>("ops_accounts")).map((row) => camel<LoginAccount>(row as unknown as Row)),
  setAccountAccess: (kind, id, on, reason) => write(["audit", "riders", "drivers", "admins"], () => rpc("set_account_access", { p_kind: kind, p_id: id, p_on: on, p_reason: accountReason(reason) })),
  giveTempPassword: (kind, id, reason) => write(["audit", "riders", "drivers", "admins"], () => rpc<string>("give_temp_password", { p_kind: kind, p_id: id, p_reason: accountReason(reason) })),
  signOutEverywhere: (kind, id, reason) => write(["audit"], () => rpc("sign_out_everywhere", { p_kind: kind, p_id: id, p_reason: accountReason(reason) })),
  async sendResetCode(kind, id, reason) {
    const email = await write(["audit"], () => rpc<string>("note_reset_code", { p_kind: kind, p_id: id, p_reason: accountReason(reason) }))
    await accountCode({ action: "send", login: email, portal: kind })
    return { note: isLocalSupabase ? "Local Supabase: the code is in the local inbox at http://127.0.0.1:54324" : undefined }
  },
  async changeMyPassword({ password, portal }) {
    checkPassword(password)
    const { data } = await db().auth.getSession()
    if (!data.session) throw new Error("Sign in again with the temporary password")
    const { error } = await db().auth.updateUser({ password })
    if (error) throw new Error(/same.*password|different from the old/i.test(error.message) ? "Choose a password different from the temporary one" : authMessage(error.message))
    await rpc("password_changed")
    await logAuth("password_reset", data.session.user.email ?? "", portal)
  },
  async getSignInHistory() {
    const { data, error } = await db().from("sign_in_history").select("*").order("at", { ascending: false }).limit(500)
    fail(error)
    return camelAll<SignInEvent & { id: number }>(data as Row[]).map((row) => ({ ...row, id: String(row.id) }))
  },

  // ── Riders ──
  async signInRider({ phone, code, name, consent }) {
    await sessionPhone(phone, code)
    return write(["riders"], async () => one<Rider>(await rpc("register_rider", { p_name: name ?? null, p_phone: phone, p_consent: consent })))
  },
  updateRider: (_riderId, update) =>
    write(["riders"], async () => one<Rider>(await rpc("update_rider_profile", { p_name: update.name ?? null, p_language: update.language ?? null, p_saved_places: update.savedPlaces ?? null, p_emergency_contacts: update.emergencyContacts ?? null }))),

  // ── Booking and trip status ──
  quoteTrip: (input) =>
    input.pickupAt && input.dropoffAt
      ? rpc("quote_trip_at", { p_type: input.type, p_pickup_lat: input.pickupAt.lat, p_pickup_lng: input.pickupAt.lng, p_dropoff_lat: input.dropoffAt.lat, p_dropoff_lng: input.dropoffAt.lng, p_hire_quantity: input.hireQuantity ?? null })
      : rpc("quote_trip", { p_type: input.type, p_pickup: input.pickup, p_dropoff: input.dropoff, p_hire_quantity: input.hireQuantity ?? null }),
  getPickupEtas: (pickup, types) =>
    typeof pickup === "string" ? rpc("pickup_etas", { p_pickup: pickup, p_types: types }) : rpc("pickup_etas_at", { p_lat: pickup.lat, p_lng: pickup.lng, p_types: types }),
  getRoadFactor: async () => Number(await rpc<number | string>("road_factor")),
  createBooking: (input) =>
    write(["trips"], async () =>
      one<Trip>(
        input.pickupAt && input.dropoffAt
          ? await rpc("create_booking_at", {
              p_pickup_lat: input.pickupAt.lat,
              p_pickup_lng: input.pickupAt.lng,
              p_pickup_address: input.pickupAt.address ?? null,
              p_dropoff_lat: input.dropoffAt.lat,
              p_dropoff_lng: input.dropoffAt.lng,
              p_dropoff_address: input.dropoffAt.address ?? null,
              p_type: input.type,
              p_payment_method: input.paymentMethod,
              p_hire_quantity: input.hireQuantity ?? null,
              p_scheduled_for: input.scheduledFor ?? null,
              p_pickup_name: input.pickupAt.name ?? null,
              p_dropoff_name: input.dropoffAt.name ?? null,
            })
          : await rpc("create_booking", { p_pickup: input.pickup, p_dropoff: input.dropoff, p_type: input.type, p_payment_method: input.paymentMethod, p_hire_quantity: input.hireQuantity ?? null, p_scheduled_for: input.scheduledFor ?? null }),
      ),
    ),
  // Who may dispatch is checked in Postgres (app.require_dispatch) from the signed-in person.
  assignDriver: (tripId, driverId) => write(["trips", "drivers", "cars", "offers"], async () => one<Trip>(await rpc("assign_driver", { p_trip: tripId, p_driver: driverId }))),
  reassignDriver: (tripId, driverId) => write(["trips", "drivers", "cars", "offers"], async () => one<Trip>(await rpc("reassign_driver", { p_trip: tripId, p_driver: driverId }))),
  stopAutoOffer: (tripId) => write(["trips"], async () => one<Trip>(await rpc("stop_auto_offer", { p_trip: tripId }))),
  setFirmAutoOffer: (firmId, on) => write(["firms"], async () => one<Firm>(await rpc("set_firm_auto_offer", { p_firm: firmId, p_on: on }))),
  respondOffer: (offerId, accept) => write(["trips", "offers", "drivers", "cars"], async () => one<Trip>(await rpc("respond_offer", { p_offer: offerId, p_accept: accept }))),
  driverArrived: (tripId) => write(["trips"], async () => one<Trip>(await rpc("driver_arrived", { p_trip: tripId }))),
  startTrip: (tripId, pin) =>
    write(["trips"], async () => {
      if (!pin || !/^\d{4}$/.test(pin)) throw new Error("Enter the customer's 4-digit trip PIN")
      const row = await rpc<Row | null>("start_trip", { p_trip: tripId, p_pin: pin })
      // A wrong PIN is counted in Postgres and returns no trip.
      if (!row || !row.id) throw new Error("That PIN is not right. Ask the customer for the PIN in their app")
      return one<Trip>(row)
    }),
  endTrip: (tripId) => write(["trips", "drivers", "cars"], async () => one<Trip>(await rpc("end_trip", { p_trip: tripId }))),
  pauseTrip: (tripId) => write(["trips"], async () => one<Trip>(await rpc("pause_trip", { p_trip: tripId }))),
  resumeTrip: (tripId) => write(["trips"], async () => one<Trip>(await rpc("resume_trip", { p_trip: tripId }))),
  // Who cancels (rider, driver or Ops) is worked out in Postgres from the signed-in person.
  cancelTrip: (tripId, _by, reason) => write(["trips", "drivers", "cars", "offers"], async () => one<Trip>(await rpc("cancel_trip", { p_trip: tripId, p_reason: reason }))),
  markNoDriverFound: (tripId) => write(["trips"], async () => one<Trip>(await rpc("mark_no_driver_found", { p_trip: tripId }))),

  // ── Payment and ratings ──
  riderMarkPaid: (tripId) => write(["trips"], async () => one<Trip>(await rpc("rider_mark_paid", { p_trip: tripId }))),
  confirmPayment: (tripId, received) => write(["trips"], async () => one<Trip>(await rpc("confirm_payment", { p_trip: tripId, p_received: received }))),
  rateTrip: (tripId, rating, tags, comment) => write(["trips"], async () => one<Trip>(await rpc("rate_trip", { p_trip: tripId, p_rating: rating, p_tags: tags ?? null, p_comment: comment ?? null }))),
  rateRider: (tripId, rating) => write(["trips"], async () => one<Trip>(await rpc("rate_rider", { p_trip: tripId, p_rating: rating }))),

  // ── Fleet ──
  addFirm: (input) => write(["firms"], async () => one<Firm>(await rpc("add_firm", { p: input }))),
  addDriver: async (input) => {
    const row = await write(["drivers"], async () => one<Driver>(await rpc("add_driver", { p: input })))
    return (await loadDrivers()).find((driver) => driver.id === row.id) ?? { ...row, documents: [] }
  },
  addCar: async (input) => {
    const row = await write(["cars"], async () => one<Car>(await rpc("add_car", { p: input })))
    return (await loadCars()).find((car) => car.id === row.id) ?? { ...row, documents: [] }
  },
  setDriverApproval: async (driverId, approval) => {
    await write(["drivers"], () => rpc("set_driver_approval", { p_driver: driverId, p_approval: approval }))
    return (await loadDrivers()).find((driver) => driver.id === driverId)!
  },
  reviewDocument: ({ owner, ownerId, type, decision, reason }) =>
    write([owner === "driver" ? "drivers" : "cars"], async () => toDoc(one<DocRow>(await rpc("review_document", { p_owner: owner, p_owner_id: ownerId, p_type: type, p_decision: decision, p_reason: reason ?? null })))),

  // ── Companies and staff ──
  addCompany: (input) => write(["companies"], async () => one<Company>(await rpc("add_company", { p: input }))),
  addStaff: (companyId, input) => write(["riders"], async () => one<Rider>(await rpc("add_staff", { p_company: companyId, p_name: input.name, p_phone: input.phone }))),
  removeStaff: (companyId, riderId) => write(["riders", "routes"], async () => one<Rider>(await rpc("remove_staff", { p_company: companyId, p_rider: riderId }))),

  // ── Invoices (totals in Postgres) ──
  generateInvoices: (period) => write(["invoices"], () => rpc("generate_invoices", { p_period: period })),
  setInvoiceStatus: (kind, invoiceId, status) => write(["invoices"], async () => one<FeeInvoice | CompanyInvoice>(await rpc("set_invoice_status", { p_kind: kind, p_invoice: invoiceId, p_status: status }))),
  correctTripFare: ({ tripId, fare, reason }) => write(["trips"], async () => one<Trip>(await rpc("correct_trip_fare", { p_trip: tripId, p_fare: fare, p_reason: reason }))),

  // ── Team ──
  addAdmin: (input) => write(["admins"], async () => one<AdminUser>(await rpc("add_admin", { p_name: input.name, p_phone: input.phone, p_role: input.role, p_firm: input.firmId ?? null, p_company: input.companyId ?? null }))),
  removeAdmin: (adminId) => write(["admins", "audit"], async () => void (await rpc("remove_admin", { p_admin: adminId }))),
  // ── Phase 9: team ──
  inviteAdmin: (input) => write(["admins", "audit"], async () => one<AdminUser>(await rpc("invite_admin", { p_name: input.name, p_email: input.email, p_role: input.role, p_firm: input.firmId ?? null, p_company: input.companyId ?? null, p_phone: input.phone?.trim() || null }))),
  updateAdmin: (adminId, update) =>
    write(["admins", "audit"], async () => {
      let row = one<AdminUser>(await rpc("update_admin", { p_admin: adminId, p_name: update.name, p_role: update.role, p_firm: update.firmId ?? null, p_company: update.companyId ?? null }))
      // Step 11: a changed phone number (checked free, back to "not verified", audited).
      if (update.phone !== undefined && (normalizePhone(update.phone) ?? update.phone.trim()) !== (row.phone ?? "")) row = one<AdminUser>(await rpc("set_admin_phone", { p_admin: adminId, p_phone: update.phone.trim() || null }))
      return row
    }),
  changeMyPhone: (_app, _id, phone) =>
    write(["riders", "drivers", "admins"], async () => {
      if (!normalizePhone(phone)) throw new Error("Enter a valid Rwandan mobile number")
      return String(await rpc("change_my_phone", { p_phone: phone }))
    }),
  setAdminActive: (adminId, active) => write(["admins", "audit"], async () => one<AdminUser>(await rpc("set_admin_active", { p_admin: adminId, p_active: active }))),

  // ── Phase 9: admin email sign-in and the authenticator app ──
  async requestAdminCode(email) {
    const address = email.trim().toLowerCase()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) throw new Error("Enter a valid email address")
    const { error } = await db().auth.signInWithOtp({ email: address, options: { shouldCreateUser: true } })
    if (error) throw new Error(/rate limit/i.test(error.message) ? "Too many codes asked for. Wait a few minutes and try again" : error.message)
    return { sent: true, note: isLocalSupabase ? "Local Supabase: the code is in the local inbox at http://127.0.0.1:54324" : undefined }
  },
  async verifyAdminCode({ email, code, portal }) {
    if (!/^\d{6}$/.test(code)) throw new Error("Enter the 6-digit code from the email")
    const { error } = await db().auth.verifyOtp({ email: email.trim().toLowerCase(), token: code, type: "email" })
    if (error) throw new Error(/expired|invalid/i.test(error.message) ? "That code is wrong or has expired" : error.message)
    await rpc("claim_admin", { p_portal: portal })
    return this.getAdminSession(portal)
  },
  async getAdminSession(portal) {
    const { data } = await db().auth.getSession()
    if (!data.session) return { admins: [], needsMfa: false, hasAuthenticator: false }
    const [status, factors] = await Promise.all([rpc<{ needsMfa: boolean }>("my_admin_status"), db().auth.mfa.listFactors()])
    const admins = await this.getSignedInAdmins(portal)
    return { admins, needsMfa: !!status?.needsMfa, hasAuthenticator: !!factors.data?.totp.some((factor) => factor.status === "verified") }
  },
  async enrolAuthenticator() {
    // Start fresh: an earlier, unfinished link would block a new one.
    const existing = await db().auth.mfa.listFactors()
    for (const factor of existing.data?.all ?? []) if (factor.factor_type === "totp" && factor.status !== "verified") await db().auth.mfa.unenroll({ factorId: factor.id })
    const { data, error } = await db().auth.mfa.enroll({ factorType: "totp", friendlyName: `Flyt ${new Date().toISOString()}` })
    fail(error)
    return { factorId: data!.id, qrCode: data!.totp.qr_code, secret: data!.totp.secret }
  },
  async verifyAuthenticator(code, factorId) {
    if (!/^\d{6}$/.test(code)) throw new Error("Enter the 6-digit code from your authenticator app")
    let id = factorId
    if (!id) {
      const factors = await db().auth.mfa.listFactors()
      id = factors.data?.totp.find((factor) => factor.status === "verified")?.id
    }
    if (!id) throw new Error("Set up your authenticator app first")
    const { error } = await db().auth.mfa.challengeAndVerify({ factorId: id, code })
    if (error) throw new Error(/invalid|expired/i.test(error.message) ? "That code is not right. Check the time on your phone and try the newest code" : error.message)
    notify(allTopics)
  },

  // ── Phase 9: run Flyt from Ops ──
  updateFirm: (firmId, update) => write(["firms", "audit"], async () => one<Firm>(await rpc("update_firm", { p_firm: firmId, p: update }))),
  updateDriver: async (driverId, update) => {
    await write(["drivers", "cars", "audit"], () => rpc("update_driver", { p_driver: driverId, p: update }))
    return (await loadDrivers()).find((driver) => driver.id === driverId)!
  },
  updateCar: async (carId, update) => {
    await write(["cars", "audit"], () => rpc("update_car", { p_car: carId, p: update }))
    return (await loadCars()).find((car) => car.id === carId)!
  },
  updateCompany: (companyId, update) => write(["companies", "audit"], async () => one<Company>(await rpc("update_company", { p_company: companyId, p: update }))),
  saveCommuteRoute: (input) => write(["routes", "audit"], async () => one<CommuteRoute>(await rpc("save_commute_route", { p: input }))),
  async getPlaces() {
    const [placeRows, distanceRows] = await Promise.all([select<Place>("places"), select<{ fromPlace: string; toPlace: string; km: number | string }>("place_distances")])
    return { places: placeRows.sort((a, b) => a.name.localeCompare(b.name)), distances: distanceRows.map((row) => ({ from: row.fromPlace, to: row.toPlace, km: Number(row.km) })) }
  },
  savePlace: (input) => write(["places", "audit"], async () => one<Place>(await rpc("save_place", { p_id: input.id ?? null, p_name: input.name, p_lat: input.lat, p_lng: input.lng }))),
  setDistance: (from, to, km) => write(["places", "audit"], async () => void (await rpc("set_distance", { p_from: from, p_to: to, p_km: km }))),
  getPushSettings: async () => (await rpc<PushSettings>("get_push_settings")) ?? { secretSet: false, subscriptions: 0 },
  async setPushSettings(functionUrl, secret) {
    await write(["extras", "audit"], () => rpc("set_push_settings", { p_function_url: functionUrl, p_secret: secret ?? null }))
    return this.getPushSettings()
  },
  async getAuditLog() {
    const { data, error } = await db().from("audit_log").select("*").order("at", { ascending: false }).limit(1000)
    fail(error)
    return camelAll<AuditEntry & { id: number }>(data as Row[]).map((row) => ({ ...row, id: String(row.id) }))
  },
  logCompanyView: (companyId) => write(["audit"], async () => void (await rpc("log_company_view", { p_company: companyId }))),
  getSystemHealth: async () => {
    const health = await rpc<SystemHealth>("system_health")
    return { ...health, cronJobs: health.cronJobs ?? [], errors: health.errors ?? [] }
  },


  // ── Drivers ──
  async signInDriver({ phone, code }) {
    await sessionPhone(phone, code)
    const row = one<Driver>(await rpc("claim_driver"))
    return (await loadDrivers()).find((driver) => driver.id === row.id) ?? { ...row, documents: [] }
  },
  async getDriverTrips(driverId) {
    await expire()
    return byNewest(await select<Trip>("trips", { driver_id: driverId }))
  },
  async getDriverJob(tripId) {
    const trip = await this.getTrip(tripId)
    if (!trip) return undefined
    const rider = await rpc<{ firstName: string; phone?: string | null; rating?: number | null; tripCount: number; verified?: boolean } | null>("driver_job", { p_trip: tripId })
    if (!rider) return undefined
    const [cars, firms] = await Promise.all([select<Car>("cars"), select<Firm>("firms")])
    const car = cars.find((item) => item.id === trip.carId)
    return { trip, rider: { firstName: rider.firstName, phone: rider.phone ?? undefined, rating: rider.rating ?? undefined, tripCount: rider.tripCount, verified: !!rider.verified }, car: car && { ...car, documents: [] }, firm: firms.find((item) => item.id === trip.firmId) }
  },
  async submitDocument(driverId, type, expiryDate, file) {
    let path: string | null = null
    if (file) {
      // Private bucket, the driver's own folder. Only the driver, their firm admin and platform admins can open it.
      const extension = file.type === "application/pdf" ? "pdf" : file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg"
      path = `${driverId}/${type}/${Date.now()}.${extension}`
      const { error } = await db().storage.from("documents").upload(path, file, { contentType: file.type, upsert: false })
      fail(error)
    }
    await write(["drivers"], () => rpc("submit_document", { p_type: type, p_expiry: type === "national_id" ? null : expiryDate, p_file_path: path }))
    return (await loadDrivers()).find((driver) => driver.id === driverId)!
  },
  async getDocumentFileUrl(owner, ownerId, type) {
    const docs = await loadDocuments()
    const doc = docs.find((item) => item.type === type && (owner === "driver" ? item.driverId === ownerId : item.carId === ownerId))
    if (!doc?.filePath) return undefined
    // A short-lived link: it stops working after 60 seconds.
    const { data, error } = await db().storage.from("documents").createSignedUrl(doc.filePath, 60)
    fail(error)
    return data?.signedUrl
  },
  async setDriverPresence(driverId, presence) {
    await write(["drivers"], () => rpc("set_driver_presence", { p_presence: presence }))
    return (await loadDrivers()).find((driver) => driver.id === driverId)!
  },

  // ── Pricing ──
  async setActivePlan(name) {
    await write(["pricing"], () => rpc("set_active_plan", { p_name: name }))
    return this.getPricing()
  },
  async updatePlan(name, values) {
    await write(["pricing"], () => rpc("update_plan", { p_name: name, p_first_km: values.firstKm ?? null, p_per_km: values.perKm ?? null, p_shared_seat_percent: values.sharedSeatPercent ?? null }))
    return this.getPricing()
  },
  async updateAirportZones(zones) {
    await write(["pricing"], () => rpc("update_airport_zones", { p_zones: zones }))
    return this.getPricing()
  },
  async setTariff(tariff) {
    await write(["pricing"], () =>
      rpc("set_tariff", {
        p_name: tariff.name,
        p_decided_on: tariff.decidedOn || null,
        p_airport_first_km: tariff.airportFirstKm ?? null,
        p_airport_per_km: tariff.airportPerKm ?? null,
        p_waiting_free_minutes: tariff.waitingFreeMinutes,
        p_waiting_block_minutes: tariff.waitingBlockMinutes,
        p_waiting_block_rwf: tariff.waitingBlockRwf,
      }),
    )
    return this.getPricing()
  },
  setFirmFee: (firmId, feePercent) => write(["firms"], async () => one<Firm>(await rpc("set_firm_fee", { p_firm: firmId, p_fee_percent: feePercent }))),
  setFirmRates: (firmId, rates) => write(["firms"], async () => one<Firm>(await rpc("set_firm_rates", { p_firm: firmId, p_hourly_rate: rates.hourlyRate ?? null, p_daily_rate: rates.dailyRate ?? null }))),

  // ── Incidents ──
  reportIncident: (input) => write(["incidents"], async () => one<Incident>(await rpc("report_incident", { p_type: input.type, p_description: input.description, p_trip: input.tripId ?? null }))),
  updateIncident: (incidentId, update) => write(["incidents"], async () => one<Incident>(await rpc("update_incident", { p_incident: incidentId, p_status: update.status ?? null, p_note: update.note ?? null }))),

  // ── Phase 6B additions (RLS limits reads; RPC functions check every write) ──
  async getNotifications() {
    const { data: session } = await db().auth.getSession()
    if (!session.session) return []
    const { data, error } = await db().from("notifications").select("*").order("created_at", { ascending: false }).limit(100)
    fail(error)
    return camelAll<AppNotification>(data as Row[]).map((item): AppNotification => ({ id: item.id, type: item.type, title: item.title, body: item.body, link: item.link, tripId: item.tripId, createdAt: item.createdAt, readAt: item.readAt }))
  },
  markNotificationsRead: (_viewer, ids) => write(["notifications"], async () => void (await rpc("mark_notifications_read", { p_ids: ids ?? null }))),
  async getNotificationMutes() {
    const { data: session } = await db().auth.getSession()
    if (!session.session) return []
    return (await select<{ type: NotificationType }>("notification_mutes")).map((row) => row.type)
  },
  setNotificationMute: (_viewer, type, muted) => write(["notifications"], async () => void (await rpc("set_notification_mute", { p_type: type, p_muted: muted }))),
  savePushSubscription: (_viewer, subscription) => write(["notifications"], async () => void (await rpc("save_push_subscription", { p_endpoint: subscription.endpoint, p_p256dh: subscription.p256dh, p_auth: subscription.auth }))),
  deletePushSubscription: (endpoint) => write(["notifications"], async () => void (await rpc("delete_push_subscription", { p_endpoint: endpoint }))),

  async getTripPin(tripId) {
    // Only the rider of the trip (and platform admins) can read it.
    return (await select<{ pin: string }>("trip_pins", { trip_id: tripId }))[0]?.pin
  },

  async getChat(tripId, channel) {
    const rows = await select<ChatMessage>("chat_messages", { trip_id: tripId, channel })
    return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  },
  sendChat: ({ tripId, channel, body, quickReply }) => write(["chat"], async () => one<ChatMessage>(await rpc("send_chat", { p_trip: tripId, p_channel: channel, p_body: body, p_quick_reply: !!quickReply }))),

  async getFavouriteDrivers(riderId) {
    const rows = await select<FavouriteDriver>("favourite_drivers")
    return rows.filter((row) => !riderId || row.riderId === riderId)
  },
  setFavouriteDriver: (_riderId, driverId, favourite) => write(["extras"], async () => void (await rpc("set_favourite_driver", { p_driver: driverId, p_favourite: favourite }))),

  getDriverPreferences: () => select<DriverPreferences>("driver_preferences"),
  setDriverPreferences: (_driverId, preferences) =>
    write(["extras", "drivers"], async () => one<DriverPreferences>(await rpc("set_driver_preferences", { p_ride_types: preferences.rideTypes, p_heading_home_zone: preferences.headingHomeZone ?? null, p_heading_home_until: preferences.headingHomeZone ? (preferences.headingHomeUntil ?? null) : null }))),

  // The database knows who is asking (app.driver_id()), so the driver id is not sent.
  getBusyAreas: async () => camelAll<BusyArea>(await rpc<Row[]>("busy_areas")).map((area) => ({ zone: area.zone, waiting: area.waiting, notForYou: area.notForYou || undefined, reason: area.reason ?? undefined })),
  getFreeCars: async () => camelAll<FreeCar>(await rpc<Row[]>("free_cars")),

  createTripShare: (tripId) => write(["extras"], () => rpc<string>("create_trip_share", { p_trip: tripId })),
  revokeTripShares: (tripId) => write(["extras"], async () => void (await rpc("revoke_trip_shares", { p_trip: tripId }))),
  async getSharedTrip(token) {
    // Works without signing in (anon); the token is checked against its hash in Postgres.
    const view = await rpc<SharedTripView | null>("shared_trip", { p_token: token })
    return view ? (JSON.parse(JSON.stringify(view, (_key, value) => (value === null ? undefined : value))) as SharedTripView) : undefined
  },

  getLostItems: () => select<LostItem>("lost_items"),
  reportLostItem: (tripId, description) => write(["extras", "incidents", "chat"], async () => one<LostItem>(await rpc("report_lost_item", { p_trip: tripId, p_description: description }))),
  updateLostItem: (itemId, status) => write(["extras"], async () => one<LostItem>(await rpc("update_lost_item", { p_item: itemId, p_status: status }))),

  // ── Phase 10: live GPS ──
  // Not announced to this tab: other screens get it through Realtime, and the driver's own map uses the phone's reading.
  reportPosition: async (_driverId, { lat, lng, accuracy, heading, speed }) => void (await rpc("report_position", { p_lat: lat, p_lng: lng, p_accuracy: accuracy ?? null, p_heading: heading ?? null, p_speed: speed ?? null })),
  driverSeen: async () => void (await rpc("driver_heartbeat")),
  getOfferEndsAt: async (tripId) => (await rpc<string | null>("offer_ends_at", { p_trip: tripId })) ?? undefined,
  async getDriverPositions() {
    const rows = await select<{ driverId: string; lat: number; lng: number; accuracyM: number | null; heading: number | null; speedMps: number | null; at: string }>("driver_positions")
    return rows.map((row) => ({ driverId: row.driverId, lat: row.lat, lng: row.lng, accuracyM: row.accuracyM ?? undefined, heading: row.heading ?? undefined, speedMps: row.speedMps ?? undefined, at: row.at }))
  },
  async getTripRoute(tripId) {
    const rows = await select<{ tripId: string; lat: number; lng: number; at: string }>("trip_route_points", { trip_id: tripId })
    return rows.map(({ tripId: id, lat, lng, at }) => ({ tripId: id, lat, lng, at })).sort((a, b) => a.at.localeCompare(b.at))
  },

  // ── Phase 13: events. Written by database triggers; RLS limits firm admins to their firm. ──
  async getEvents(tripId) {
    let query = db().from("events").select("*")
    if (tripId) query = query.eq("trip_id", tripId)
    const { data, error } = await query.order("at", { ascending: false }).limit(1000)
    fail(error)
    return camelAll<FlytEvent & { id: number }>(data as Row[]).map((row) => ({ ...row, id: String(row.id), tripId: row.tripId ?? undefined, firmId: row.firmId ?? undefined, driverId: row.driverId ?? undefined, riderId: row.riderId ?? undefined }))
  },
  async exportEvents(fromDay, toDay) {
    const rows = await rpc<EventExportRow[]>("events_export", { p_from: fromDay, p_to: toDay })
    return (rows ?? []).map((row) => ({ ...row, trip: row.trip ?? undefined, firm: row.firm ?? undefined, driver: row.driver ?? undefined, rider: row.rider ?? undefined }))
  },

  getSettings: loadSettings,
  async setSetting(key, value) {
    await write(["extras"], () => rpc("set_setting", { p_key: settingKeys[key], p_value: value }))
    return loadSettings()
  },
  getBonusTargets: () => select<BonusTarget>("bonus_targets"),
  saveBonusTarget: (input) =>
    write(["extras"], async () => one<BonusTarget>(await rpc("save_bonus_target", { p_id: input.id ?? null, p_name: input.name, p_period: input.period, p_target: input.target, p_firm: input.firmId ?? null, p_active: input.active }))),
  getBonusProgress: async (driverId) => camelAll<BonusProgress>(await rpc<Row[]>("bonus_progress", { p_driver: driverId })),

  async getRewardPoints(riderId): Promise<RewardPoints> {
    const rows = await select<{ tripId?: string; points: number; reason: string; createdAt: string }>("reward_points", { rider_id: riderId })
    const entries = rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(({ tripId, points, reason, createdAt }) => ({ tripId, points, reason, createdAt }))
    return { total: entries.reduce((sum, entry) => sum + entry.points, 0), entries }
  },

  async getTipDetails(tripId) {
    return (await rpc<TipDetails | null>("tip_details", { p_trip: tripId })) ?? undefined
  },
  recordTip: (tripId, amount) => write(["extras"], async () => one<Tip>(await rpc("record_tip", { p_trip: tripId, p_amount: amount }))),
  getTips: () => select<Tip>("tips"),
  setFirmTips: (firmId, enabled) => write(["firms"], async () => one<Firm>(await rpc("set_firm_tips", { p_firm: firmId, p_enabled: enabled }))),
  markTipReceived: (tipId) => write(["extras"], async () => one<Tip>(await rpc("mark_tip_received", { p_tip: tipId }))),
  async setTipSettings(driverId, { optIn, momoNumber }) {
    await write(["drivers"], () => rpc("set_tip_settings", { p_opt_in: optIn, p_number: momoNumber ?? null }))
    return (await loadDrivers()).find((driver) => driver.id === driverId)!
  },

  // ── Step 9: platform-admin controls (Postgres checks the role and every rule) ──
  setChangeReason: async (reason) => void (await rpc("set_change_reason", { p_reason: reason })),
  archiveRecord: (kind, id, reason) => write([...archiveTopics[kind], "audit"], async () => void (await rpc("archive_record", { p_kind: kind, p_id: id, p_reason: reason }))),
  restoreRecord: (kind, id, reason) => write([...archiveTopics[kind], "audit"], async () => void (await rpc("restore_record", { p_kind: kind, p_id: id, p_reason: reason }))),
  opsUpdateCustomer: (riderId, update, reason) =>
    write(["riders", "audit"], async () => one<Rider>(await rpc("ops_update_customer", { p_rider: riderId, p_name: update.name, p_phone: update.phone, p_language: update.language, p_reason: reason ?? null }))),
  setCustomerSuspended: (riderId, suspended, reason) => write(["riders", "audit"], async () => one<Rider>(await rpc("set_customer_suspended", { p_rider: riderId, p_suspended: suspended, p_reason: reason }))),
  unlinkCustomerCompany: (riderId, reason) => write(["riders", "companies", "audit"], async () => one<Rider>(await rpc("unlink_customer_company", { p_rider: riderId, p_reason: reason }))),
  opsEditTrip: (tripId, edit, reason) => write(["trips", "audit"], async () => one<Trip>(await rpc("ops_edit_trip", { p_trip: tripId, p: edit, p_reason: reason }))),
  opsEndTrip: (tripId, reason) => write(["trips", "drivers", "cars", "audit"], async () => one<Trip>(await rpc("ops_end_trip", { p_trip: tripId, p_reason: reason }))),
  opsSetPayment: (tripId, status, reason) => write(["trips", "audit"], async () => one<Trip>(await rpc("ops_set_payment", { p_trip: tripId, p_status: status, p_reason: reason }))),
  opsBookAgain: (tripId, reason) => write(["trips"], async () => one<Trip>(await rpc("ops_book_again", { p_trip: tripId, p_reason: reason }))),
  voidTrip: (tripId, reason) => write(["trips", "invoices", "audit"], async () => one<Trip>(await rpc("void_trip", { p_trip: tripId, p_reason: reason }))),
  markCreditNoteIssued: (tripId) => write(["trips", "audit"], async () => one<Trip>(await rpc("mark_credit_note_issued", { p_trip: tripId }))),
  getInvoiceCredits: () => select<InvoiceCredit>("invoice_credits"),
  addInvoiceCredit: (kind, targetId, fare, fee, reason) =>
    write(["invoices", "audit"], async () => one<InvoiceCredit>(await rpc("add_invoice_credit", { p_kind: kind, p_target: targetId, p_fare: fare, p_fee: fee, p_reason: reason }))),
  getPricingChanges: async () => (await select<PricingChange>("pricing_changes")).sort((a, b) => b.startsAt.localeCompare(a.startsAt)),
  schedulePlanChange: (name, values, startsAt, reason) =>
    write(["pricing", "audit"], async () =>
      one<PricingChange>(await rpc("schedule_plan_change", { p_name: name, p_first_km: values.firstKm, p_per_km: values.perKm, p_shared_seat_percent: values.sharedSeatPercent, p_starts_at: startsAt, p_reason: reason })),
    ),
  cancelPlanChange: (id, reason) => write(["pricing", "audit"], async () => void (await rpc("cancel_plan_change", { p_id: id, p_reason: reason }))),
  moveToFirm: (kind, id, firmId, reason) => write(["drivers", "cars", "audit"], async () => void (await rpc("move_to_firm", { p_kind: kind, p_id: id, p_firm: firmId, p_reason: reason }))),
  setRoutePaused: (routeId, paused, reason) => write(["routes", "audit"], async () => void (await rpc("set_route_paused", { p_route: routeId, p_paused: paused, p_reason: reason }))),

  // ── Step 10: companies, staff groups, invites, seats, VAT (Postgres checks every rule) ──
  applyCompany: async (input) =>
    String(
      await rpc("apply_company", {
        p_name: input.name,
        p_tin: input.tin,
        p_contact: input.contactName,
        p_email: input.contactEmail,
        p_phone: input.phone,
        p_staff_count: input.staffCount,
        p_consent: input.consent,
      }),
    ),
  decideCompany: (companyId, approve, reason) => write(["companies", "admins", "audit"], async () => one<Company>(await rpc("decide_company", { p_company: companyId, p_approve: approve, p_reason: reason ?? null }))),
  setCompanySuspended: (companyId, suspended, reason) => write(["companies", "audit"], async () => one<Company>(await rpc("set_company_suspended", { p_company: companyId, p_suspended: suspended, p_reason: reason }))),
  getBenefits: () => select<CompanyBenefit>("company_benefits"),
  saveBenefit: (input) => write(["companies", "audit"], async () => one<CompanyBenefit>(await rpc("save_benefit", { p: input }))),
  setStaffBenefit: (riderId, benefitId) => write(["riders", "audit"], async () => one<Rider>(await rpc("set_staff_benefit", { p_rider: riderId, p_benefit: benefitId ?? null }))),
  inviteStaff: (companyId, emails, benefitId) => write(["companies", "audit"], async () => Number(await rpc("invite_staff", { p_company: companyId, p_emails: emails, p_benefit: benefitId ?? null }))),
  getInvites: async () => (await select<CompanyInvite>("company_invites")).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  revokeInvite: (inviteId) => write(["companies", "audit"], async () => void (await rpc("revoke_invite", { p_invite: inviteId }))),
  acceptInvite: (inviteId) => write(["companies", "riders", "routes"], async () => one<Rider>(await rpc("accept_invite", { p_invite: inviteId }))),
  declineInvite: (inviteId) => write(["companies"], async () => void (await rpc("decline_invite", { p_invite: inviteId }))),
  leaveCompany: () => write(["companies", "riders", "routes"], async () => one<Rider>(await rpc("leave_company", {}))),
  getSeatsLeft: async (routeId, at) => Number(await rpc("seats_left", { p_route: routeId, p_at: at })),
  // ── Step 20: compliance ──
  getComplianceItems: async () => (await select<ComplianceRow>("compliance_items")).map(toComplianceItem).sort((a, b) => a.sort - b.sort),
  updateComplianceItem: (id, input) =>
    write(["compliance", "audit"], async () => toComplianceItem(camel<ComplianceRow>(await rpc<Row>("update_compliance_item", { p_id: id, p_status: input.status, p_asked_on: input.askedOn || null, p_reference: input.reference ?? null, p_note: input.note ?? null })))),
  async uploadComplianceLetter(id, file) {
    if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new Error("Upload a PDF or a photo (JPG, PNG or WebP)")
    if (file.size > 5 * 1024 * 1024) throw new Error("The file is over 5 MB")
    // Private bucket; only platform admins can read or add letters.
    const extension = file.type === "application/pdf" ? "pdf" : file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg"
    const path = `${id}/${Date.now()}.${extension}`
    const { error } = await db().storage.from("compliance").upload(path, file, { contentType: file.type, upsert: false })
    fail(error)
    return write(["compliance", "audit"], async () => toComplianceItem(camel<ComplianceRow>(await rpc<Row>("set_compliance_letter", { p_id: id, p_path: path, p_name: file.name }))))
  },
  async getComplianceLetterUrl(id) {
    const item = (await select<ComplianceRow>("compliance_items", { id }))[0]
    if (!item?.letterPath) return undefined
    const { data, error } = await db().storage.from("compliance").createSignedUrl(item.letterPath, 60)
    fail(error)
    return data?.signedUrl
  },
  getFeatureSwitchRows: async () => (await select<FeatureSwitch & { changedAt: string }>("feature_switches")).map(({ feature, itemId, enabled, changedAt }) => ({ feature, itemId, enabled, changedAt })),
  getFeatureSwitches: async () => ({ ...ALL_FEATURES_OFF, ...((await rpc<Partial<FeatureSwitches> | null>("feature_switches")) ?? {}) }),
  setFeatureSwitch: (feature, on) => write(["compliance", "audit"], async () => camelAll<FeatureSwitch>(await rpc<Row[]>("set_feature_switch", { p_feature: feature, p_on: on }))),
  setFirmVat: (firmId, registered) => write(["firms", "audit"], async () => one<Firm>(await rpc("set_firm_vat", { p_firm: firmId, p_registered: registered }))),
}

import type { SignInEvent } from "./data/types"
import { buildDocuments } from "./fleet"
import type { Car, Driver, Firm } from "./types"

// Local data only: sign-in accounts kept in this browser, so email and password sign-in works with no server.
// With Supabase, Supabase Auth keeps the accounts and passwords instead.

/** The one password of every test account (and of Lionel's own account), on local data and in a local Supabase only. */
export const LOCAL_TEST_PASSWORD = "flyt-dev-only"
export const testEmail = (id: string) => `${id}@flyt.test`

export interface LocalAccount {
  email: string
  salt: string
  hash: string
  createdAt: string
  /** True once the person proved the email with a code. Only a proven email links a staff invite or a firm-made driver. */
  proven: boolean
  riderId?: string
  driverId?: string
}

/** A 6-digit code "sent" by email. Local data sends nothing: the code is shown in the sign-in message instead. */
export interface LocalCode { email: string; code: string; at: string; used?: boolean }

/** Step 11: failed tries per login (phone or email). 5 in 15 minutes lock it for 15 minutes. */
export interface SignInLock { failures: number; firstAt: string; lockedUntil?: string }

export interface SignInData {
  signInLocks?: Record<string, SignInLock>
  accounts?: LocalAccount[]
  codes?: LocalCode[]
  signInHistory?: SignInEvent[]
}

/** Not real security (everything is in this browser anyway), just never the password itself. */
export function hashPassword(password: string, salt: string) {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (const char of `${salt}:${password}`) {
    const code = char.charCodeAt(0)
    h1 = Math.imul(h1 ^ code, 16777619)
    h2 = Math.imul(h2 ^ code, 2246822507)
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0")
}

export function newAccount(email: string, password: string, at: string, extra: Partial<LocalAccount> = {}): LocalAccount {
  const address = email.trim().toLowerCase()
  const salt = Math.random().toString(36).slice(2, 10)
  return { email: address, salt, hash: hashPassword(password, salt), createdAt: at, proven: false, ...extra }
}

export const passwordMatches = (account: LocalAccount, password: string) => account.hash === hashPassword(password, account.salt)

/** Flyt Ltd's own firm record, for sole drivers. Pending until Flyt Ltd has its RURA licence (Supabase adds it by migration). */
export const flytLtdFirm = (licenceExpiry: string): Firm => ({
  id: "flyt-ltd",
  name: "Flyt Ltd",
  type: "flyt_direct",
  ruraLicenceNo: "FLYT-LTD-PENDING",
  licenceExpiry,
  tin: "000000000",
  momoMerchantCode: "not set",
  airtelMerchantCode: "not set",
  feePercent: 12,
  status: "pending_licence",
})

interface Seedable extends SignInData {
  firms: Firm[]
  riders: { id: string; email?: string }[]
  drivers: Driver[]
  cars: Car[]
  admins: { id: string; email?: string }[]
}

/**
 * Step 3b start data: Flyt Ltd's firm record, one sole driver with their own car (pending, behind the
 * privateOwnerCars flag), an email on every customer and driver, and an account for every test person.
 * Safe to run again: it only adds what is missing, so local data saved before Step 3b is upgraded in place.
 */
export function addSignInData<T extends Seedable>(db: T, today: string, at: string): T {
  if (!db.firms.some((firm) => firm.id === "flyt-ltd")) db.firms.push(flytLtdFirm("2099-12-31"))
  const inYear = (months: number) => new Date(Date.parse(`${today}T12:00:00Z`) + months * 30 * 86_400_000).toISOString().slice(0, 10)
  if (!db.cars.some((car) => car.id === "car-13")) {
    db.cars.push({
      id: "car-13", firmId: "flyt-ltd", plate: "RAF 512 N", make: "Toyota", model: "Vitz", colour: "Silver", year: 2019, seats: 4, power: "fuel", availability: "available", zone: "gisozi",
      documents: buildDocuments("car-13", "car", { registration: inYear(24), inspection: inYear(12), insurance: inYear(12) }),
    })
  }
  if (!db.drivers.some((driver) => driver.id === "driver-13")) {
    db.drivers.push({
      id: "driver-13", firmId: "flyt-ltd", name: "Innocent Habineza", phone: "+250788330122", email: testEmail("driver-13"), rating: 5, status: "offline", approval: "pending", zone: "gisozi", carId: "car-13",
      // Every document on file except the car owner's written permission.
      documents: [...buildDocuments("driver-13", "driver", { driving_licence: inYear(36), national_id: today, criminal_record: inYear(12), professional_certificate: inYear(24) }), { id: "driver-13-owner_permission", type: "owner_permission", review: "missing" }],
    })
  }
  for (const rider of db.riders) if (!rider.email && /^rider-\d+$/.test(rider.id)) rider.email = testEmail(rider.id)
  for (const driver of db.drivers) if (!driver.email && /^driver-\d+$/.test(driver.id)) driver.email = testEmail(driver.id)
  db.accounts ??= []
  db.codes ??= []
  db.signInHistory ??= []
  const has = (email: string) => db.accounts!.some((account) => account.email === email)
  const seeded = (email: string, extra: Partial<LocalAccount>) => {
    if (has(email)) return
    // A fixed salt per test account, so the seed is the same every time.
    db.accounts!.push({ email, salt: email, hash: hashPassword(LOCAL_TEST_PASSWORD, email), createdAt: at, proven: true, ...extra })
  }
  for (const rider of db.riders) if (rider.email?.endsWith("@flyt.test")) seeded(rider.email, { riderId: rider.id })
  for (const driver of db.drivers) if (driver.email?.endsWith("@flyt.test")) seeded(driver.email, { driverId: driver.id })
  for (const admin of db.admins) if (admin.email?.endsWith("@flyt.test")) seeded(admin.email.toLowerCase(), {})
  // Step 12: Lionel's own staff account too, locally only, so his password works after a reset and in any browser.
  const owner = db.admins.find((admin) => admin.id === "admin-owner")
  if (owner?.email) seeded(owner.email.toLowerCase(), {})
  return db
}

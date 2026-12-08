import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { readFileSync } from "node:fs"
import { __resetMockStore, loginKey, mockSource as api } from "@/lib/data/mock"
import { LOCAL_TEST_PASSWORD } from "@/lib/local-accounts"
import { buildTestData } from "./fixtures/test-data"
import { __useDeviceId } from "@/lib/device-id"
import { featureFlags } from "@/lib/config"
import { formatPhone, isEmailLogin, normalizePhone } from "@/lib/format"

// Step 11: sign in with a phone number or an email, for every account kind, on local data.
// The same rules run in Postgres (supabase/tests/phone_sign_in_test.sql) and against a real local Supabase (tests/db/sign-in.test.ts).
beforeEach(() => __resetMockStore(buildTestData(new Date())))
afterEach(() => {
  vi.useRealTimers()
  __useDeviceId()
})

const WRONG = "Wrong phone number, email or password"
const codeFrom = (note?: string) => note?.match(/\d{6}/)?.[0] ?? ""
/** Seeded accounts: kind, sign-in, email, phone, and the row the sign-in returns. */
const kinds = [
  { kind: "customer", email: "rider-1@flyt.test", phone: "+250788410301", id: "rider-1" },
  { kind: "driver", email: "driver-1@flyt.test", phone: "+250788330110", id: "driver-1" },
  { kind: "platform admin", email: "admin-1@flyt.test", phone: "+250788200001", id: "admin-1" },
  { kind: "firm admin", email: "admin-2@flyt.test", phone: "+250788200002", id: "admin-2" },
  { kind: "company admin", email: "admin-4@flyt.test", phone: "+250788600101", id: "admin-4" },
] as const
async function signIn(kind: (typeof kinds)[number]["kind"], login: string, password: string): Promise<string[]> {
  if (kind === "customer") return [(await api.signInCustomer(login, password)).id]
  if (kind === "driver") return [(await api.signInDriverByEmail(login, password)).id]
  const roles = await api.signInStaff(login, password)
  return [...roles.ops, ...roles.company].map((admin) => admin.id)
}
const portalOf = (kind: string) => (kind === "customer" ? "customer" : kind === "driver" ? "driver" : "staff") as "customer" | "driver" | "staff"
/** The three ways people write a Rwandan mobile number. */
const forms = (phone: string) => [`0${phone.slice(4, 7)} ${phone.slice(7, 10)} ${phone.slice(10)}`, phone.slice(4), formatPhone(phone)]

describe("phone numbers", () => {
  test("0788 123 456, 788123456 and +250 788 123 456 all become +250788123456", () => {
    for (const input of ["0788 123 456", "788123456", "+250 788 123 456", "250788123456", "+250-788-123-456"]) expect(normalizePhone(input)).toBe("+250788123456")
    for (const prefix of ["72", "73", "78", "79"]) expect(normalizePhone(`0${prefix}1234567`)).toBe(`+250${prefix}1234567`)
    for (const bad of ["0788 123 45", "0688123456", "+254 712 345 678", "hello", ""]) expect(normalizePhone(bad)).toBeUndefined()
    expect(formatPhone("+250788123456")).toBe("+250 788 123 456")
    expect(isEmailLogin("a@b.rw")).toBe(true)
    expect(isEmailLogin("0788123456")).toBe(false)
    expect(loginKey(" Rider-1@Flyt.test ")).toBe("rider-1@flyt.test")
    expect(loginKey("0788 410 301")).toBe("+250788410301")
  })
  test("start data keeps every phone as +2507XXXXXXXX, not verified", async () => {
    const rows = [...(await api.getRiders()), ...(await api.getDrivers()), ...(await api.getAdmins())]
    for (const row of rows) {
      if (row.phone) expect(row.phone).toMatch(/^\+2507[2389]\d{7}$/)
      expect(row.phoneVerified ?? false).toBe(false)
    }
  })
  test("flags: phone verification and the old phone-code sign-in are off", () => {
    expect(featureFlags.phoneVerification).toBe(false)
    expect(featureFlags.phoneSignIn).toBe(false)
  })
  test("no sign-in or phone text on screen mentions SMS or texts while phone verification is off", () => {
    for (const file of ["lib/i18n/en-auth.ts", "lib/i18n/en-phone.ts"]) {
      const text = readFileSync(file, "utf8").split("\n").filter((line) => line.trim().startsWith('"')).join("\n")
      expect(text).not.toMatch(/\bSMS\b|text message/i)
    }
    const auth = readFileSync("lib/i18n/en-auth.ts", "utf8")
    expect(auth).toContain('"auth.login": "Phone number or email"')
    expect(auth).toContain("We sent a code to your email")
  })
})

describe.each(kinds)("$kind", ({ kind, email, phone, id }) => {
  test("signs in with the phone number in every common form, and with the email", async () => {
    for (const login of [...forms(phone), email, email.toUpperCase()]) expect(await signIn(kind, login, LOCAL_TEST_PASSWORD)).toContain(id)
  })
  test("the same error for an unknown phone, an unknown email and a wrong password", async () => {
    for (const [login, password] of [["0788 000 001", LOCAL_TEST_PASSWORD], ["nobody@flyt.test", LOCAL_TEST_PASSWORD], [phone, "wrong password"], [email, "wrong password"]])
      await expect(signIn(kind, login, password)).rejects.toThrow(WRONG)
  })
  test("5 wrong tries, then a 15-minute wait (logged in the sign-in history)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-12-08T10:00:00Z"))
    for (let i = 0; i < 5; i++) await expect(signIn(kind, forms(phone)[i % 3], "wrong password")).rejects.toThrow(WRONG)
    // Locked: even the right password waits. Email sign-in is its own login key.
    await expect(signIn(kind, phone, LOCAL_TEST_PASSWORD)).rejects.toThrow("Too many tries. Wait 15 minutes")
    expect(await signIn(kind, email, LOCAL_TEST_PASSWORD)).toContain(id)
    const history = (await api.getSignInHistory()).filter((row) => row.email === phone)
    expect(history.filter((row) => row.event === "failed_sign_in")).toHaveLength(5)
    expect(history.filter((row) => row.event === "sign_in_locked")).toHaveLength(1)
    expect(history.every((row) => row.portal === portalOf(kind))).toBe(true)
    vi.setSystemTime(new Date("2026-12-08T10:14:00Z"))
    await expect(signIn(kind, phone, LOCAL_TEST_PASSWORD)).rejects.toThrow("Wait 1 minutes")
    vi.setSystemTime(new Date("2026-12-08T10:15:01Z"))
    expect(await signIn(kind, phone, LOCAL_TEST_PASSWORD)).toContain(id)
  })
  test("Step 18: wrong passwords lock that device only; the person still signs in on their own device", async () => {
    __useDeviceId("someone-elses-laptop")
    for (let i = 0; i < 5; i++) await expect(signIn(kind, phone, "wrong password")).rejects.toThrow(WRONG)
    await expect(signIn(kind, phone, LOCAL_TEST_PASSWORD)).rejects.toThrow("Too many tries")
    __useDeviceId("their-own-phone")
    expect(await signIn(kind, phone, LOCAL_TEST_PASSWORD)).toContain(id)
    // Still logged: 5 failures and 1 lock, under the phone typed.
    const history = (await api.getSignInHistory()).filter((row) => row.email === phone)
    expect(history.filter((row) => row.event === "failed_sign_in")).toHaveLength(5)
    expect(history.filter((row) => row.event === "sign_in_locked")).toHaveLength(1)
  })
  test("Step 18: changing device ids doesn't give endless tries: after 20, new devices wait; a known device never does", async () => {
    __useDeviceId("their-own-phone")
    expect(await signIn(kind, email, LOCAL_TEST_PASSWORD)).toContain(id)
    for (let device = 1; device <= 4; device++) {
      __useDeviceId(`guessing-device-${device}`)
      for (let i = 0; i < 5; i++) await expect(signIn(kind, email, "wrong password")).rejects.toThrow(WRONG)
    }
    __useDeviceId("guessing-device-5")
    await expect(signIn(kind, email, LOCAL_TEST_PASSWORD)).rejects.toThrow("Too many tries. Wait 15 minutes")
    __useDeviceId("their-own-phone")
    expect(await signIn(kind, email, LOCAL_TEST_PASSWORD)).toContain(id)
  }, 30_000)
  test("an unknown phone number is locked the same way (nothing tells whether it exists)", async () => {
    for (let i = 0; i < 5; i++) await expect(signIn(kind, "0788 000 009", "x")).rejects.toThrow(WRONG)
    await expect(signIn(kind, "0788 000 009", "x")).rejects.toThrow("Too many tries")
  })
  test("“First time or forgot password?” with the phone number: the code goes to the account's email", async () => {
    const sent = await api.requestPasswordCode(forms(phone)[0], portalOf(kind))
    expect(sent.note).toMatch(/\d{6}/)
    await expect(api.setPasswordWithCode({ login: phone, code: "000000", password: "brand new pass", portal: portalOf(kind) })).rejects.toThrow("wrong or has expired")
    await api.setPasswordWithCode({ login: forms(phone)[1], code: codeFrom(sent.note), password: "brand new pass", portal: portalOf(kind) })
    await expect(signIn(kind, email, LOCAL_TEST_PASSWORD)).rejects.toThrow(WRONG)
    expect(await signIn(kind, phone, "brand new pass")).toContain(id)
    expect(await signIn(kind, email, "brand new pass")).toContain(id)
  })
})

describe("forgot password", () => {
  test("an unknown phone or email gets the same answer and no code", async () => {
    for (const login of ["0788 000 001", "nobody@example.com"]) expect(await api.requestPasswordCode(login, "customer")).toEqual({ sent: true })
    await expect(api.requestPasswordCode("12345", "customer")).rejects.toThrow("valid Rwandan mobile number")
  })
  test("5 wrong codes lock the phone number for 15 minutes", async () => {
    await api.requestPasswordCode("0788 410 302", "customer")
    for (let i = 0; i < 5; i++) await expect(api.setPasswordWithCode({ login: "0788 410 302", code: "000000", password: "brand new pass", portal: "customer" })).rejects.toThrow("wrong or has expired")
    await expect(api.requestPasswordCode("0788 410 302", "customer")).rejects.toThrow("Too many tries")
    // Step 18: another device can still ask for a code.
    __useDeviceId("their-own-phone")
    expect((await api.requestPasswordCode("0788 410 302", "customer")).sent).toBe(true)
  })
  test("invited staff with a phone set their password with a code to the invite email, then the phone works", async () => {
    await api.inviteAdmin({ name: "Grace", email: "grace@example.com", phone: "0788 555 901", role: "firm_admin", firmId: "firm-2" }, "admin-1")
    // Not signed in yet: the phone doesn't work until the password is set.
    await expect(api.signInStaff("0788 555 901", "anything long")).rejects.toThrow(WRONG)
    const sent = await api.requestPasswordCode("0788 555 901", "staff")
    await api.setPasswordWithCode({ login: "0788 555 901", code: codeFrom(sent.note), password: "grace password", portal: "staff" })
    expect((await api.signInStaff("+250 788 555 901", "grace password")).ops.map((admin) => admin.name)).toEqual(["Grace"])
  })
})

describe("sign-up", () => {
  test("customer and driver: phone and email both required, phone a valid Rwandan mobile number", async () => {
    await expect(api.signUpCustomer({ name: "Ama", email: "ama@example.com", phone: "", password: "long enough", consent: true })).rejects.toThrow("valid Rwandan mobile number")
    await expect(api.signUpCustomer({ name: "Ama", email: "", phone: "0788 555 111", password: "long enough", consent: true })).rejects.toThrow("valid email")
    await expect(api.signUpDriver({ firmId: "firm-1", name: "Dan", email: "dan@example.com", phone: "0688 555 111", password: "long enough", consent: true })).rejects.toThrow("valid Rwandan mobile number")
    await expect(api.signUpDriver({ firmId: "firm-1", name: "Dan", email: "", phone: "0788 555 112", password: "long enough", consent: true })).rejects.toThrow("valid email")
  })
  test("a phone number is unique across all accounts: customers, drivers and staff", async () => {
    const taken = ["0788 330 110", "0788 200 001", "0788 600 101"] // a driver, a platform admin, a company admin
    for (const phone of taken) await expect(api.signUpCustomer({ name: "X", email: `x${phone.slice(-3)}@example.com`, phone, password: "long enough", consent: true })).rejects.toThrow("already on another account")
    for (const phone of ["0788 410 301", "0788 200 002"]) await expect(api.signUpDriver({ firmId: "firm-1", name: "X", email: `d${phone.slice(-3)}@example.com`, phone, password: "long enough", consent: true })).rejects.toThrow("already on another account")
    await expect(api.inviteAdmin({ name: "Y", email: "y@example.com", phone: "0788 410 301", role: "firm_admin", firmId: "firm-1" }, "admin-1")).rejects.toThrow("already on another account")
  })
  test("the same person may use their number on their own other account (same login)", async () => {
    // rider-1 becomes a firm admin with the same email: the same phone is fine.
    await expect(api.inviteAdmin({ name: "Aline", email: "rider-1@flyt.test", phone: "0788 410 301", role: "firm_admin", firmId: "firm-1" }, "admin-1")).resolves.toMatchObject({ phone: "+250788410301" })
  })
  test("new accounts start with the phone not verified", async () => {
    const made = await api.signUpCustomer({ name: "Ama", email: "ama@example.com", phone: "0788 555 111", password: "long enough", consent: true })
    if (made.status !== "signed_in") throw new Error("expected a session")
    expect(made.account.phone).toBe("+250788555111")
    expect(made.account.phoneVerified ?? false).toBe(false)
    expect((await api.signInCustomer("0788 555 111", "long enough")).id).toBe(made.account.id)
  })
})

describe("phone changes", () => {
  const audit = async (entity: string, id: string) => (await api.getAuditLog()).filter((row) => row.entity === entity && row.entityId === id && "phone" in row.changes)
  test("customer Account: unique, back to not verified, in the audit log; the new number signs in", async () => {
    const rider = (await api.getRiders()).find((row) => row.id === "rider-1")!
    Object.assign(rider, { phoneVerified: true, phoneVerifiedAt: "2026-12-01T10:00:00Z" })
    await expect(api.changeMyPhone("customer", "rider-1", "0788 330 110")).rejects.toThrow("already on another account")
    await expect(api.changeMyPhone("customer", "rider-1", "0788 12")).rejects.toThrow("valid Rwandan mobile number")
    expect(await api.changeMyPhone("customer", "rider-1", "0788 555 777")).toBe("+250788555777")
    const after = (await api.getRiders()).find((row) => row.id === "rider-1")!
    expect(after).toMatchObject({ phone: "+250788555777", phoneVerified: false, phoneVerifiedAt: undefined })
    expect(await audit("riders", "rider-1")).toHaveLength(1)
    expect((await api.signInCustomer("0788 555 777", LOCAL_TEST_PASSWORD)).id).toBe("rider-1")
    await expect(api.signInCustomer("0788 410 301", LOCAL_TEST_PASSWORD)).rejects.toThrow(WRONG)
  })
  test("driver Profile: the same rules", async () => {
    await expect(api.changeMyPhone("driver", "driver-1", "0788 410 301")).rejects.toThrow("already on another account")
    await api.changeMyPhone("driver", "driver-1", "0788 555 778")
    expect((await api.getDrivers()).find((row) => row.id === "driver-1")).toMatchObject({ phone: "+250788555778", phoneVerified: false })
    expect(await audit("drivers", "driver-1")).toHaveLength(1)
  })
  test("Ops: customer, driver and team member phone edits are checked, reset to not verified and audited", async () => {
    await expect(api.opsUpdateCustomer("rider-2", { name: "Eric", phone: "0788 200 001", language: "en" }, "Customer asked")).rejects.toThrow("already on another account")
    await api.opsUpdateCustomer("rider-2", { name: "Eric", phone: "0788 555 779", language: "en" }, "Customer asked")
    expect((await api.getRiders()).find((row) => row.id === "rider-2")).toMatchObject({ phone: "+250788555779", phoneVerified: false })
    await expect(api.updateDriver("driver-2", { phone: "0788 555 779" })).rejects.toThrow("already on another account")
    await api.updateDriver("driver-2", { phone: "0788 555 780" })
    await expect(api.updateAdmin("admin-2", { name: "Jean Paul Mugenzi", phone: "0788 555 780", role: "firm_admin", firmId: "firm-1" }, "admin-1")).rejects.toThrow("already on another account")
    await api.updateAdmin("admin-2", { name: "Jean Paul Mugenzi", phone: "0788 555 781", role: "firm_admin", firmId: "firm-1" }, "admin-1")
    expect((await api.getAdmins()).find((row) => row.id === "admin-2")).toMatchObject({ phone: "+250788555781", phoneVerified: false })
    expect(await audit("riders", "rider-2")).toHaveLength(1)
    expect(await audit("drivers", "driver-2")).toHaveLength(1)
    expect(await audit("admins", "admin-2")).toHaveLength(1)
    expect((await api.signInStaff("0788 555 781", LOCAL_TEST_PASSWORD)).ops.map((admin) => admin.id)).toEqual(["admin-2"])
  })
})

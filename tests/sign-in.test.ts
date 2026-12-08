import { beforeEach, describe, expect, test } from "vitest"
import { readFileSync } from "node:fs"
import { __reloadMockStore, __resetMockStore, mockSource as api } from "@/lib/data/mock"
import { LOCAL_TEST_PASSWORD, addSignInData, hashPassword } from "@/lib/local-accounts"
import { buildTestData } from "./fixtures/test-data"
import { SEED_VERSION } from "@/lib/mock-data"

// Step 3b: email and password sign-in on local data. Same rules as Postgres (supabase/tests/sign_in_test.sql).
beforeEach(() => __resetMockStore(buildTestData(new Date())))

const codeFrom = (note?: string) => note?.match(/\d{6}/)?.[0] ?? ""

describe("customers", () => {
  test("every test customer signs in with <id>@flyt.test and the test password", async () => {
    expect((await api.signInCustomer("Rider-1@flyt.test", LOCAL_TEST_PASSWORD)).id).toBe("rider-1")
    await expect(api.signInCustomer("rider-1@flyt.test", "wrong-password")).rejects.toThrow("Wrong phone number, email or password")
  })
  test("sign up: name, email, phone, password, consent; never put in a company", async () => {
    await expect(api.signUpCustomer({ name: "Ama", email: "ama@example.com", phone: "0788 555 111", password: "short", consent: true })).rejects.toThrow("at least 8")
    await expect(api.signUpCustomer({ name: "Ama", email: "ama@example.com", phone: "0788 555 111", password: "long enough", consent: false })).rejects.toThrow("Accept the Terms")
    await expect(api.signUpCustomer({ name: "Ama", email: "ama@example.com", phone: "12345", password: "long enough", consent: true })).rejects.toThrow("Rwandan mobile")
    const made = await api.signUpCustomer({ name: "Ama", email: "Ama@Example.com", phone: "0788 555 111", password: "long enough", consent: true })
    expect(made.status).toBe("signed_in")
    if (made.status !== "signed_in") return
    expect(made.account).toMatchObject({ name: "Ama", email: "ama@example.com", phone: "+250788555111" })
    expect(made.account.companyId).toBeUndefined()
    expect((await api.signInCustomer("ama@example.com", "long enough")).id).toBe(made.account.id)
  })
  test("one phone per account, one account per email", async () => {
    await expect(api.signUpCustomer({ name: "X", email: "x@example.com", phone: "+250 788 410 301", password: "long enough", consent: true })).rejects.toThrow("already on another account")
    await api.signUpCustomer({ name: "Y", email: "y@example.com", phone: "0788 555 222", password: "long enough", consent: true })
    await expect(api.signUpCustomer({ name: "Y2", email: "y@example.com", phone: "0788 555 333", password: "other password", consent: true })).rejects.toThrow("already exists")
  })
  test("forgot password: a code, then a new password", async () => {
    // Step 11: the same answer whether or not there is an account (no code, nothing about the account).
    expect(await api.requestPasswordCode("nobody@example.com", "customer")).toEqual({ sent: true })
    const sent = await api.requestPasswordCode("rider-2@flyt.test", "customer")
    await expect(api.setPasswordWithCode({ login: "rider-2@flyt.test", code: "000000", password: "brand new pass", portal: "customer" })).rejects.toThrow("wrong or has expired")
    await api.setPasswordWithCode({ login: "rider-2@flyt.test", code: codeFrom(sent.note), password: "brand new pass", portal: "customer" })
    await expect(api.signInCustomer("rider-2@flyt.test", LOCAL_TEST_PASSWORD)).rejects.toThrow()
    expect((await api.signInCustomer("rider-2@flyt.test", "brand new pass")).id).toBe("rider-2")
  })
})

describe("drivers", () => {
  test("sign up under an active firm: pending, offline, every document missing", async () => {
    const firms = await api.getSignupFirms()
    expect(firms.map((firm) => firm.id).sort()).toEqual(["firm-1", "firm-2"]) // firm-3 and Flyt Ltd are not active
    await expect(api.signUpDriver({ firmId: "firm-3", name: "Dan", email: "dan@example.com", phone: "0788 777 001", password: "long enough", consent: true })).rejects.toThrow("Pick a firm")
    await expect(api.signUpDriver({ firmId: "flyt-ltd", name: "Dan", email: "dan@example.com", phone: "0788 777 001", password: "long enough", consent: true })).rejects.toThrow("Pick a firm")
    await expect(api.signUpDriver({ firmId: "firm-1", name: "Dan", email: "dan@example.com", phone: "+250 788 330 110", password: "long enough", consent: true })).rejects.toThrow("already on another driver account")
    const made = await api.signUpDriver({ firmId: "firm-1", name: "Dan", email: "dan@example.com", phone: "0788 777 001", password: "long enough", consent: true })
    if (made.status !== "signed_in") throw new Error("expected a session")
    expect(made.account).toMatchObject({ firmId: "firm-1", approval: "pending", status: "offline", email: "dan@example.com" })
    expect(made.account.documents.every((doc) => doc.review === "missing")).toBe(true)
    expect((await api.signInDriverByEmail("dan@example.com", "long enough")).id).toBe(made.account.id)
  })
  test("a driver a firm added signs in after proving the email with a code", async () => {
    const added = await api.addDriver({ firmId: "firm-1", name: "Eve", phone: "0788 777 003", email: "Eve@Example.com", zone: "remera", documents: {} })
    await expect(api.signUpDriver({ firmId: "firm-1", name: "Eve", email: "eve@example.com", phone: "0788 777 004", password: "long enough", consent: true })).rejects.toThrow("Your firm already added you")
    const sent = await api.requestPasswordCode("eve@example.com", "driver")
    await api.setPasswordWithCode({ login: "eve@example.com", code: codeFrom(sent.note), password: "eve password", portal: "driver" })
    expect((await api.signInDriverByEmail("eve@example.com", "eve password")).id).toBe(added.id)
    // Once linked, only the driver changes their sign-in email.
    await expect(api.updateDriver(added.id, { email: "other@example.com" })).rejects.toThrow("changes their own sign-in email")
  })
  test("the sole driver is in the start data, pending, waiting for the owner's permission", async () => {
    const driver = (await api.getDrivers()).find((item) => item.id === "driver-13")!
    expect(driver).toMatchObject({ firmId: "flyt-ltd", approval: "pending", status: "offline", carId: "car-13" })
    expect(driver.documents.find((doc) => doc.type === "owner_permission")?.review).toBe("missing")
    await expect(api.setDriverApproval("driver-13", "approved")).rejects.toThrow("must be fixed")
  })
})

describe("staff", () => {
  test("seeded staff sign in with a password and get their roles per portal", async () => {
    const roles = await api.signInStaff("admin-2@flyt.test", LOCAL_TEST_PASSWORD)
    expect(roles.ops.map((admin) => admin.id)).toEqual(["admin-2"])
    expect(roles.company).toEqual([])
    await expect(api.signInStaff("rider-1@flyt.test", LOCAL_TEST_PASSWORD)).rejects.toThrow("no access")
  })
  test("an invite links only after the email is proven with a code", async () => {
    await api.inviteAdmin({ name: "Grace", email: "grace@example.com", role: "firm_admin", firmId: "firm-2" }, "admin-1")
    // Anyone can sign up as a customer with any email (confirmations are off): that never gives staff access.
    await api.signUpCustomer({ name: "Not Grace", email: "grace@example.com", phone: "0788 555 444", password: "attacker pw", consent: true })
    await expect(api.signInStaff("grace@example.com", "attacker pw")).rejects.toThrow("First time here")
    const sent = await api.requestPasswordCode("grace@example.com", "staff")
    await api.setPasswordWithCode({ login: "grace@example.com", code: codeFrom(sent.note), password: "grace password", portal: "staff" })
    await expect(api.signInStaff("grace@example.com", "attacker pw")).rejects.toThrow("Wrong phone number, email or password")
    expect((await api.signInStaff("grace@example.com", "grace password")).ops.map((admin) => admin.role)).toEqual(["firm_admin"])
  })
})

describe("sign-in history", () => {
  test("sign-ins, failed sign-ins and resets are recorded", async () => {
    await api.signInCustomer("rider-1@flyt.test", LOCAL_TEST_PASSWORD)
    await api.signInCustomer("rider-1@flyt.test", "wrong").catch(() => undefined)
    await api.requestPasswordCode("rider-1@flyt.test", "customer")
    expect((await api.getSignInHistory()).map((row) => `${row.event}:${row.email}:${row.portal}`)).toEqual([
      "reset_requested:rider-1@flyt.test:customer",
      "failed_sign_in:rider-1@flyt.test:customer",
      "sign_in:rider-1@flyt.test:customer",
    ])
  })
})

describe("local data saved by an older version", () => {
  test("Step 12: is replaced by the start data on the next load, never upgraded", () => {
    const source = readFileSync("lib/data/mock.ts", "utf8")
    const read = source.slice(source.indexOf("function readStorage"), source.indexOf("function writeStorage"))
    expect(read).toContain("parsed.version === SEED_VERSION ? parsed : undefined")
    expect(read).not.toContain("addSignInData")
    expect(SEED_VERSION).toBe(10)
  })
  test("addSignInData fills in what is missing and keeps what is there", () => {
    const old = buildTestData(new Date())
    old.firms = old.firms.filter((firm) => firm.id !== "flyt-ltd")
    old.drivers = old.drivers.filter((driver) => driver.id !== "driver-13")
    old.cars = old.cars.filter((car) => car.id !== "car-13")
    old.accounts = undefined
    old.riders[0].name = "Changed by someone"
    addSignInData(old, "2026-12-07", "2026-12-07T10:00:00Z")
    expect(old.riders[0].name).toBe("Changed by someone")
    expect(old.firms.some((firm) => firm.id === "flyt-ltd")).toBe(true)
    const account = old.accounts!.find((item) => item.email === "rider-1@flyt.test")!
    expect(account.hash).toBe(hashPassword(LOCAL_TEST_PASSWORD, account.salt))
    __resetMockStore(old)
    __reloadMockStore()
  })
})

describe("no SMS on screen", () => {
  test("sign-in pages and their strings never mention SMS or a 6-digit code hint", () => {
    const files = ["components/auth/auth-parts.tsx", "components/auth/customer-auth.tsx", "components/auth/driver-auth.tsx", "components/auth/staff-auth.tsx", "lib/i18n/en-auth.ts"]
    for (const file of files) expect(readFileSync(file, "utf8")).not.toMatch(/\bSMS\b|any 6 digits/i)
  })
})

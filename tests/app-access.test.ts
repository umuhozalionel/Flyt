import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { appAccess, appOfPath, appsOf, CUSTOMER_KEY, DRIVER_KEY, nextAfterSignIn, noAccounts, signInFor, type AppKind } from "@/lib/app-access"
import { __resetMockStore, mockSource as api } from "@/lib/data/mock"
import type { MyAccounts } from "@/lib/data/types"
import { LOCAL_TEST_PASSWORD } from "@/lib/local-accounts"
import { buildTestData } from "./fixtures/test-data"

// Step 6b: sign-in is needed to open any app; wrong kind of account gets "no access" (never a loop); `next` brings
// a person back only into the app they signed in to.

const store = new Map<string, string>()
const localStorageStub = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
}
beforeEach(() => {
  store.clear()
  ;(globalThis as { localStorage?: unknown }).localStorage = localStorageStub
  __resetMockStore(buildTestData(new Date()))
})
afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage
})

const person = (over: Partial<MyAccounts>): MyAccounts => ({ ...noAccounts, signedIn: true, ...over })
const admin = (role: "platform_admin" | "firm_admin" | "company_admin") => ({ id: role, name: role, phone: "", role })

describe("who may open which app", () => {
  test("signed out: every app goes to its own sign-in page", () => {
    for (const app of ["customer", "driver", "ops", "company"] as AppKind[]) expect(appAccess(noAccounts, app)).toBe("sign-in")
    expect(signInFor("customer")).toBe("/rider/sign-in")
    expect(signInFor("driver")).toBe("/driver/sign-in")
    expect(signInFor("ops")).toBe("/staff/sign-in")
    expect(signInFor("company")).toBe("/staff/sign-in")
  })
  test("the right account opens its app", () => {
    expect(appAccess(person({ customerId: "rider-1" }), "customer")).toBe("ok")
    expect(appAccess(person({ driverId: "driver-4" }), "driver")).toBe("ok")
    expect(appAccess(person({ staff: { ops: [admin("firm_admin")], company: [], needsMfa: false } }), "ops")).toBe("ok")
    expect(appAccess(person({ staff: { ops: [], company: [admin("company_admin")], needsMfa: false } }), "company")).toBe("ok")
  })
  test("the wrong kind of account gets 'no access', never sign-in again (no loop)", () => {
    const driver = person({ driverId: "driver-4" })
    expect(appAccess(driver, "customer")).toBe("no-access")
    expect(appAccess(driver, "ops")).toBe("no-access")
    expect(appAccess(driver, "company")).toBe("no-access")
    const customer = person({ customerId: "rider-1" })
    expect(appAccess(customer, "driver")).toBe("no-access")
    expect(appAccess(customer, "ops")).toBe("no-access")
    const companyAdmin = person({ staff: { ops: [], company: [admin("company_admin")], needsMfa: false } })
    expect(appAccess(companyAdmin, "ops")).toBe("no-access")
    expect(appAccess(companyAdmin, "customer")).toBe("no-access")
    expect(appsOf(companyAdmin)).toEqual(["company"])
  })
  test("a platform admin still needs the authenticator step for Ops", () => {
    expect(appAccess(person({ staff: { ops: [admin("platform_admin")], company: [], needsMfa: true } }), "ops")).toBe("sign-in")
  })
  test("the no-access page links to every app the person has", () => {
    const both = person({ customerId: "rider-1", driverId: "driver-4", staff: { ops: [admin("firm_admin")], company: [admin("company_admin")], needsMfa: false } })
    expect(appsOf(both)).toEqual(["customer", "driver", "ops", "company"])
  })
})

describe("coming back after the session ends mid-use", () => {
  test("sign-in keeps `next` to where they were, inside that app only", () => {
    expect(signInFor("ops", "/ops/drivers?q=grace")).toBe("/staff/sign-in?next=%2Fops%2Fdrivers%3Fq%3Dgrace")
    expect(signInFor("customer", "/rider")).toBe("/rider/sign-in")
    expect(signInFor("customer", "/ops")).toBe("/rider/sign-in")
  })
  test("after a customer or driver signs in, `next` is followed only into their own app", () => {
    expect(nextAfterSignIn("customer", "/rider?x=1")).toBe("/rider?x=1")
    expect(nextAfterSignIn("customer", "/ops")).toBe("/rider")
    expect(nextAfterSignIn("customer", "/driver")).toBe("/rider")
    expect(nextAfterSignIn("customer", "//evil.example")).toBe("/rider")
    expect(nextAfterSignIn("customer", "https://evil.example/rider")).toBe("/rider")
    expect(nextAfterSignIn("customer", "/rider/sign-in")).toBe("/rider")
    expect(nextAfterSignIn("driver", "/driver")).toBe("/driver")
    expect(nextAfterSignIn("driver", "/rider")).toBe("/driver")
  })
  test("sign-in and sign-up pages belong to no app, so they are never a `next`", () => {
    expect(appOfPath("/rider/sign-up")).toBeUndefined()
    expect(appOfPath("/driver/sign-in")).toBeUndefined()
    expect(appOfPath("/share")).toBeUndefined()
    expect(appOfPath("/company/apply")).toBeUndefined()
    expect(appOfPath("/")).toBeUndefined()
    expect(appOfPath("/riders")).toBeUndefined()
  })
})

describe("local data: one sign-in per app in this browser", () => {
  test("nothing signed in: every app asks for sign-in", async () => {
    for (const app of ["customer", "driver", "ops", "company"] as AppKind[]) expect(appAccess(await api.getMyAccounts(app), app)).toBe("sign-in")
  })
  test("a customer, a driver and Ops side by side, each with its own sign-in", async () => {
    store.set(CUSTOMER_KEY, (await api.signInCustomer("rider-20@flyt.test", LOCAL_TEST_PASSWORD)).id)
    store.set(DRIVER_KEY, (await api.signInDriverByEmail("driver-4@flyt.test", LOCAL_TEST_PASSWORD)).id)
    await api.signInStaff("admin-1@flyt.test", LOCAL_TEST_PASSWORD)
    for (const app of ["customer", "driver", "ops"] as AppKind[]) expect(appAccess(await api.getMyAccounts(app), app)).toBe("ok")
    expect(appAccess(await api.getMyAccounts("company"), "company")).toBe("no-access")
  })
  test("a stale id (account gone after Reset data) counts as signed out", async () => {
    store.set(CUSTOMER_KEY, "rider-does-not-exist")
    expect(appAccess(await api.getMyAccounts("customer"), "customer")).toBe("sign-in")
  })
  test("signing out of the customer app asks for sign-in again", async () => {
    store.set(CUSTOMER_KEY, "rider-20")
    expect(appAccess(await api.getMyAccounts("customer"), "customer")).toBe("ok")
    store.set(CUSTOMER_KEY, "")
    expect(appAccess(await api.getMyAccounts("customer"), "customer")).toBe("sign-in")
  })
})

describe("every app route is behind the gate; public pages are not", () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : [join(dir, name)]))
  test("customer, driver, Ops and company apps are wrapped in AppGate", () => {
    expect(readFileSync("app/(rider)/rider/page.tsx", "utf8")).toContain('<AppGate app="customer">')
    expect(readFileSync("app/(driver)/driver/page.tsx", "utf8")).toContain('<AppGate app="driver">')
    expect(readFileSync("app/(ops)/ops/layout.tsx", "utf8")).toContain('<AppGate app="ops">')
    expect(readFileSync("app/(company)/company/layout.tsx", "utf8")).toContain('<AppGate app="company">')
  })
  test("every page is either a public page or inside a gated app", () => {
    const pages = files("app").filter((file) => file.endsWith("page.tsx")).map((file) => file.replace(/\\/g, "/"))
    const publicPages = pages.filter((file) => !/app\/\((ops|company)\)\//.test(file) && !/app\/\(rider\)\/rider\/page\.tsx$/.test(file) && !/app\/\(driver\)\/driver\/page\.tsx$/.test(file))
    expect(publicPages.sort()).toEqual(
      ["app/(driver)/driver/sign-in/page.tsx", "app/(driver)/driver/sign-up/page.tsx", "app/(public)/company/apply/page.tsx", "app/(public)/page.tsx", "app/(public)/share/page.tsx", "app/(public)/staff/sign-in/page.tsx", "app/(rider)/rider/sign-in/page.tsx", "app/(rider)/rider/sign-up/page.tsx"].sort(),
    )
  })
  test("the customer app no longer has a signed-out map or 'sign in only when you book'", () => {
    const source = readFileSync("components/rider/rider-app.tsx", "utf8")
    expect(source).not.toContain("openScreens")
    expect(source).not.toContain("toSignIn(")
    expect(source).not.toContain("flyt-booking-draft")
  })
})

import { beforeEach, describe, expect, test, vi } from "vitest"
import { accountReason, accountState, makeTempPassword, MustChangePasswordError, TEMP_PASSWORD_LENGTH } from "@/lib/accounts"
import { __resetMockStore, mockSource as api } from "@/lib/data/mock"
import en from "@/lib/i18n/en"
import { LOCAL_TEST_PASSWORD } from "@/lib/local-accounts"
import { buildTestData } from "./fixtures/test-data"

// Step 17 (2026-12-08): Ops > Accounts on local data. Postgres has the same rules (supabase/tests/accounts_test.sql),
// where it also checks that only platform admins can do any of it and never on their own login.

beforeEach(() => __resetMockStore(buildTestData(new Date())))
const codeFrom = (note?: string) => note?.match(/\d{6}/)?.[0] ?? ""

describe("the list", () => {
  test("every customer, driver and team member, with their login state, never a password", async () => {
    const rows = await api.getAccounts()
    const kinds = new Set(rows.map((row) => row.kind))
    expect([...kinds].sort()).toEqual(["customer", "driver", "staff"])
    const rider = rows.find((row) => row.kind === "customer" && row.id === "rider-1")!
    expect(rider).toMatchObject({ name: expect.any(String), email: "rider-1@flyt.test", hasLogin: true, mustChangePassword: false })
    expect(accountState(rider)).toBe("on")
    expect(JSON.stringify(rows)).not.toMatch(/hash|salt|password"?:\s*"/i)
  })

  test("every action needs a reason", async () => {
    expect(() => accountReason("   ")).toThrow("Give a reason")
    await expect(api.setAccountAccess("customer", "rider-1", false, "")).rejects.toThrow("Give a reason")
    await expect(api.giveTempPassword("customer", "rider-1", " ")).rejects.toThrow("Give a reason")
  })
})

describe("temporary password", () => {
  test("12 characters with no look-alikes; random", () => {
    const one = makeTempPassword()
    expect(one).toHaveLength(TEMP_PASSWORD_LENGTH)
    expect(one).toMatch(/^[A-HJ-NP-Za-km-z2-9]+$/)
    expect(makeTempPassword()).not.toBe(one)
  })

  test("works once given, must be changed at the next sign-in, then the new password works", async () => {
    const temp = await api.giveTempPassword("customer", "rider-1", "Lost phone, called support")
    expect((await api.getAccounts()).find((row) => row.id === "rider-1")).toMatchObject({ mustChangePassword: true })
    // The old password stops working.
    await expect(api.signInCustomer("rider-1@flyt.test", LOCAL_TEST_PASSWORD)).rejects.toThrow("Wrong phone number, email or password")
    await expect(api.signInCustomer("rider-1@flyt.test", temp)).rejects.toBeInstanceOf(MustChangePasswordError)
    await expect(api.changeMyPassword({ login: "rider-1@flyt.test", current: temp, password: temp, portal: "customer" })).rejects.toThrow("different")
    await api.changeMyPassword({ login: "rider-1@flyt.test", current: temp, password: "my own pass 1", portal: "customer" })
    expect((await api.signInCustomer("rider-1@flyt.test", "my own pass 1")).id).toBe("rider-1")
    expect((await api.getAccounts()).find((row) => row.id === "rider-1")).toMatchObject({ mustChangePassword: false })
  })

  test("stops working after 24 hours", async () => {
    const temp = await api.giveTempPassword("driver", "driver-1", "Forgot password at the rank")
    const until = (await api.getAccounts()).find((row) => row.kind === "driver" && row.id === "driver-1")!.tempPasswordUntil!
    expect(Date.parse(until) - Date.now()).toBeGreaterThan(23.9 * 3_600_000)
    expect(Date.parse(until) - Date.now()).toBeLessThanOrEqual(24 * 3_600_000)
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.now() + 25 * 3_600_000)
    try {
      await expect(api.signInDriverByEmail("driver-1@flyt.test", temp)).rejects.toThrow("temporary password has expired")
    } finally {
      vi.useRealTimers()
    }
  })

  test("no login yet: a reset code instead", async () => {
    const rows = await api.getAccounts()
    const noLogin = rows.find((row) => !row.hasLogin && row.email)
    if (!noLogin) return
    await expect(api.giveTempPassword(noLogin.kind, noLogin.id, "First time")).rejects.toThrow("no login yet")
  })
})

describe("access, sign out and reset code", () => {
  test("access off: no sign-in with the right password; back on: signs in again", async () => {
    await api.setAccountAccess("customer", "rider-1", false, "Fraud report under review")
    const row = (await api.getAccounts()).find((item) => item.id === "rider-1")!
    expect(row).toMatchObject({ accessOffReason: "Fraud report under review" })
    expect(accountState(row)).toBe("off")
    await expect(api.signInCustomer("rider-1@flyt.test", LOCAL_TEST_PASSWORD)).rejects.toThrow("switched off")
    await expect(api.changeMyPassword({ login: "rider-1@flyt.test", current: LOCAL_TEST_PASSWORD, password: "another one", portal: "customer" })).rejects.toThrow("switched off")
    await api.setAccountAccess("customer", "rider-1", true, "Review done")
    expect((await api.signInCustomer("rider-1@flyt.test", LOCAL_TEST_PASSWORD)).id).toBe("rider-1")
  })

  test("reset code goes to the login's email and works with First time or forgot password", async () => {
    const sent = await api.sendResetCode("customer", "rider-1", "Asked by phone")
    await api.setPasswordWithCode({ login: "rider-1@flyt.test", code: codeFrom(sent.note), password: "brand new pw", portal: "customer" })
    expect((await api.signInCustomer("rider-1@flyt.test", "brand new pw")).id).toBe("rider-1")
  })

  test("every action is in the audit log with its reason", async () => {
    await api.setAccountAccess("driver", "driver-1", false, "Documents expired")
    await api.signOutEverywhere("customer", "rider-1", "Phone stolen")
    await api.giveTempPassword("staff", "admin-2", "New phone")
    const audit = await api.getAuditLog()
    expect(audit.find((row) => row.entity === "drivers" && row.entityId === "driver-1")?.changes).toMatchObject({ accessOffReason: { to: "Documents expired" }, _reason: "Documents expired" })
    expect(audit.find((row) => row.entity === "riders" && row.entityId === "rider-1")?.changes).toMatchObject({ _action: "signed_out_everywhere", _reason: "Phone stolen" })
    const staff = audit.find((row) => row.entity === "admins" && row.entityId === "admin-2")!
    expect(staff.changes).toMatchObject({ mustChangePassword: { to: true }, _reason: "New phone" })
    expect(JSON.stringify(audit)).not.toMatch(/"hash"|"salt"/)
  })

  test("screens explain each action", () => {
    for (const action of ["temp", "code", "signout", "off", "on"]) expect(en[`accounts.dialogDetail.${action}` as keyof typeof en]).toBeTruthy()
    expect(en["accounts.never"]).toContain("never shown")
  })
})

import { readdirSync, readFileSync } from "node:fs"
import { beforeEach, describe, expect, test } from "vitest"
import { __resetMockStore, mockSource as api } from "@/lib/data/mock"
import type { StaffSignIn } from "@/lib/data/types"
import { LOCAL_TEST_PASSWORD } from "@/lib/local-accounts"
import { buildTestData } from "./fixtures/test-data"
import { portalAccess, portalOfPath, staffDestination, type StaffPortal } from "@/lib/staff-access"

// Staff sign-in fix: `next` only to a portal the person has a role for, no redirect loops, and a platform admin's
// read-only look at a company dashboard (logged in the audit log).
beforeEach(() => __resetMockStore(buildTestData(new Date())))

const signIn = (who: string) => api.signInStaff(`${who}@flyt.test`, LOCAL_TEST_PASSWORD)

/** What the browser ends up showing after sign-in: follows the route, then asks that portal whether it opens. */
function land(current: StaffSignIn, next: string | null): { where: string | "choose"; shows: ReturnType<typeof portalAccess>[] } {
  const where = staffDestination(current, next)
  if (!where) throw new Error("no destination for a signed-in person")
  const portals: StaffPortal[] = where === "choose" ? ["ops", "company"] : [portalOfPath(where)!]
  return { where, shows: portals.map((portal) => portalAccess(current, portal)) }
}

describe("where staff land after signing in", () => {
  test("the reported bug: a company admin signs in after an Ops sign-out and lands on /company", async () => {
    await signIn("admin-1")
    await api.signOut()
    // The old Ops tab reloaded at /ops, so the gate added ?next=/ops.
    const roles = await signIn("admin-4")
    expect(land(roles, "/ops")).toEqual({ where: "/company", shows: ["ok"] })
  })
  test("a firm admin lands on /ops", async () => {
    expect(land(await signIn("admin-2"), null)).toEqual({ where: "/ops", shows: ["ok"] })
    expect(land(await signIn("admin-2"), "/company")).toEqual({ where: "/ops", shows: ["ok"] })
  })
  test("a person with both roles gets the choice, and both portals open", async () => {
    await api.inviteAdmin({ name: "Jean Paul Mugenzi", email: "admin-2@flyt.test", role: "company_admin", companyId: "co-1" }, "admin-1")
    const roles = await signIn("admin-2")
    expect(roles.ops.map((admin) => admin.role)).toEqual(["firm_admin"])
    expect(roles.company.map((admin) => admin.role)).toEqual(["company_admin"])
    expect(land(roles, null)).toEqual({ where: "choose", shows: ["ok", "ok"] })
    // A `next` they do have a role for is still followed.
    expect(land(roles, "/company/trips")).toEqual({ where: "/company/trips", shows: ["ok"] })
    expect(land(roles, "/ops/drivers?id=driver-1")).toEqual({ where: "/ops/drivers?id=driver-1", shows: ["ok"] })
  })
  test("`next` to a portal without a role, or off the portals, is ignored", async () => {
    const company = await signIn("admin-4")
    for (const next of ["/ops", "/ops/trips", "//evil.example/ops", "https://evil.example", "/rider", "/opsx", ""]) expect(staffDestination(company, next)).toBe("/company")
    const ops = await signIn("admin-1")
    for (const next of ["/company", "/company/staff", "/driver"]) expect(staffDestination(ops, next)).toBe("/ops")
    expect(staffDestination({ ops: [], company: [], needsMfa: false }, "/ops")).toBeUndefined()
  })
  test("no redirect loop, whoever signs in after whoever signed out, whatever `next` says", async () => {
    await api.inviteAdmin({ name: "Ange Uwimana", email: "admin-1@flyt.test", role: "company_admin", companyId: "co-2" }, "admin-1")
    const people = ["admin-1", "admin-2", "admin-3", "admin-4", "admin-5"]
    const nexts = [null, "/ops", "/ops/companies", "/company", "/company/invoices", "/rider", "//x"]
    for (const before of people)
      for (const after of people) {
        await signIn(before)
        await api.signOut()
        // Signed out: every portal sends to sign-in, which is right (nobody is signed in).
        const none = await api.getStaffSignIn()
        expect(portalAccess(none, "ops")).toBe("sign-in")
        expect(portalAccess(none, "company")).toBe("sign-in")
        const roles = await signIn(after)
        for (const next of nexts) {
          const { shows } = land(roles, next)
          // Signed in: the portal they land on opens. "sign-in" here would be the loop.
          expect(shows, `${before} → ${after}, next=${next}`).toEqual(shows.map(() => "ok"))
        }
        // A portal they have no role for says so instead of sending them to sign in again.
        for (const portal of ["ops", "company"] as const) expect(portalAccess(roles, portal)).not.toBe("sign-in")
      }
  }, 60_000)
  test("signed in with no role for a portal: no-access, not sign-in", async () => {
    expect(portalAccess(await signIn("admin-4"), "ops")).toBe("no-access")
    expect(portalAccess(await signIn("admin-2"), "company")).toBe("no-access")
    expect(portalAccess(await signIn("admin-1"), "company")).toBe("no-access")
  })
  test("a platform admin still needing the authenticator step goes to sign-in for Ops", () => {
    const admin = { id: "admin-1", name: "A", role: "platform_admin" as const }
    expect(portalAccess({ ops: [admin], company: [], needsMfa: true }, "ops")).toBe("sign-in")
    expect(portalAccess({ ops: [admin], company: [], needsMfa: false }, "ops")).toBe("ok")
  })
})

describe("platform admins view a company dashboard read-only", () => {
  test("only a platform admin gets the read-only view; a company admin still sees only their own company", async () => {
    expect(portalAccess(await signIn("admin-1"), "company", "co-1")).toBe("view")
    expect(portalAccess(await signIn("admin-2"), "company", "co-1")).toBe("no-access")
    // A company admin with a stale view in the tab still gets their own portal, not the other company.
    expect(portalAccess(await signIn("admin-4"), "company", "co-2")).toBe("ok")
    const admin = { id: "admin-1", name: "A", role: "platform_admin" as const }
    expect(portalAccess({ ops: [admin], company: [], needsMfa: true }, "company", "co-1")).toBe("sign-in")
  })
  test("every view goes into the audit log, and nothing else changes", async () => {
    const before = JSON.parse(JSON.stringify(await Promise.all([api.getCompanies(), api.getRiders(), api.getTrips(), api.getCompanyInvoices(), api.getCommuteRoutes()])))
    await api.logCompanyView("co-1", "admin-1")
    await api.logCompanyView("co-1", "admin-1")
    const views = (await api.getAuditLog()).filter((row) => row.action === "viewed")
    expect(views).toHaveLength(2)
    expect(views[0]).toMatchObject({ actorName: "Ange Uwimana", actorRole: "platform_admin", entity: "companies", entityId: "co-1", changes: { readOnly: true } })
    const after = await Promise.all([api.getCompanies(), api.getRiders(), api.getTrips(), api.getCompanyInvoices(), api.getCommuteRoutes()])
    expect(after).toEqual(before)
    expect((await api.getAuditLog()).filter((row) => row.action !== "viewed")).toHaveLength(0)
  })
  test("firm and company admins cannot open another company's dashboard", async () => {
    await expect(api.logCompanyView("co-2", "admin-4")).rejects.toThrow("Only platform admins")
    await expect(api.logCompanyView("co-1", "admin-2")).rejects.toThrow("Only platform admins")
    await expect(api.logCompanyView("nope", "admin-1")).rejects.toThrow("Company not found")
    expect((await api.getAuditLog()).filter((row) => row.action === "viewed")).toHaveLength(0)
  })
  test("the company portal has no way to change anything while read-only", () => {
    const dir = "components/company"
    const writes = /\bapi\.(?!get)\w+\(/g
    for (const file of readdirSync(dir).filter((name) => name.endsWith(".tsx"))) {
      const source = readFileSync(`${dir}/${file}`, "utf8")
      const calls = source.match(writes) ?? []
      // Only the staff screen, the staff groups and the view log write anything; both hide every write control when
      // read-only (Step 10: and while the company is not active).
      if (file === "staff-screen.tsx") {
        expect(calls.sort()).toEqual(["api.inviteStaff(", "api.removeStaff(", "api.revokeInvite(", "api.setStaffBenefit("])
        expect(source).toContain("const canEdit = !readOnly && active")
        expect(source).toMatch(/action=\{\s*canEdit &&/)
        expect(source).toContain("{canEdit && inviting && <InviteDialog")
        expect(source).toContain("{canEdit && removing && (")
        expect(source).toContain("{canEdit && benefits.length ? (")
        expect(source).toContain('{canEdit && state === "open" && (')
        expect(source).toMatch(/\{canEdit && \(\r?\n\s*<Td className="text-right">/) // the Remove buttons
        expect(source).toContain("canEdit={canEdit}")
      } else if (file === "benefits.tsx") {
        expect(calls).toEqual(["api.saveBenefit("])
        expect(source).toContain("{editing && <BenefitDialog")
        expect(source.match(/\{canEdit && \(/g)).toHaveLength(2) // Edit and New group: the only ways to open the dialog
      } else if (file === "company-context.tsx") expect(calls).toEqual(["api.logCompanyView("])
      else expect(calls, file).toEqual([])
    }
    // Chat with a driver needs a company admin row, which a viewing platform admin does not have.
    expect(readFileSync(`${dir}/trips-screen.tsx`, "utf8")).toContain("{chatTrip && admin && <ChatPanel")
    expect(readFileSync(`${dir}/company-context.tsx`, "utf8")).toContain("if (viewer) return { admins: [], admin: undefined, companyId: viewId, readOnly: true")
  })
})

describe("sign out", () => {
  test("signing out of any staff portal goes to /staff/sign-in with no `next`", () => {
    const source = readFileSync("components/shared/sign-out-button.tsx", "utf8")
    expect(source).toContain('window.location.replace("/staff/sign-in")')
    expect(source).not.toContain("reload()")
  })
})

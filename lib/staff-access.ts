import type { StaffSignIn } from "./data/types"

/** The two staff portals. Ops: platform and firm admins. Company: company admins. */
export type StaffPortal = "ops" | "company"

const portalPath: Record<StaffPortal, string> = { ops: "/ops", company: "/company" }

/** The portals this person has a role for, Ops first. */
export function staffPortals(current: StaffSignIn): StaffPortal[] {
  const portals: StaffPortal[] = []
  if (current.ops.length) portals.push("ops")
  if (current.company.length) portals.push("company")
  return portals
}

/** Which portal a path belongs to, if any. Only same-site paths count. */
export function portalOfPath(path: string | null | undefined): StaffPortal | undefined {
  if (!path || !path.startsWith("/") || path.startsWith("//")) return undefined
  const clean = path.split(/[?#]/)[0]
  if (clean === "/ops" || clean.startsWith("/ops/")) return "ops"
  if (clean === "/company" || clean.startsWith("/company/")) return "company"
  return undefined
}

export const isPlatformAdmin = (current: StaffSignIn) => current.ops.some((admin) => admin.role === "platform_admin")

/**
 * Where to go after signing in. `next` is followed only when it points to a portal this person has a role for;
 * otherwise their roles decide: Ops only → /ops, company only → /company, both → "choose" (the choice screen).
 * Undefined: no staff role at all (the sign-in page stays).
 */
export function staffDestination(current: StaffSignIn, next: string | null | undefined): string | "choose" | undefined {
  const portals = staffPortals(current)
  if (!portals.length) return undefined
  const wanted = portalOfPath(next)
  if (next && wanted && portals.includes(wanted)) return next
  if (portals.length > 1) return "choose"
  return portalPath[portals[0]]
}

/**
 * What a portal shows this person.
 * - "ok": they have a role here.
 * - "view": a platform admin viewing one company's dashboard read-only (company portal, with a company picked in Ops).
 * - "sign-in": not signed in, or the authenticator step is still needed: go to /staff/sign-in.
 * - "no-access": signed in, but with no role for this portal: say so, never send them to sign-in again.
 */
export type PortalAccess = "ok" | "view" | "sign-in" | "no-access"

export function portalAccess(current: StaffSignIn, portal: StaffPortal, viewCompanyId?: string): PortalAccess {
  if (!staffPortals(current).length) return "sign-in"
  if (portal === "ops") {
    if (!current.ops.length) return "no-access"
    return current.needsMfa ? "sign-in" : "ok"
  }
  if (viewCompanyId && isPlatformAdmin(current)) return current.needsMfa ? "sign-in" : "view"
  return current.company.length ? "ok" : "no-access"
}

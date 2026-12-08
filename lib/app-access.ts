import type { MyAccounts } from "./data/types"
import { portalAccess, staffPortals, type PortalAccess } from "./staff-access"

/**
 * Step 6b: every app needs a signed-in person. The four apps, where each one signs in, and who may open it.
 * Public pages (/, sign-in and sign-up pages, /share, the offline page) never use this.
 */
export type AppKind = "customer" | "driver" | "ops" | "company"

export const appHome: Record<AppKind, string> = { customer: "/rider", driver: "/driver", ops: "/ops", company: "/company" }
export const appSignIn: Record<AppKind, string> = { customer: "/rider/sign-in", driver: "/driver/sign-in", ops: "/staff/sign-in", company: "/staff/sign-in" }
/** Where each app keeps the signed-in account's id on this device (the customer and driver apps). */
export const CUSTOMER_KEY = "flyt-rider-id"
export const DRIVER_KEY = "flyt-driver-id"

export const noAccounts: MyAccounts = { signedIn: false, staff: { ops: [], company: [], needsMfa: false } }

/** The apps this person has an account for, in a fixed order. */
export function appsOf(me: MyAccounts): AppKind[] {
  const apps: AppKind[] = []
  if (me.customerId) apps.push("customer")
  if (me.driverId) apps.push("driver")
  for (const portal of staffPortals(me.staff)) apps.push(portal)
  return apps
}

/** Which app a path belongs to. Only same-site paths count; sign-in and sign-up pages belong to none. */
export function appOfPath(path: string | null | undefined): AppKind | undefined {
  if (!path || !path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\")) return undefined
  const clean = path.split(/[?#]/)[0]
  if (/^\/(rider|driver)\/(sign-in|sign-up)(\/|$)/.test(clean)) return undefined
  // Step 10: the public company application is not part of the company portal.
  if (/^\/company\/apply(\/|$)/.test(clean)) return undefined
  for (const app of ["customer", "driver", "ops", "company"] as AppKind[]) {
    const home = appHome[app]
    if (clean === home || clean.startsWith(`${home}/`)) return app
  }
  return undefined
}

/**
 * What an app shows this person.
 * - "ok": they have an account for it ("view": a platform admin viewing one company read-only).
 * - "sign-in": nobody is signed in (or the authenticator step is still needed): go to that app's sign-in page.
 * - "no-access": signed in with the wrong kind of account: "You don't have access to this page", never sign-in again.
 */
export function appAccess(me: MyAccounts, app: AppKind, viewCompanyId?: string): PortalAccess {
  if (!me.signedIn) return "sign-in"
  if (app === "customer") return me.customerId ? "ok" : "no-access"
  if (app === "driver") return me.driverId ? "ok" : "no-access"
  const staff = portalAccess(me.staff, app, viewCompanyId)
  // Signed in, but with no staff role at all (a customer or a driver): the same "no access" page, not sign-in.
  return staff === "sign-in" && !staffPortals(me.staff).length ? "no-access" : staff
}

/** The sign-in page for an app, with `next` so the person comes back to where they were. */
export function signInFor(app: AppKind, here?: string | null): string {
  const next = here && appOfPath(here) === app && here !== appHome[app] ? `?next=${encodeURIComponent(here)}` : ""
  return `${appSignIn[app]}${next}`
}

/** After a customer or driver signs in: follow `next` only into the app they signed in to, else its home. */
export function nextAfterSignIn(app: "customer" | "driver", next: string | null | undefined): string {
  return next && appOfPath(next) === app ? next : appHome[app]
}

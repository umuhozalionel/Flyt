"use client"

import { LogOut, ShieldX } from "lucide-react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { Suspense, useEffect, useState, type ReactNode } from "react"
import { Logo } from "@/components/shared/logo"
import { Skeleton } from "@/components/shared/skeleton"
import * as api from "@/lib/api"
import { appAccess, appHome, appsOf, appSignIn, CUSTOMER_KEY, DRIVER_KEY, signInFor, type AppKind } from "@/lib/app-access"
import { endCompanyView, useCompanyView } from "@/lib/company-view"
import { featureFlags } from "@/lib/config"
import { useT } from "@/lib/i18n"
import { useLive } from "@/lib/use-live"
import { useStored, writeStored } from "@/lib/use-stored"
import type { MyAccounts } from "@/lib/api"

/** Waiting to learn who is signed in: nothing of the app shows yet. */
export function AppLoading() {
  return (
    <main className="flex min-h-dvh items-center justify-center p-4" aria-busy>
      <Skeleton className="h-64 w-full max-w-sm rounded-3xl" />
    </main>
  )
}

const appLabel = { customer: "auth.app.customer", driver: "auth.app.driver", ops: "auth.staff.ops", company: "auth.staff.company" } as const

/** Sign out of every app on this device, then go to this app's sign-in page (with no `next`). */
export function signOutEverywhere(app: AppKind) {
  endCompanyView()
  writeStored(CUSTOMER_KEY, "")
  writeStored(DRIVER_KEY, "")
  void api.signOut().finally(() => window.location.replace(appSignIn[app]))
}

/** Signed in with the wrong kind of account: say so, link to the apps they do have, and offer Sign out. Never a loop. */
export function AppNoAccess({ app, apps }: { app: AppKind; apps: AppKind[] }) {
  const t = useT()
  return (
    <main className="flex min-h-dvh items-center justify-center p-4" data-testid="no-access">
      <div className="w-full max-w-sm rounded-3xl border bg-card p-6 shadow-sm">
        <Logo small />
        <p className="mt-5 flex items-center gap-2 text-lg font-semibold">
          <ShieldX className="size-5 text-destructive" aria-hidden /> {t("staff.noAccess.title")}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">{t("app.noAccess.detail")}</p>
        <div className="mt-5 flex flex-col gap-2">
          {apps.map((item) => (
            <Link key={item} href={appHome[item]} className="inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">
              {t(appLabel[item])}
            </Link>
          ))}
          <button type="button" onClick={() => signOutEverywhere(app)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-4 text-sm font-medium hover:bg-secondary">
            <LogOut className="size-4" aria-hidden /> {t("staff.signOut")}
          </button>
        </div>
      </div>
    </main>
  )
}

/**
 * Step 6b: every app needs a signed-in person with an account for it. Until that is known nothing of the app shows.
 * Signed out (or the session ended mid-use): that app's sign-in page, with `next` to come back. Wrong kind of
 * account: "You don't have access to this page". The database refuses signed-out calls as well.
 */
export function AppGate(props: { app: AppKind; children: ReactNode }) {
  return (
    <Suspense fallback={<AppLoading />}>
      <Gate {...props} />
    </Suspense>
  )
}

function Gate({ app, children }: { app: AppKind; children: ReactNode }) {
  const router = useRouter()
  const path = usePathname()
  const params = useSearchParams()
  const viewId = useCompanyView()
  // Local data: an app's sign-in is kept under its key, so a sign-in or sign-out in any tab re-checks.
  const [customerKey] = useStored<string>(CUSTOMER_KEY, "")
  const [driverKey] = useStored<string>(DRIVER_KEY, "")
  const live = useLive(() => api.getMyAccounts(app), ["riders", "drivers", "admins"], [app, customerKey, driverKey])
  // Keep the last answer while it is checked again, so the app does not blink away on every re-check.
  const [last, setLast] = useState<MyAccounts>()
  if (live.data && live.data !== last) setLast(live.data)
  const me = { data: live.data ?? last, error: live.error }
  // Phone sign-in (kept for later, flag off) signs in inside the customer and driver apps themselves.
  const inAppSignIn = featureFlags.phoneSignIn && (app === "customer" || app === "driver")
  const access = me.data ? appAccess(me.data, app, viewId || undefined) : undefined
  const query = params.toString()
  const here = `${path}${query ? `?${query}` : ""}`

  useEffect(() => {
    if (access === "sign-in" && !inAppSignIn) router.replace(signInFor(app, here))
  }, [access, inAppSignIn, router, app, here])

  // The apps read the signed-in account's id from this device: keep it in step with the real session.
  // Only from a fresh answer: an older one would undo a sign-out made in another tab.
  const accountId = app === "customer" ? me.data?.customerId : app === "driver" ? me.data?.driverId : undefined
  const storedId = app === "customer" ? customerKey : app === "driver" ? driverKey : undefined
  const fresh = !!live.data
  useEffect(() => {
    if (fresh && access === "ok" && accountId && storedId !== accountId) writeStored(app === "customer" ? CUSTOMER_KEY : DRIVER_KEY, accountId)
  }, [fresh, access, accountId, storedId, app])

  if (inAppSignIn) return <>{children}</>
  // Could not check (offline with a saved session): the app opens; the database still checks every call.
  if (me.error) return <>{children}</>
  if (!me.data || access === "sign-in") return <AppLoading />
  if (access === "no-access") return <AppNoAccess app={app} apps={appsOf(me.data)} />
  if ((app === "customer" || app === "driver") && storedId !== accountId) return <AppLoading />
  return <>{children}</>
}

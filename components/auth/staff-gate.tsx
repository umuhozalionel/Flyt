"use client"

import { ShieldX } from "lucide-react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useEffect } from "react"
import { Logo } from "@/components/shared/logo"
import { SignOutButton } from "@/components/shared/sign-out-button"
import { Skeleton } from "@/components/shared/skeleton"
import { useT } from "@/lib/i18n"
import type { StaffPortal } from "@/lib/staff-access"

/** Waiting to learn who is signed in. */
export function StaffLoading() {
  return (
    <main className="flex min-h-dvh items-center justify-center p-4" aria-busy>
      <Skeleton className="h-64 w-full max-w-sm rounded-3xl" />
    </main>
  )
}

/** Not signed in (or the authenticator step is still needed): go to the one staff sign-in page. */
export function StaffGate() {
  const router = useRouter()
  const path = usePathname()
  useEffect(() => {
    router.replace(`/staff/sign-in?next=${encodeURIComponent(path || "/ops")}`)
  }, [router, path])
  return <StaffLoading />
}

const portalLinks: Record<StaffPortal, { href: string; label: "auth.staff.ops" | "auth.staff.company" }> = {
  ops: { href: "/ops", label: "auth.staff.ops" },
  company: { href: "/company", label: "auth.staff.company" },
}

/** Signed in, but with no role for this portal: say so and link to the portals they do have. Never back to sign-in. */
export function StaffNoAccess({ portals }: { portals: StaffPortal[] }) {
  const t = useT()
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-3xl border bg-card p-6 shadow-sm">
        <Logo small />
        <p className="mt-5 flex items-center gap-2 text-lg font-semibold">
          <ShieldX className="size-5 text-destructive" aria-hidden /> {t("staff.noAccess.title")}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">{t("staff.noAccess.detail")}</p>
        <div className="mt-5 flex flex-col gap-2">
          {portals.map((portal) => (
            <Link key={portal} href={portalLinks[portal].href} className="inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">
              {t(portalLinks[portal].label)}
            </Link>
          ))}
          <SignOutButton withLabel />
        </div>
      </div>
    </main>
  )
}

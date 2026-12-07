"use client"

import { LogOut } from "lucide-react"
import * as api from "@/lib/api"
import { endCompanyView } from "@/lib/company-view"
import { useT } from "@/lib/i18n"

/**
 * Staff portals (Ops, company): sign out and go to the staff sign-in page with no `next`, so the next person
 * to sign in lands where their own roles say, not on the portal the last person used.
 */
export function signOutStaff() {
  endCompanyView()
  void api.signOut().finally(() => window.location.replace("/staff/sign-in"))
}

export function SignOutButton({ withLabel }: { withLabel?: boolean }) {
  const t = useT()
  if (withLabel)
    return (
      <button type="button" onClick={signOutStaff} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-4 text-sm font-medium hover:bg-secondary">
        <LogOut className="size-4" aria-hidden /> {t("staff.signOut")}
      </button>
    )
  return (
    <button type="button" onClick={signOutStaff} className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-secondary" aria-label={t("staff.signOut")} title={t("staff.signOut")}>
      <LogOut className="size-4" aria-hidden />
    </button>
  )
}

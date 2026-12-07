"use client"

import { LogOut } from "lucide-react"
import * as api from "@/lib/api"
import { useT } from "@/lib/i18n"

/** Staff portals (Ops, company): sign out and go back to the sign-in screen. */
export function SignOutButton() {
  const t = useT()
  return (
    <button
      type="button"
      onClick={() => {
        void api.signOut().finally(() => window.location.reload())
      }}
      className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-secondary"
      aria-label={t("staff.signOut")}
      title={t("staff.signOut")}
    >
      <LogOut className="size-4" aria-hidden />
    </button>
  )
}

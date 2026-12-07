"use client"

import { useRouter, useSearchParams } from "next/navigation"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import * as api from "@/lib/api"
import type { StaffSignIn } from "@/lib/api"
import { featureFlags } from "@/lib/config"
import { useT } from "@/lib/i18n"
import { staffDestination } from "@/lib/staff-access"
import { AuthPage, SignInForm } from "./auth-parts"
import { AuthenticatorStep, StaffPhoneSignIn } from "./staff-steps"

/**
 * One sign-in page for all staff: Flyt Operations (platform and firm admins) and the company portal. Invite only:
 * invited people set their password the first time with a code sent to their invite email. Platform admins then
 * enter the code from their authenticator app.
 */
export function StaffSignInPage() {
  const t = useT()
  const router = useRouter()
  const params = useSearchParams()
  const [roles, setRoles] = useState<StaffSignIn>()
  const [choose, setChoose] = useState(false)

  // Opened from Ops while the authenticator step is still needed: go straight to it.
  useEffect(() => {
    let live = true
    api
      .getStaffSignIn()
      .then((current) => {
        if (live && current.needsMfa) setRoles(current)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])

  // `next` is followed only to a portal this person has a role for; otherwise their roles decide. Never back to sign-in.
  function go(current: StaffSignIn) {
    const where = staffDestination(current, params.get("next"))
    if (where === "choose") return setChoose(true)
    if (where) router.replace(where)
  }

  async function afterSignIn(current: StaffSignIn) {
    setRoles(current)
    if (!current.needsMfa) go(current)
  }

  return (
    <AuthPage title={t("auth.staff.title")} detail={roles?.needsMfa ? undefined : t("auth.staff.detail")}>
      {(toast) =>
        choose ? (
          <div className="mt-5 flex flex-col gap-3">
            <p className="text-sm font-medium">{t("auth.staff.where")}</p>
            <Button className="min-h-12" onClick={() => router.replace("/ops")}>
              {t("auth.staff.ops")}
            </Button>
            <Button variant="outline" className="min-h-12" onClick={() => router.replace("/company")}>
              {t("auth.staff.company")}
            </Button>
          </div>
        ) : roles?.needsMfa ? (
          <AuthenticatorStep toast={toast} onDone={() => void api.getStaffSignIn().then((current) => go({ ...current, needsMfa: false }))} />
        ) : (
          <>
            <SignInForm portal="staff" toast={toast} onSignIn={async (email, password) => afterSignIn(await api.signInStaff(email, password))} />
            <p className="mt-3 rounded-2xl bg-secondary p-3 text-xs text-muted-foreground">{t("auth.staff.firstTime")}</p>
            {featureFlags.phoneSignIn && <StaffPhoneSignIn portal="ops" toast={toast} onSignedIn={() => router.replace("/ops")} />}
          </>
        )
      }
    </AuthPage>
  )
}

"use client"

import { Building2 } from "lucide-react"
import { useState } from "react"
import * as api from "@/lib/api"
import { useT } from "@/lib/i18n"
import type { Rider } from "@/lib/types"
import { useLive } from "@/lib/use-live"

const load = () => Promise.all([api.getInvites(), api.getCompanies()]).then(([invites, companies]) => ({ invites, companies }))

/**
 * Step 10: invites a company sent to this customer's email. Accept links the account once; decline closes it.
 * A customer linked to another company leaves it first (Account).
 */
export function CompanyInvites({ rider, toast }: { rider: Rider; toast: (message: string) => void }) {
  const t = useT()
  const data = useLive(load, ["companies", "riders"])
  const [busy, setBusy] = useState(false)
  const email = rider.email?.toLowerCase()
  const open = (data.data?.invites ?? []).filter((invite) => email && invite.email.toLowerCase() === email && !invite.acceptedAt && !invite.declinedAt && !invite.revokedAt && invite.companyId !== rider.companyId)
  if (!open.length) return null
  const name = (id: string) => data.data?.companies.find((company) => company.id === id)?.name ?? t("rider.complete.yourCompany")
  async function act(action: () => Promise<unknown>, done: string) {
    setBusy(true)
    try {
      await action()
      toast(done)
    } catch (caught) {
      toast(caught instanceof Error && caught.message ? caught.message : t("ops.actionFailed"))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-2">
      {open.map((invite) => (
        <div key={invite.id} className="rounded-2xl border border-primary bg-primary-soft p-4" data-testid="company-invite">
          <p className="flex items-center gap-2 font-semibold">
            <Building2 className="size-4" /> {t("invite.forYou", { company: name(invite.companyId) })}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">{rider.companyId ? t("invite.leaveFirst") : t("invite.forYouDetail")}</p>
          <div className="mt-3 flex gap-2">
            <button disabled={busy || !!rider.companyId} onClick={() => void act(() => api.acceptInvite(invite.id), t("invite.accepted", { company: name(invite.companyId) }))} className="min-h-11 flex-1 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">
              {t("invite.accept")}
            </button>
            <button disabled={busy} onClick={() => void act(() => api.declineInvite(invite.id), t("invite.declined"))} className="min-h-11 flex-1 rounded-xl border bg-card px-4 text-sm font-semibold disabled:opacity-50">
              {t("invite.decline")}
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}

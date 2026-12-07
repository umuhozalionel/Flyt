"use client"

import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from "react"
import { StaffGate, StaffLoading, StaffNoAccess } from "@/components/auth/staff-gate"
import * as api from "@/lib/api"
import { useCompanyView } from "@/lib/company-view"
import { useT } from "@/lib/i18n"
import { portalAccess, staffPortals } from "@/lib/staff-access"
import type { AdminUser } from "@/lib/types"
import { useLive } from "@/lib/use-live"
import { useStored } from "@/lib/use-stored"

interface CompanyContextValue {
  /** The signed-in person's own company admin rows. Empty while a platform admin views a company. */
  admins: AdminUser[]
  admin?: AdminUser
  companyId?: string
  /** A platform admin viewing this company's dashboard from Ops: nothing can be changed. */
  readOnly: boolean
  setAdminId: (id: string) => void
  toast: (message: string) => void
}

const CompanyContext = createContext<CompanyContextValue>({ admins: [], readOnly: false, setAdminId: () => undefined, toast: () => undefined })
const ADMIN_KEY = "flyt-company-admin"

export function CompanyProvider({ children, toast }: { children: ReactNode; toast: (message: string) => void }) {
  const t = useT()
  // Only the signed-in person's own company roles, with local data and with Supabase alike.
  const { data } = useLive(() => api.getSignedInAdmins("company"), ["admins"])
  const [adminId, setAdminId] = useStored<string>(ADMIN_KEY, "")
  const viewId = useCompanyView()
  // A platform admin's read-only view, or no company role: check who is signed in and with which roles.
  const needsCheck = !!viewId || (!!data && !data.some((item) => item.role === "company_admin"))
  const { data: staff, error: staffError } = useLive(() => (needsCheck ? api.getStaffSignIn() : Promise.resolve(undefined)), ["admins"], [needsCheck])
  const access = staff ? portalAccess(staff, "company", viewId || undefined) : undefined
  const viewer = access === "view" ? staff?.ops.find((item) => item.role === "platform_admin") : undefined

  const value = useMemo<CompanyContextValue>(() => {
    if (viewer) return { admins: [], admin: undefined, companyId: viewId, readOnly: true, setAdminId, toast }
    const admins = (data ?? []).filter((item) => item.role === "company_admin")
    const admin = admins.find((item) => item.id === adminId) ?? admins[0]
    return { admins, admin, companyId: admin?.companyId, readOnly: false, setAdminId, toast }
  }, [data, adminId, setAdminId, toast, viewer, viewId])

  // Every read-only view goes into the audit log, once per company opened.
  const logged = useRef("")
  useEffect(() => {
    if (!viewer || logged.current === viewId) return
    logged.current = viewId
    api.logCompanyView(viewId, viewer.id).catch(() => toast(t("company.view.logFailed")))
  }, [viewer, viewId, toast, t])

  if (needsCheck && !viewer && (!value.admins.length || (!!viewId && !staff && !staffError))) {
    if (!staff && !staffError) return <StaffLoading />
    // Signed in, but no company role (a firm or platform admin): say so, never back to sign-in, so there is no loop.
    if (staff && access === "no-access") return <StaffNoAccess portals={staffPortals(staff)} />
    if (!data && !staffError) return <StaffLoading />
    return <StaffGate />
  }
  return <CompanyContext.Provider value={value}>{children}</CompanyContext.Provider>
}

export const useCompany = () => useContext(CompanyContext)

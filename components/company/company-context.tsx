"use client"

import { createContext, useContext, useMemo, type ReactNode } from "react"
import { AdminSignIn } from "@/components/shared/admin-sign-in"
import * as api from "@/lib/api"
import type { AdminUser } from "@/lib/types"
import { useLive } from "@/lib/use-live"
import { useStored } from "@/lib/use-stored"

interface CompanyContextValue {
  /** The signed-in person's own company admin rows. */
  admins: AdminUser[]
  admin?: AdminUser
  companyId?: string
  setAdminId: (id: string) => void
  toast: (message: string) => void
}

const CompanyContext = createContext<CompanyContextValue>({ admins: [], setAdminId: () => undefined, toast: () => undefined })
const ADMIN_KEY = "flyt-company-admin"

export function CompanyProvider({ children, toast }: { children: ReactNode; toast: (message: string) => void }) {
  // Only the signed-in person's own company roles, with local data and with Supabase alike.
  const { data } = useLive(() => api.getSignedInAdmins("company"), ["admins"])
  const [adminId, setAdminId] = useStored<string>(ADMIN_KEY, "")
  const value = useMemo(() => {
    const admins = (data ?? []).filter((item) => item.role === "company_admin")
    const admin = admins.find((item) => item.id === adminId) ?? admins[0]
    return { admins, admin, companyId: admin?.companyId, setAdminId, toast }
  }, [data, adminId, setAdminId, toast])
  if (data && !value.admins.length) return <AdminSignIn portal="company" toast={toast} onSignedIn={() => window.location.reload()} />
  return <CompanyContext.Provider value={value}>{children}</CompanyContext.Provider>
}

export const useCompany = () => useContext(CompanyContext)

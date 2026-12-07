"use client"

import { createContext, useContext, useMemo, type ReactNode } from "react"
import { StaffGate, StaffLoading, StaffNoAccess } from "@/components/auth/staff-gate"
import * as api from "@/lib/api"
import { scopeFor, type OpsScope } from "@/lib/ops"
import { portalAccess, staffPortals } from "@/lib/staff-access"
import type { AdminUser } from "@/lib/types"
import { useLive } from "@/lib/use-live"
import { useStored } from "@/lib/use-stored"
import { useToastMessage } from "@/components/shared/toast"

interface OpsContextValue {
  /** The signed-in person's own Ops roles (platform admin and/or firm admin rows). */
  admins: AdminUser[]
  admin?: AdminUser
  scope: OpsScope
  isPlatform: boolean
  setAdminId: (id: string) => void
  toast: (message: string) => void
}

const OpsContext = createContext<OpsContextValue>({ admins: [], scope: {}, isPlatform: true, setAdminId: () => undefined, toast: () => undefined })

const ADMIN_KEY = "flyt-ops-admin"

export function OpsProvider({ children, toast }: { children: ReactNode; toast: (message: string) => void }) {
  // Only the signed-in person's own Ops roles, with local data and with Supabase alike.
  const { data: session } = useLive(() => api.getAdminSession("ops"), ["admins"])
  const data = session?.admins
  const [adminId, setAdminId] = useStored<string>(ADMIN_KEY, "")
  const value = useMemo(() => {
    const admins = (data ?? []).filter((item) => item.role === "platform_admin" || item.role === "firm_admin")
    const admin = admins.find((item) => item.id === adminId) ?? admins.find((item) => item.role === "platform_admin") ?? admins[0]
    return { admins, admin, scope: scopeFor(admin), isPlatform: admin?.role !== "firm_admin", setAdminId, toast }
  }, [data, adminId, setAdminId, toast])
  const blocked = !!session && (session.needsMfa || !value.admins.length)
  // Only when this portal is closed to them: are they signed in at all, and with which roles?
  const { data: staff, error: staffError } = useLive(() => (blocked ? api.getStaffSignIn() : Promise.resolve(undefined)), ["admins"], [blocked])
  if (blocked) {
    // Staff sign in on /staff/sign-in; with Supabase, platform admins also need their authenticator app there.
    if (!staff && !staffError) return <StaffLoading />
    // Signed in without an Ops role (a company admin): say so, never back to sign-in, so there is no loop.
    if (staff && portalAccess(staff, "ops") === "no-access") return <StaffNoAccess portals={staffPortals(staff)} />
    return <StaffGate />
  }
  return <OpsContext.Provider value={value}>{children}</OpsContext.Provider>
}

export function useOps() {
  return useContext(OpsContext)
}

export { useToastMessage }

export function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}

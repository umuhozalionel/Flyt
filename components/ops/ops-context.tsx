"use client"

import { createContext, useContext, useMemo, type ReactNode } from "react"
import { AdminSignIn } from "@/components/shared/admin-sign-in"
import * as api from "@/lib/api"
import { scopeFor, type OpsScope } from "@/lib/ops"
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
  // Sign in with an email code; with Supabase, platform admins also need their authenticator app.
  if (session && (session.needsMfa || !value.admins.length))
    return <AdminSignIn portal="ops" toast={toast} needsMfa={session.needsMfa} onSignedIn={() => window.location.reload()} />
  return <OpsContext.Provider value={value}>{children}</OpsContext.Provider>
}

export function useOps() {
  return useContext(OpsContext)
}

export { useToastMessage }

export function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}

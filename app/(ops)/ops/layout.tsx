"use client"

import { AppGate } from "@/components/auth/app-gate"
import { OpsShell } from "@/components/ops/ops-shell"

// Routing only: every Ops screen loads its data on the client through lib/api.ts. Signed-in staff only (Step 6b).
export default function OpsLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppGate app="ops">
      <OpsShell>{children}</OpsShell>
    </AppGate>
  )
}

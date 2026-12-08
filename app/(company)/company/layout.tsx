"use client"

import { AppGate } from "@/components/auth/app-gate"
import { CompanyShell } from "@/components/company/company-shell"

// Routing only: every company portal screen loads its data on the client through lib/api.ts. Signed-in staff only (Step 6b).
export default function CompanyLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppGate app="company">
      <CompanyShell>{children}</CompanyShell>
    </AppGate>
  )
}

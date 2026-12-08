"use client"

import { AppGate } from "@/components/auth/app-gate"
import RiderApp from "@/components/rider/rider-app"

// Routing only: the customer app loads its data on the client through lib/api.ts. Signed-in customers only (Step 6b).
export default function RiderPage() {
  return (
    <AppGate app="customer">
      <RiderApp />
    </AppGate>
  )
}

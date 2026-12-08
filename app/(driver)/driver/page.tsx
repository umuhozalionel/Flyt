"use client"

import { AppGate } from "@/components/auth/app-gate"
import DriverApp from "@/components/driver/driver-app"

// Routing only: the driver app loads its data on the client through lib/api.ts. Signed-in drivers only (Step 6b).
export default function DriverPage() {
  return (
    <AppGate app="driver">
      <DriverApp />
    </AppGate>
  )
}

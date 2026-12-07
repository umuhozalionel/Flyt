"use client"

import { Suspense } from "react"
import RiderApp from "@/components/rider/rider-app"

// Routing only: the customer app loads its data on the client through lib/api.ts.
export default function RiderPage() {
  return (
    <Suspense>
      <RiderApp />
    </Suspense>
  )
}

"use client"

import { Suspense } from "react"
import { DriverSignUpPage } from "@/components/auth/driver-auth"

// Routing only: a driver signs up under their firm and waits for approval.
export default function Page() {
  return (
    <Suspense>
      <DriverSignUpPage />
    </Suspense>
  )
}

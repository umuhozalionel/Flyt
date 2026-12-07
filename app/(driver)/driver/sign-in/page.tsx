"use client"

import { Suspense } from "react"
import { DriverSignInPage } from "@/components/auth/driver-auth"

// Routing only: drivers sign in with email and password.
export default function Page() {
  return (
    <Suspense>
      <DriverSignInPage />
    </Suspense>
  )
}

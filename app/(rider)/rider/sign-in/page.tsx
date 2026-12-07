"use client"

import { Suspense } from "react"
import { CustomerSignIn } from "@/components/auth/customer-auth"

// Routing only: customers sign in with email and password (Step 3b).
export default function Page() {
  return (
    <Suspense>
      <CustomerSignIn />
    </Suspense>
  )
}

"use client"

import { Suspense } from "react"
import { CustomerSignUp } from "@/components/auth/customer-auth"

// Routing only: a customer makes their account.
export default function Page() {
  return (
    <Suspense>
      <CustomerSignUp />
    </Suspense>
  )
}

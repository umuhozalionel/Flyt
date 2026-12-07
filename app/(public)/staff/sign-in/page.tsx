"use client"

import { Suspense } from "react"
import { StaffSignInPage } from "@/components/auth/staff-auth"

// Routing only: the one staff sign-in page (Ops and the company portal), invite only.
export default function Page() {
  return (
    <Suspense>
      <StaffSignInPage />
    </Suspense>
  )
}

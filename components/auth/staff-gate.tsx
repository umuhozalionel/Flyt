"use client"

import { usePathname, useRouter } from "next/navigation"
import { useEffect } from "react"
import { Skeleton } from "@/components/shared/skeleton"

/** Not signed in to this portal (or the authenticator step is still needed): go to the one staff sign-in page. */
export function StaffGate() {
  const router = useRouter()
  const path = usePathname()
  useEffect(() => {
    router.replace(`/staff/sign-in?next=${encodeURIComponent(path || "/ops")}`)
  }, [router, path])
  return (
    <main className="flex min-h-dvh items-center justify-center p-4" aria-busy>
      <Skeleton className="h-64 w-full max-w-sm rounded-3xl" />
    </main>
  )
}

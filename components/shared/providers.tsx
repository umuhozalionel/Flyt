"use client"

import { MotionConfig } from "motion/react"
import { useEffect, type ReactNode } from "react"
import { I18nProvider } from "@/lib/i18n"
import { registerServiceWorker } from "@/lib/push"
import { InstallHint } from "./install-hint"
import { PlacesSync } from "./places-sync"
import { ThemeProvider } from "./theme"

export function Providers({ children }: { children: ReactNode }) {
  // One service worker for the whole app: offline page, cached app files, and notifications.
  // Only in production builds; in development registerServiceWorker removes any old worker instead (Step 18).
  useEffect(() => {
    void registerServiceWorker()
  }, [])
  return (
    <I18nProvider>
      <ThemeProvider>
        {/* "user": movement follows the device's "reduce motion" setting. */}
        <MotionConfig reducedMotion="user">
          <PlacesSync>{children}</PlacesSync>
          <InstallHint />
        </MotionConfig>
      </ThemeProvider>
    </I18nProvider>
  )
}

"use client"

import { FlaskConical, RotateCcw } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import * as api from "@/lib/api"
import { useT } from "@/lib/i18n"
import { useMounted } from "@/lib/use-mounted"

/**
 * Sample mode only (NEXT_PUBLIC_DATA_SOURCE=mock): a small "Sample data" badge next to the logo. Tapping it explains
 * that nothing is real and offers "Reset demo", which puts every sample record back as it was. Hidden with Supabase.
 * Drawn only after mount: its text follows the language saved in this browser, which the server cannot know.
 */
export function SampleBadge() {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const mounted = useMounted()
  if (!api.isDemoData || !mounted) return null

  async function reset() {
    setBusy(true)
    try {
      await api.resetDemo()
      try {
        localStorage.removeItem("flyt-demo-auto-dispatch")
      } catch {
        // Private window: nothing stored.
      }
      window.location.reload()
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="relative inline-flex min-h-8 items-center gap-1 whitespace-nowrap rounded-full after:absolute after:-inset-y-1.5 after:inset-x-0 after:content-[''] bg-amber-500/15 px-2.5 text-[11px] font-semibold text-amber-900 dark:text-amber-200" aria-haspopup="dialog">
        <FlaskConical className="size-3.5" aria-hidden /> {t("sample.badge")}
      </button>
      {open && (
        <Dialog title={t("sample.title")} description={t("sample.detail")} onClose={() => setOpen(false)} closeLabel={t("common.close")}>
          <Button className="min-h-12 w-full" disabled={busy} onClick={() => void reset()}>
            <RotateCcw className="size-4" aria-hidden /> {busy ? t("sample.resetting") : t("sample.reset")}
          </Button>
          <p className="mt-3 text-center text-xs text-muted-foreground">{t("sample.resetNote")}</p>
        </Dialog>
      )}
    </>
  )
}

"use client"

import { Sparkles } from "lucide-react"
import { useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { aiFeatureOn, suggest, type AiFeature, type AiProvider, type Suggestion } from "@/lib/ai"
import { useT } from "@/lib/i18n"

/**
 * Phase 13: a place for an AI suggestion in Ops. Hidden while the feature's flag is off (all are off).
 * Nothing happens until a person clicks "Get a suggestion", and nothing is used until they click "Use this".
 */
export function AiSuggestion<T>({ feature, ask, show, onUse, flags }: { feature: AiFeature; ask: (provider: AiProvider) => Promise<Suggestion<T>>; show: (value: T) => ReactNode; onUse: (value: T) => void; flags?: Record<string, boolean> }) {
  const t = useT()
  const [result, setResult] = useState<Suggestion<T>>()
  const [busy, setBusy] = useState(false)
  if (!aiFeatureOn(feature, flags)) return null
  return (
    <section aria-label={t("ai.title")} className="mt-3 rounded-xl border border-dashed p-3 text-sm">
      <p className="flex items-center gap-2 font-semibold">
        <Sparkles className="size-4 text-foreground" aria-hidden /> {t("ai.title")}
      </p>
      {result?.status === "ok" ? (
        <>
          <div className="mt-2">{show(result.value)}</div>
          <p className="mt-1 text-xs text-muted-foreground">{t("ai.check", { provider: result.provider })}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button className="min-h-11" onClick={() => onUse(result.value)}>
              {t("ai.use")}
            </Button>
            <Button variant="ghost" className="min-h-11" onClick={() => setResult(undefined)}>
              {t("ai.dismiss")}
            </Button>
          </div>
        </>
      ) : (
        <>
          {result && <p role="status" className="mt-1 text-xs text-muted-foreground">{t(result.reason === "failed" ? "ai.failed" : "ai.none")}</p>}
          <Button
            variant="outline"
            className="mt-2 min-h-11"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              setResult(await suggest(feature, ask, { flags }))
              setBusy(false)
            }}
          >
            {busy ? t("ai.asking") : t("ai.ask")}
          </Button>
        </>
      )}
    </section>
  )
}

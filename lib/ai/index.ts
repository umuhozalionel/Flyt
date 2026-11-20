import { featureFlags } from "../config"
import { noneProvider } from "./none"
import type { AiFeature, AiProvider, Suggestion } from "./types"

export type * from "./types"

// Phase 13: AI-ready foundations. Screens ask for a suggestion through suggest(); with every flag off, or with the
// "none" provider, they get "unavailable" and show nothing or a short note. Adding a provider means adding it here.

const providers: Record<string, AiProvider> = { none: noneProvider }

/** The provider in use. Only "none" exists, whatever NEXT_PUBLIC_AI_PROVIDER says. */
export function aiProvider(): AiProvider {
  return providers[process.env.NEXT_PUBLIC_AI_PROVIDER ?? "none"] ?? noneProvider
}

export function aiFeatureOn(feature: AiFeature, flags: Record<string, boolean> = featureFlags) {
  return flags[feature] === true
}

/** Ask for a suggestion. Never throws: a failure is "unavailable", so a screen can always carry on without AI. */
export async function suggest<T>(feature: AiFeature, ask: (provider: AiProvider) => Promise<Suggestion<T>>, options: { flags?: Record<string, boolean>; provider?: AiProvider } = {}): Promise<Suggestion<T>> {
  if (!aiFeatureOn(feature, options.flags)) return { status: "unavailable", reason: "flag_off" }
  try {
    return await ask(options.provider ?? aiProvider())
  } catch {
    return { status: "unavailable", reason: "failed" }
  }
}

const EMAIL = /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi
// Rwandan and international numbers, with or without spaces: +250 788 123 456, 0788123456, 250788123456.
const PHONE = /(?:\+?\d[\d\s-]{7,}\d)/g

/** Takes emails, phone numbers and the given names out of text before it could go to a provider. */
export function redactPersonalData(text: string, names: string[] = []) {
  let out = text.replace(EMAIL, "[email]").replace(PHONE, "[phone]")
  for (const name of names.filter((item) => item.trim().length > 1).sort((a, b) => b.length - a.length)) {
    for (const part of [name, ...name.split(/\s+/).filter((word) => word.length > 2)]) {
      out = out.replace(new RegExp(part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[name]")
    }
  }
  return out
}

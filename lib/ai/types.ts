import type { DocumentType, Language } from "../types"

// Phase 13: the shape every AI provider must have. No provider makes calls yet: the only one is "none".
//
// Rules for any real provider added later (each one needs Lionel's yes, and a legal check on sending data abroad):
// - It runs on the server (a Supabase edge function). Its API key is never in the app.
// - It gets only what the task needs, with names, phone numbers and emails taken out first (redactPersonalData).
// - It only suggests. A person reads every suggestion and clicks to use it; nothing is applied by itself.

/** The three AI features. Each has a flag in lib/config.ts, all off. */
export type AiFeature = "aiOpsCopilot" | "aiDocAssist" | "aiHelpAssistant"

/** What came back: a suggestion, or why there is none. */
export type Suggestion<T> = { status: "ok"; value: T; provider: string } | { status: "unavailable"; reason: "flag_off" | "no_provider" | "failed" }

/** Ops copilot: a short summary of an incident or a trip for the person handling it. */
export interface SummariseInput {
  purpose: "incident" | "trip"
  /** The text to summarise. Personal data is taken out before a provider sees it. */
  text: string
  maxWords?: number
}

/** Document assist: fields read from a driver's or car's document, for Ops to check against what was typed. */
export interface DocumentFieldsInput {
  documentType: DocumentType
  /** A link to the file that works for a short time (the same link Ops opens). */
  fileUrl: string
}
export interface DocumentFields {
  expiryDate?: string
  documentNumber?: string
  /** 0 to 1: how sure the provider is. Ops always checks. */
  confidence: number
}

/** Help assistant: an answer to a rider's or driver's question, from Flyt's own help text only. */
export interface HelpQuestionInput {
  question: string
  language: Language
  audience: "rider" | "driver"
}
export interface HelpAnswer {
  answer: string
  /** Which help topics the answer came from, so a person can check it. */
  sources: string[]
}

export interface AiProvider {
  /** "none", or the provider's name. Shown next to every suggestion. */
  name: string
  summarise(input: SummariseInput): Promise<Suggestion<string>>
  extractDocumentFields(input: DocumentFieldsInput): Promise<Suggestion<DocumentFields>>
  answerHelpQuestion(input: HelpQuestionInput): Promise<Suggestion<HelpAnswer>>
}

import type { AiProvider, Suggestion } from "./types"

const none = async <T>(): Promise<Suggestion<T>> => ({ status: "unavailable", reason: "no_provider" })

/** The only provider for now: it makes no calls and never suggests anything. */
export const noneProvider: AiProvider = {
  name: "none",
  summarise: none,
  extractDocumentFields: none,
  answerHelpQuestion: none,
}

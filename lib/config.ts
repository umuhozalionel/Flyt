// Features that are not part of version 1 stay off. Anything behind a false flag is hidden.
export const featureFlags = {
  // Step 20: publicSharedRides and privateOwnerCars moved to Ops > Settings > Compliance (lib/compliance.ts): they turn
  // on only once their RURA question is Approved.
  cardPayments: false,
  // Step 3b: sign-in by phone and SMS code. Off: there is no SMS provider; everyone signs in with email and password.
  phoneSignIn: false,
  // Step 11: proving a phone number with an SMS code. Off: no SMS provider. Every phone shows "not verified" in Ops;
  // nothing on screen mentions SMS or codes while this is off.
  phoneVerification: false,
  // Phase 13: AI features (lib/ai). Off until Lionel picks a provider; each suggestion still needs a person's click.
  aiOpsCopilot: false,
  aiDocAssist: false,
  aiHelpAssistant: false,
} as const

/** "mock" (default) keeps local data in the browser with no backend. "supabase" uses the Supabase adapter. */
export const dataSource: "mock" | "supabase" = process.env.NEXT_PUBLIC_DATA_SOURCE === "supabase" ? "supabase" : "mock"

export const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321"
/** Only the public anon key. The service-role key never goes in client code. */
export const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ""
/** Public VAPID key for browser push (free Web Push). The private key stays on the server (supabase/functions/.env). */
export const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ""
/** True for the Supabase started on this computer by the CLI. */
export const isLocalSupabase = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(supabaseUrl)

/**
 * The number the SOS screen offers to call (NEXT_PUBLIC_EMERGENCY_NUMBER). Empty until it is set: SOS then offers only
 * "Notify Flyt operations", and Ops > Health shows a warning.
 */
export const emergencyNumber = process.env.NEXT_PUBLIC_EMERGENCY_NUMBER?.trim() ?? ""
/** The one support and contact email, used on the start page, in the rider and driver help links and as the push sender contact. */
export const SUPPORT_EMAIL = "Muhozalionel@gmail.com"

/** Platform fee choices an operator can set per firm. */
export const platformFeeChoices = [10, 12, 15] as const
/** Fee for new firms unless the operator picks another. */
export const defaultPlatformFee = 12

/**
 * Map styles (MapLibre). OpenFreeMap is free with no key; any MapLibre style URL works here, so the provider can be
 * swapped later. If a style or its tiles fail to load, MapView falls back to a plain built-in map of our places.
 */
export const mapStyleUrl = process.env.NEXT_PUBLIC_MAP_STYLE_URL || "https://tiles.openfreemap.org/styles/liberty"
/** Used at night in Kigali and when the app is in dark mode. */
export const mapStyleDarkUrl = process.env.NEXT_PUBLIC_MAP_STYLE_DARK_URL || "https://tiles.openfreemap.org/styles/dark"

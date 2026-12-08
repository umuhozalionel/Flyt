// Step 18: a random id for this browser, kept in localStorage. Failed sign-ins lock a login on one device (and, with
// Supabase, one network address) only, so typing wrong passwords elsewhere can't keep the real person out.
// It is not a secret and identifies nobody: it is made here, at random, the first time it is needed.
const KEY = "flyt-device-id"
let override: string | undefined
let memory: string | undefined

const fresh = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`

/** This browser's device id (letters, digits and dashes, at most 64). */
export function deviceId(): string {
  if (override) return override
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      let id = window.localStorage.getItem(KEY)
      if (!id || !/^[A-Za-z0-9-]{8,64}$/.test(id)) {
        id = fresh()
        window.localStorage.setItem(KEY, id)
      }
      return id
    }
  } catch {
    // Storage blocked (private mode): fall back to an id for this page only.
  }
  return (memory ??= fresh())
}

/** Tests: act as another device. Pass nothing to go back. */
export function __useDeviceId(id?: string) {
  override = id
}

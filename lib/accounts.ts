// Step 17: Ops > Accounts. Shared rules for both data sources (Postgres has the same: 20261208001100_ops_accounts.sql).

export type AccountKind = "customer" | "driver" | "staff"

/** What Ops controls on a login. Kept on every customer, driver and team row of that login. */
export interface LoginControls {
  /** Access switched off by a platform admin: no sign-in, no role, every session ended. */
  accessOffAt?: string
  accessOffReason?: string
  /** A temporary password was given: it must be changed at the next sign-in. */
  mustChangePassword?: boolean
  /** The temporary password stops working after this time (24 hours). */
  tempPasswordUntil?: string
}

/** One row of Ops > Accounts. Never a password. */
export interface LoginAccount extends LoginControls {
  kind: AccountKind
  id: string
  name: string
  email?: string
  phone?: string
  /** The driver's firm, or the team member's role. */
  detail?: string
  /** False until the person signed up, or used their first code. */
  hasLogin: boolean
  lastSignInAt?: string
  archivedAt?: string
}

export const TEMP_PASSWORD_LENGTH = 12
export const TEMP_PASSWORD_HOURS = 24
/** No look-alike characters (0/O, 1/l/I), so a password read out on the phone is typed right. */
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789"

/** 12 random characters from a cryptographic source (local data; Postgres makes its own). */
export function makeTempPassword(random: (bytes: Uint8Array) => Uint8Array = (bytes) => crypto.getRandomValues(bytes)) {
  const bytes = random(new Uint8Array(TEMP_PASSWORD_LENGTH))
  return Array.from(bytes, (byte) => LETTERS[byte % LETTERS.length]).join("")
}

/** Every Ops action on a login needs a reason (kept in the audit log). */
export function accountReason(reason: string) {
  const text = (reason ?? "").trim().slice(0, 300)
  if (!text) throw new Error("Give a reason")
  return text
}

/** Sign-in found a temporary password: the person chooses their own before anything else. */
export class MustChangePasswordError extends Error {
  constructor() {
    super("Choose a new password to finish signing in")
    this.name = "MustChangePasswordError"
  }
}

export const ACCESS_OFF = "This account is switched off. Contact Flyt support"
export const TEMP_EXPIRED = 'This temporary password has expired. Ask Flyt for a new one, or use "First time or forgot password"'

/** The state shown in the list. */
export function accountState(row: Pick<LoginAccount, "hasLogin" | "accessOffAt" | "mustChangePassword" | "tempPasswordUntil">, now = Date.now()) {
  if (row.accessOffAt) return "off" as const
  if (row.mustChangePassword) return row.tempPasswordUntil && Date.parse(row.tempPasswordUntil) < now ? ("tempExpired" as const) : ("tempPassword" as const)
  return row.hasLogin ? ("on" as const) : ("noLogin" as const)
}

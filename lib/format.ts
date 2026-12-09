import { KIGALI_TZ } from "./time"

export function formatMoney(amount: number) {
  return `Rwf ${Math.round(amount).toLocaleString("en-US")}`
}

/** A difference in Rwf with its sign, e.g. "+ Rwf 500" or "− Rwf 1,200". */
export function formatMoneyChange(amount: number) {
  return `${amount > 0 ? "+ " : amount < 0 ? "− " : ""}${formatMoney(Math.abs(amount))}`
}

/**
 * Normalise a Rwandan mobile number to "+2507XXXXXXXX" (how it is stored, Step 11).
 * Accepts "0788 123 456", "788123456", "250788123456" and "+250 788 123 456".
 * Returns undefined when it is not a valid Rwandan mobile number.
 */
export function normalizePhone(input: string) {
  let digits = (input ?? "").replace(/\D/g, "")
  if (digits.startsWith("250")) digits = digits.slice(3)
  if (digits.startsWith("0")) digits = digits.slice(1)
  if (!/^7[2389]\d{7}$/.test(digits)) return undefined
  return `+250${digits}`
}

/** For reading on screen: "+250 788 123 456". */
export function formatPhone(phone: string) {
  const normal = normalizePhone(phone)
  return normal ? `+250 ${normal.slice(4, 7)} ${normal.slice(7, 10)} ${normal.slice(10)}` : phone
}

/** True when the text is an email (has an @), false when it should be read as a phone number. */
export const isEmailLogin = (login: string) => login.includes("@")

export function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join("").toUpperCase()
}

export function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: KIGALI_TZ, dateStyle: "medium", timeStyle: "short" }).format(new Date(value))
}

export function formatDay(value: string) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: KIGALI_TZ, day: "numeric", month: "short" }).format(new Date(value))
}

export function formatTime(value: string) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: KIGALI_TZ, hour: "2-digit", minute: "2-digit" }).format(new Date(value))
}

/** "2026-12" -> "December 2026". */
export function formatMonth(period: string) {
  const [year, month] = period.split("-").map(Number)
  if (!year || !month) return period
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(Date.UTC(year, month - 1, 15)))
}

/** A calendar day "2028-03-13" -> "13 Mar 2028". */
export function formatCalendarDay(day: string) {
  const [year, month, date] = day.slice(0, 10).split("-").map(Number)
  if (!year || !month || !date) return day
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(new Date(Date.UTC(year, month - 1, date)))
}

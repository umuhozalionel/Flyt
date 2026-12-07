"use client"

import { useSyncExternalStore } from "react"

// A platform admin's read-only look at one company's dashboard ("View dashboard" in Ops > Companies).
// Kept for this browser tab only, so it ends with the tab and never leaks into another session.

const KEY = "flyt-company-view"
const EVENT = "flyt-company-view-change"

function read() {
  try {
    return window.sessionStorage.getItem(KEY) ?? ""
  } catch {
    return ""
  }
}

function write(companyId: string | undefined) {
  try {
    if (companyId) window.sessionStorage.setItem(KEY, companyId)
    else window.sessionStorage.removeItem(KEY)
  } catch {
    // Storage blocked: the view lasts until the page reloads.
  }
  window.dispatchEvent(new Event(EVENT))
}

export const startCompanyView = (companyId: string) => write(companyId)
export const endCompanyView = () => write(undefined)

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange)
  return () => window.removeEventListener(EVENT, onChange)
}

/** The company a platform admin is viewing in this tab, or "" (none). */
export function useCompanyView() {
  return useSyncExternalStore(subscribe, read, () => "")
}

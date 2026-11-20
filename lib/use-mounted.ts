"use client"

import { useSyncExternalStore } from "react"

const noop = () => () => undefined

/**
 * False on the server and during hydration, true once the page runs in the browser. Use it for anything that reads
 * browser-only values (localStorage, window, the clock), so the first browser render matches the server's HTML.
 */
export function useMounted() {
  return useSyncExternalStore(
    noop,
    () => true,
    () => false,
  )
}

"use client"

import { useEffect, useRef } from "react"

/** Keeps the current tab of a sideways-scrolling nav bar in view on phones. */
export function useActiveTabInView<T extends HTMLElement>(key: string) {
  const ref = useRef<T>(null)
  useEffect(() => {
    const nav = ref.current
    const link = nav?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!nav || !link || nav.scrollWidth <= nav.clientWidth) return
    nav.scrollLeft = link.offsetLeft - (nav.clientWidth - link.offsetWidth) / 2
  }, [key])
  return ref
}

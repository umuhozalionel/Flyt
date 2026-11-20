"use client"

import { X } from "lucide-react"
import { motion } from "motion/react"
import { useEffect, useId, useRef, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { cn } from "@/lib/utils"

/**
 * Modal dialog. Escape or the close button closes it; focus moves into it when it opens, Tab stays inside it,
 * and focus goes back to where it was when it closes.
 * Drawn in document.body so a moving parent (a map sheet, a screen transition) cannot clip or cover it.
 */
export function Dialog({ title, description, onClose, children, closeLabel, wide = false }: { title: string; description?: string; onClose: () => void; children: ReactNode; closeLabel: string; wide?: boolean }) {
  const titleId = useId()
  const panel = useRef<HTMLElement>(null)
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  }, [onClose])
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current()
      if (event.key !== "Tab" || !panel.current) return
      const items = [...panel.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])")]
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener("keydown", onKey)
    panel.current?.querySelector<HTMLElement>("input, select, textarea, button:not([data-close])")?.focus()
    return () => {
      window.removeEventListener("keydown", onKey)
      if (before?.isConnected) before.focus()
    }
  }, [])
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 animate-in fade-in duration-150 motion-reduce:animate-none sm:items-center" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <motion.section initial={{ opacity: 0, y: 24, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: "spring", stiffness: 420, damping: 34 }} ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} className={cn("max-h-[92vh] w-full overflow-y-auto rounded-3xl bg-background p-5 shadow-2xl", wide ? "max-w-2xl" : "max-w-md")}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id={titleId} className="text-xl font-semibold">
              {title}
            </h2>
            {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
          </div>
          <button data-close onClick={onClose} aria-label={closeLabel} className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary">
            <X className="size-5" />
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </motion.section>
    </div>,
    document.body,
  )
}

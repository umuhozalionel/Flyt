"use client"

import { useEffect, useRef, type ComponentProps } from "react"
import { cn } from "@/lib/utils"

/** Each cell gets its column's heading as data-label, so phones can show every row as a card (label: value). */
function labelCells(table: HTMLTableElement) {
  const labels = Array.from(table.tHead?.rows[0]?.cells ?? []).map((cell) => {
    const copy = cell.cloneNode(true) as HTMLElement
    copy.querySelectorAll(".sr-only, input, svg").forEach((node) => node.remove())
    return (copy.textContent ?? "").replace(/\s+/g, " ").trim()
  })
  for (const body of Array.from(table.tBodies)) {
    for (const row of Array.from(body.rows)) {
      let column = 0
      for (const cell of Array.from(row.cells)) {
        const label = cell.colSpan > 1 ? "" : (labels[column] ?? "")
        if (cell.getAttribute("data-label") !== label) cell.setAttribute("data-label", label)
        column += cell.colSpan
      }
    }
  }
}

export function Table({ className, ...props }: ComponentProps<"table">) {
  const ref = useRef<HTMLTableElement>(null)
  useEffect(() => {
    const table = ref.current
    if (!table) return
    labelCells(table)
    const observer = new MutationObserver(() => labelCells(table))
    observer.observe(table, { childList: true, subtree: true, characterData: true })
    return () => observer.disconnect()
  }, [])
  return (
    <div className="relative w-full overflow-x-auto rounded-2xl border bg-card">
      <table ref={ref} className={cn("flyt-table w-full min-w-[640px] border-collapse text-sm", className)} {...props} />
    </div>
  )
}
export const THead = (props: ComponentProps<"thead">) => <thead className="bg-secondary/60 text-left text-xs uppercase tracking-wide text-muted-foreground" {...props} />
export const TBody = (props: ComponentProps<"tbody">) => <tbody className="divide-y" {...props} />
export const Th = ({ className, ...props }: ComponentProps<"th">) => <th scope="col" className={cn("px-3 py-2.5 font-semibold", className)} {...props} />
export const Td = ({ className, ...props }: ComponentProps<"td">) => <td className={cn("px-3 py-2.5 align-middle", className)} {...props} />
export const Tr = ({ className, ...props }: ComponentProps<"tr">) => <tr className={cn("transition hover:bg-secondary/40", className)} {...props} />

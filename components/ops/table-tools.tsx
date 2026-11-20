"use client"

import { ArrowDown, ArrowUp, ArrowUpDown, Bookmark, ChevronLeft, ChevronRight, X } from "lucide-react"
import { useMemo, useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Input, Select } from "@/components/ui/input"
import { Th } from "@/components/ui/table"
import { useT } from "@/lib/i18n"
import { useStored } from "@/lib/use-stored"

// Ops tables (Phase 11): sort by a column, pages of 25, saved filters (per browser), and bulk actions on ticked rows.

export type SortValue = string | number | undefined
export type SortDir = "asc" | "desc"

export function sortRows<T>(rows: T[], value: ((row: T) => SortValue) | undefined, dir: SortDir): T[] {
  if (!value) return rows
  const sign = dir === "asc" ? 1 : -1
  return [...rows].sort((a, b) => {
    const x = value(a)
    const y = value(b)
    if (x === y) return 0
    if (x === undefined) return 1
    if (y === undefined) return -1
    return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * sign
  })
}

export const PAGE_SIZE = 25

interface TableOptions<T, F extends Record<string, string>> {
  /** Names the saved filters in this browser, e.g. "trips". */
  id: string
  getId: (row: T) => string
  sorters: Record<string, (row: T) => SortValue>
  defaultSort?: { column: string; dir: SortDir }
  defaultFilters: F
}

/** Table state: filters (with saved sets), sort, page and ticked rows. Call view(rows) with the filtered rows. */
export function useTable<T, F extends Record<string, string>>(options: TableOptions<T, F>) {
  const [filters, setFilters] = useState<F>(options.defaultFilters)
  const [sort, setSort] = useState(options.defaultSort)
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [savedText, setSavedText] = useStored<string>(`flyt-ops-filters:${options.id}`, "{}")
  const saved = useMemo(() => {
    try {
      return JSON.parse(savedText) as Record<string, F>
    } catch {
      return {}
    }
  }, [savedText])

  const setFilter = (key: keyof F) => (event: { target: { value: string } }) => {
    setFilters((current) => ({ ...current, [key]: event.target.value }))
    setPage(0)
  }

  function view(rows: T[]) {
    const sorted = sortRows(rows, sort ? options.sorters[sort.column] : undefined, sort?.dir ?? "asc")
    const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE))
    const current = Math.min(page, pageCount - 1)
    const pageRows = sorted.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE)
    const ids = new Set(rows.map(options.getId))
    const picked = sorted.filter((row) => selected.has(options.getId(row)))
    return { sorted, pageRows, page: current, pageCount, total: rows.length, picked, visibleIds: ids }
  }

  return {
    filters,
    setFilter,
    setFilters: (next: F) => {
      setFilters(next)
      setPage(0)
    },
    resetFilters: () => {
      setFilters(options.defaultFilters)
      setPage(0)
    },
    filtersOn: Object.keys(options.defaultFilters).some((key) => filters[key] !== options.defaultFilters[key]),
    sort,
    toggleSort: (column: string) => setSort((current) => (current?.column === column ? (current.dir === "asc" ? { column, dir: "desc" } : undefined) : { column, dir: "asc" })),
    setPage,
    view,
    selected,
    toggle: (id: string) =>
      setSelected((current) => {
        const next = new Set(current)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      }),
    setMany: (ids: string[], on: boolean) =>
      setSelected((current) => {
        const next = new Set(current)
        for (const id of ids) {
          if (on) next.add(id)
          else next.delete(id)
        }
        return next
      }),
    clearSelection: () => setSelected(new Set()),
    saved,
    saveFilters: (name: string) => setSavedText(JSON.stringify({ ...saved, [name]: filters })),
    deleteSaved: (name: string) => {
      const next = { ...saved }
      delete next[name]
      setSavedText(JSON.stringify(next))
    },
  }
}

export type TableState = Pick<ReturnType<typeof useTable>, "sort" | "toggleSort">

/** A column header that sorts: once ascending, again descending, a third time back to the default order. */
export function SortTh({ table, column, children, className = "" }: { table: TableState; column: string; children: ReactNode; className?: string }) {
  const t = useT()
  const active = table.sort?.column === column ? table.sort.dir : undefined
  const Icon = active === "asc" ? ArrowUp : active === "desc" ? ArrowDown : ArrowUpDown
  return (
    <Th className={className} aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : "none"}>
      <button type="button" className={`inline-flex min-h-11 items-center gap-1 uppercase tracking-wide ${className.includes("text-right") ? "flex-row-reverse" : ""}`} onClick={() => table.toggleSort(column)} aria-label={t("table.sortBy", { column: String(children) })}>
        {children}
        <Icon className={`size-3.5 ${active ? "text-foreground" : "opacity-50"}`} aria-hidden />
      </button>
    </Th>
  )
}

/** The tick box for one row (stops the click from opening the row). */
export function SelectCell({ checked, label, onChange }: { checked: boolean; label: string; onChange: () => void }) {
  return (
    <td className="w-11 px-0 align-middle" onClick={(event) => event.stopPropagation()}>
      <label className="grid min-h-11 min-w-11 cursor-pointer place-items-center">
        <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={checked} onChange={onChange} aria-label={label} />
      </label>
    </td>
  )
}

/** The header tick box: ticks or clears every row on this page. */
export function SelectAllTh({ ids, selected, onChange }: { ids: string[]; selected: Set<string>; onChange: (ids: string[], on: boolean) => void }) {
  const t = useT()
  const all = ids.length > 0 && ids.every((id) => selected.has(id))
  return (
    <th scope="col" className="w-11 px-0">
      <label className="grid min-h-11 min-w-11 cursor-pointer place-items-center">
        <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={all} onChange={() => onChange(ids, !all)} aria-label={t("table.selectPage")} />
      </label>
    </th>
  )
}

/** Shown while rows are ticked: how many, the actions, and Clear. */
export function BulkBar({ count, onClear, children }: { count: number; onClear: () => void; children: ReactNode }) {
  const t = useT()
  if (!count) return null
  return (
    <div role="region" aria-label={t("table.bulk")} className="sticky bottom-3 z-10 mt-3 flex flex-wrap items-center gap-2 rounded-2xl border bg-card p-2 pl-4 shadow-lg">
      <span className="mr-auto text-sm font-semibold">{t("table.selected", { count })}</span>
      {children}
      <Button variant="ghost" className="min-h-11" onClick={onClear}>
        <X className="size-4" aria-hidden /> {t("table.clear")}
      </Button>
    </div>
  )
}

/** "1–25 of 80" and previous / next page. */
export function Pager({ page, pageCount, total, onPage }: { page: number; pageCount: number; total: number; onPage: (page: number) => void }) {
  const t = useT()
  if (total === 0) return null
  const from = page * PAGE_SIZE + 1
  const to = Math.min(total, (page + 1) * PAGE_SIZE)
  return (
    <nav aria-label={t("table.pages")} className="mt-3 flex items-center justify-between gap-2 text-sm text-muted-foreground">
      <span>{t("table.range", { from, to, total })}</span>
      {pageCount > 1 && (
        <span className="flex items-center gap-1">
          <Button variant="outline" size="icon" className="size-11" disabled={page === 0} onClick={() => onPage(page - 1)} aria-label={t("table.previous")}>
            <ChevronLeft className="size-4" aria-hidden />
          </Button>
          <span className="px-2 tabular-nums">{t("table.pageOf", { page: page + 1, pages: pageCount })}</span>
          <Button variant="outline" size="icon" className="size-11" disabled={page >= pageCount - 1} onClick={() => onPage(page + 1)} aria-label={t("table.next")}>
            <ChevronRight className="size-4" aria-hidden />
          </Button>
        </span>
      )}
    </nav>
  )
}

/** Saved filters: pick one, save the current filters under a name, or delete the picked one. Kept in this browser. */
export function SavedFilters<F extends Record<string, string>>({ table }: { table: { saved: Record<string, F>; filtersOn: boolean; filters: F; setFilters: (next: F) => void; saveFilters: (name: string) => void; deleteSaved: (name: string) => void; resetFilters: () => void } }) {
  const t = useT()
  const [picked, setPicked] = useState("")
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState("")
  const names = Object.keys(table.saved).sort()
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <Bookmark className="size-4 text-muted-foreground" aria-hidden />
      <Select
        aria-label={t("table.savedFilters")}
        className="w-auto min-w-40"
        value={picked}
        onChange={(event) => {
          const name = event.target.value
          setPicked(name)
          if (name && table.saved[name]) table.setFilters(table.saved[name])
        }}
      >
        <option value="">{t("table.savedFilters")}</option>
        {names.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </Select>
      {table.filtersOn && !naming && (
        <Button variant="outline" className="min-h-11" onClick={() => setNaming(true)}>
          {t("table.save")}
        </Button>
      )}
      {naming && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            const clean = name.trim().slice(0, 40)
            if (!clean) return
            table.saveFilters(clean)
            setPicked(clean)
            setName("")
            setNaming(false)
          }}
        >
          <Input aria-label={t("table.saveAsPrompt")} placeholder={t("table.saveAsPrompt")} className="w-48" maxLength={40} value={name} autoFocus onChange={(event) => setName(event.target.value)} onKeyDown={(event) => event.key === "Escape" && setNaming(false)} />
          <Button type="submit" className="min-h-11" disabled={!name.trim()}>
            {t("table.save")}
          </Button>
          <Button type="button" variant="ghost" className="min-h-11" onClick={() => setNaming(false)}>
            {t("table.cancelSave")}
          </Button>
        </form>
      )}
      {picked && (
        <Button
          variant="ghost"
          className="min-h-11"
          onClick={() => {
            table.deleteSaved(picked)
            setPicked("")
          }}
        >
          {t("table.deleteSaved")}
        </Button>
      )}
      {table.filtersOn && (
        <Button
          variant="ghost"
          className="min-h-11"
          onClick={() => {
            table.resetFilters()
            setPicked("")
          }}
        >
          {t("table.reset")}
        </Button>
      )}
    </div>
  )
}

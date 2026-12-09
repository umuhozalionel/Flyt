"use client"

import { CalendarDays } from "lucide-react"
import { useRef, useState } from "react"
import { dayText, parseDayText } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Input, Select } from "./input"

type Change = (event: { target: { value: string } }) => void

type DayProps = { id?: string; value: string; onChange: Change; min?: string; max?: string; required?: boolean; className?: string; "aria-invalid"?: boolean; "aria-label"?: string }

/** A day typed or picked as dd/mm/yyyy; the value given and returned stays "yyyy-mm-dd". */
export function DayInput({ id, value, onChange, min, max, required, className, ...aria }: DayProps) {
  const picker = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(dayText(value))
  const [shownFor, setShownFor] = useState(value)
  // A new value from outside (a reset, the picker) replaces what is typed.
  if (shownFor !== value) {
    setShownFor(value)
    if (parseDayText(text) !== value) setText(dayText(value))
  }
  const parsed = parseDayText(text)
  const outside = !!parsed && ((!!min && parsed < min) || (!!max && parsed > max))
  const invalid = (text.trim() !== "" && (!parsed || outside)) || aria["aria-invalid"]

  function type(next: string) {
    setText(next)
    const day = parseDayText(next)
    if (next.trim() === "") onChange({ target: { value: "" } })
    else if (day && !((min && day < min) || (max && day > max))) onChange({ target: { value: day } })
  }

  return (
    <span className={cn("relative block", className)}>
      <Input id={id} inputMode="numeric" autoComplete="off" placeholder="dd/mm/yyyy" required={required} value={text} onChange={(event) => type(event.target.value)} aria-invalid={invalid || undefined} aria-label={aria["aria-label"]} className="pr-12" />
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        className="absolute inset-y-0 right-0 grid w-11 place-items-center text-muted-foreground hover:text-foreground"
        onClick={() => {
          try {
            picker.current?.showPicker()
          } catch {
            picker.current?.focus()
          }
        }}
      >
        <CalendarDays className="size-4" />
      </button>
      <input ref={picker} type="date" tabIndex={-1} aria-hidden className="pointer-events-none absolute bottom-0 right-0 size-0 opacity-0" value={parsed ?? value} min={min} max={max} onChange={(event) => type(dayText(event.target.value))} />
    </span>
  )
}

/** Day (dd/mm/yyyy) and time (24 hours); the value given and returned stays "yyyy-mm-ddThh:mm". */
export function DayTimeInput({ id, value, onChange, required, className, label }: { id?: string; value: string; onChange: Change; required?: boolean; className?: string; label?: string }) {
  const [day = "", time = ""] = value.split("T")
  const join = (nextDay: string, nextTime: string) => onChange({ target: { value: nextDay ? `${nextDay}T${(nextTime || "08:00").slice(0, 5)}` : "" } })
  return (
    <span className={cn("grid grid-cols-[minmax(0,1fr)_7.5rem] gap-2", className)}>
      <DayInput id={id} value={day} required={required} aria-label={label} onChange={(event) => join(event.target.value, time)} />
      <Input type="time" required={required} aria-label={label} value={time.slice(0, 5)} onChange={(event) => join(day, event.target.value)} />
    </span>
  )
}

/** A month as "December 2026" in a list (newest first); the value stays "yyyy-mm". */
export function MonthInput({ id, value, onChange, max, count = 24, required }: { id?: string; value: string; onChange: Change; max: string; count?: number; required?: boolean }) {
  const [year, month] = max.split("-").map(Number)
  const months = Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1 - index, 15))
    const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`
    return { key, label: new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long", year: "numeric" }).format(date) }
  })
  return (
    <Select id={id} required={required} value={value} onChange={onChange}>
      {months.map((item) => (
        <option key={item.key} value={item.key}>
          {item.label}
        </option>
      ))}
    </Select>
  )
}

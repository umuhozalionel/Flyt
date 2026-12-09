"use client"

import { Award, FileText, Home, ListChecks, Menu, UserRound, Wallet, X } from "lucide-react"
import { useState } from "react"
import { useT, type TranslationKey } from "@/lib/i18n"
import type { DriverTab } from "./driver-app"

type Item = readonly [DriverTab, typeof Home, TranslationKey]

/** The four pages drivers use most stay in the bar; the rest open from "More" in one tap. */
const main: Item[] = [
  ["home", Home, "driver.nav.home"],
  ["trips", ListChecks, "driver.nav.trips"],
  ["earnings", Wallet, "driver.nav.earnings"],
  ["documents", FileText, "driver.nav.documents"],
]
const more: Item[] = [
  ["record", Award, "driver.nav.record"],
  ["profile", UserRound, "driver.nav.profile"],
]

export function DriverNav({ tab, onTab }: { tab: DriverTab; onTab: (tab: DriverTab) => void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const inMore = more.some(([id]) => id === tab)
  const go = (id: DriverTab) => {
    setOpen(false)
    onTab(id)
  }
  const tabButton = ([id, Icon, label]: Item) => (
    <button key={id} onClick={() => go(id)} aria-current={tab === id ? "page" : undefined} className={`flex min-h-14 min-w-16 flex-1 flex-col items-center justify-center gap-1 text-xs ${tab === id ? "font-semibold text-foreground" : "text-muted-foreground"}`}>
      <span className={`grid h-8 w-12 place-items-center rounded-full ${tab === id ? "bg-primary text-on-primary" : ""}`}>
        <Icon className="size-6" aria-hidden />
      </span>
      {t(label)}
    </button>
  )
  return (
    <>
      {open && <button aria-hidden tabIndex={-1} className="fixed inset-0 z-20 cursor-default bg-ink/20" onClick={() => setOpen(false)} />}
      <nav className="fixed bottom-0 left-1/2 z-30 w-full max-w-[430px] -translate-x-1/2 border-t bg-background/95 px-2 pb-[max(env(safe-area-inset-bottom),8px)] pt-2 backdrop-blur" aria-label={t("driver.nav.label")}>
        {open && (
          <ul id="driver-more" aria-label={t("driver.nav.moreLabel")} className="mb-2 flex flex-col gap-1 rounded-2xl border bg-card p-2 shadow-sm">
            {more.map(([id, Icon, label]) => (
              <li key={id}>
                <button onClick={() => go(id)} aria-current={tab === id ? "page" : undefined} className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium ${tab === id ? "bg-primary-soft" : "hover:bg-secondary"}`}>
                  <Icon className="size-5" aria-hidden /> {t(label)}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-center justify-around">
          {main.map(tabButton)}
          <button onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-controls="driver-more" className={`flex min-h-14 min-w-16 flex-1 flex-col items-center justify-center gap-1 text-xs ${inMore ? "font-semibold text-foreground" : "text-muted-foreground"}`}>
            <span className={`grid h-8 w-12 place-items-center rounded-full ${inMore && !open ? "bg-primary text-on-primary" : open ? "bg-secondary" : ""}`}>
              {open ? <X className="size-6" aria-hidden /> : <Menu className="size-6" aria-hidden />}
            </span>
            {t("driver.nav.more")}
          </button>
        </div>
      </nav>
    </>
  )
}

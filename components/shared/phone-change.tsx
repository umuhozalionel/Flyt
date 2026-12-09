"use client"

import { Phone } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Field, Input } from "@/components/ui/input"
import * as api from "@/lib/api"
import { formatDay, formatPhone } from "@/lib/format"
import { useT } from "@/lib/i18n"

/** "Phone not verified" (or verified, with the date): shown in Ops next to a customer's, driver's or team member's phone. */
export function PhoneVerifiedBadge({ verified, at }: { verified?: boolean; at?: string }) {
  const t = useT()
  if (verified) return <span className="inline-flex rounded-full bg-secondary px-2 py-0.5 text-[11px] font-semibold text-success-foreground">{t("phone.verified", { date: at ? formatDay(at) : "" })}</span>
  return <span className="inline-flex whitespace-nowrap rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-semibold text-warning-foreground">{t("phone.notVerified")}</span>
}

/**
 * Step 11: the signed-in person changes their phone number (customer Account, driver Profile). It must be a free
 * Rwandan mobile number; the change is logged, and the number then counts as not verified.
 */
export function PhoneChangeCard({ app, id, phone, toast }: { app: "customer" | "driver" | "staff"; id: string; phone: string; toast: (message: string) => void }) {
  const t = useT()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState("")
  const [busy, setBusy] = useState(false)
  return (
    <section className="mt-3 rounded-2xl border bg-card p-4 text-sm">
      <div className="flex items-center gap-3">
        <Phone className="size-4 text-muted-foreground" aria-hidden />
        <span className="flex-1">
          <span className="block font-semibold">{t("phone.title")}</span>
          <span className="text-muted-foreground">{formatPhone(phone)}</span>
        </span>
        <Button
          variant="ghost"
          className="min-h-11"
          onClick={() => {
            setValue(formatPhone(phone))
            setEditing((open) => !open)
          }}
        >
          {t("phone.change")}
        </Button>
      </div>
      {editing && (
        <form
          className="mt-3 flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            setBusy(true)
            api
              .changeMyPhone(app, id, value)
              .then(() => {
                toast(t("phone.saved"))
                setEditing(false)
              })
              .catch((error: unknown) => toast(error instanceof Error ? error.message : String(error)))
              .finally(() => setBusy(false))
          }}
        >
          <Field id={`${app}-phone-change`} label={t("phone.title")} hint={t("phone.hint")}>
            <Input id={`${app}-phone-change`} type="tel" inputMode="tel" autoComplete="tel" required placeholder="0788 123 456" value={value} onChange={(event) => setValue(event.target.value)} />
          </Field>
          <Button type="submit" className="min-h-11" disabled={busy}>
            {t("phone.save")}
          </Button>
        </form>
      )}
    </section>
  )
}

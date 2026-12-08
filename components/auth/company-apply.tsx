"use client"

import { CheckCircle2 } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Field, Input } from "@/components/ui/input"
import * as api from "@/lib/api"
import { useT } from "@/lib/i18n"
import { AuthLink, AuthPage, ConsentBox, useAuthAction } from "./auth-parts"

/**
 * Step 10: a company asks to use Flyt for its staff. A platform admin approves or rejects it; on approval the contact
 * becomes the company admin and signs in at the staff sign-in with "First time or forgot password?".
 */
export function CompanyApply() {
  const t = useT()
  return (
    <AuthPage title={t("apply.title")} detail={t("apply.detail")} footer={<AuthLink text={t("apply.already")} href="/staff/sign-in" label={t("auth.signIn")} />}>
      {(toast) => <ApplyForm toast={toast} />}
    </AuthPage>
  )
}

function ApplyForm({ toast }: { toast: (message: string) => void }) {
  const t = useT()
  const [form, setForm] = useState({ name: "", tin: "", contactName: "", contactEmail: "", phone: "", staffCount: "" })
  const [consent, setConsent] = useState(false)
  const [sent, setSent] = useState(false)
  const { busy, run } = useAuthAction(toast)
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => setForm((current) => ({ ...current, [key]: event.target.value }))
  if (sent)
    return (
      <div className="mt-5 rounded-2xl bg-secondary p-4 text-sm" role="status">
        <CheckCircle2 className="mb-2 size-6 text-success" />
        <p className="font-semibold">{t("apply.sentTitle")}</p>
        <p className="mt-1 text-muted-foreground">{t("apply.sentDetail", { email: form.contactEmail.trim() })}</p>
      </div>
    )
  return (
    <form
      className="mt-5 flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        void run(async () => {
          await api.applyCompany({ ...form, staffCount: Number(form.staffCount), consent })
          setSent(true)
        })
      }}
    >
      <Field id="apply-name" label={t("apply.name")}>
        <Input id="apply-name" autoComplete="organization" required maxLength={120} value={form.name} onChange={set("name")} />
      </Field>
      <Field id="apply-tin" label={t("apply.tin")} hint={t("apply.tinHint")}>
        <Input id="apply-tin" inputMode="numeric" required pattern="\d{9}" maxLength={9} value={form.tin} onChange={set("tin")} />
      </Field>
      <Field id="apply-contact" label={t("apply.contact")}>
        <Input id="apply-contact" autoComplete="name" required maxLength={120} value={form.contactName} onChange={set("contactName")} />
      </Field>
      <Field id="apply-email" label={t("apply.email")} hint={t("apply.emailHint")}>
        <Input id="apply-email" type="email" autoComplete="email" required value={form.contactEmail} onChange={set("contactEmail")} />
      </Field>
      <Field id="apply-phone" label={t("auth.phone")}>
        <Input id="apply-phone" type="tel" inputMode="tel" autoComplete="tel" required placeholder="0788 123 456" value={form.phone} onChange={set("phone")} />
      </Field>
      <Field id="apply-staff" label={t("apply.staff")}>
        <Input id="apply-staff" type="number" inputMode="numeric" min={1} required value={form.staffCount} onChange={set("staffCount")} />
      </Field>
      <ConsentBox checked={consent} onChange={setConsent} />
      <Button type="submit" className="min-h-12" disabled={busy}>
        {busy ? t("auth.creating") : t("apply.send")}
      </Button>
    </form>
  )
}

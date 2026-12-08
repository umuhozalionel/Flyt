"use client"

import { KeyRound, ShieldCheck } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Field, Input } from "@/components/ui/input"
import * as api from "@/lib/api"
import type { AdminPortal, MfaEnrolment } from "@/lib/api"
import { normalizePhone } from "@/lib/format"
import { useT } from "@/lib/i18n"

/**
 * Staff sign-in by phone and SMS code. Kept for later behind featureFlags.phoneSignIn (off): there is no SMS provider.
 */
export function StaffPhoneSignIn({ portal, toast, onSignedIn }: { portal: AdminPortal; toast: (message: string) => void; onSignedIn: () => void }) {
  const t = useT()
  const [phone, setPhone] = useState("")
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState(false)
  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    try {
      await action()
    } catch (error) {
      toast(error instanceof Error ? error.message : t("auth.failed"))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="mt-4 flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        void run(async () => {
          await api.signInAdmin({ phone, code, portal })
          onSignedIn()
        })
      }}
    >
      <Field id="admin-phone" label={t("rider.signin.phone")}>
        <Input id="admin-phone" type="tel" inputMode="tel" autoComplete="tel-national" required placeholder="0788 123 456" value={phone} onChange={(event) => setPhone(event.target.value)} />
      </Field>
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        disabled={busy}
        onClick={() =>
          void run(async () => {
            if (!normalizePhone(phone)) throw new Error(t("rider.signin.invalidPhone"))
            const result = await api.requestSignInCode(phone)
            toast(result.note ?? t("rider.signin.codeSent"))
          })
        }
      >
        {t("rider.signin.sendCode")}
      </Button>
      <Field id="admin-sms-code" label={t("rider.signin.code")}>
        <Input id="admin-sms-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
      </Field>
      <Button type="submit" className="min-h-11" disabled={busy || code.length !== 6}>
        {t("rider.signin.continue")}
      </Button>
    </form>
  )
}

/** Platform admins: link an authenticator app once (QR code), then enter its 6-digit code at each sign-in. */
export function AuthenticatorStep({ toast, onDone }: { toast: (message: string) => void; onDone: () => void }) {
  const t = useT()
  const [enrolment, setEnrolment] = useState<MfaEnrolment>()
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<"verify" | "setup">("verify")

  async function run(action: () => Promise<void>) {
    setBusy(true)
    try {
      await action()
    } catch (error) {
      toast(error instanceof Error ? error.message : t("auth.failed"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-2">
      <p className="flex items-start gap-2 rounded-2xl bg-secondary p-3 text-sm">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-foreground" aria-hidden /> {t("admin.mfa.why")}
      </p>
      {mode === "setup" && !enrolment && (
        <Button className="mt-4 min-h-11 w-full" disabled={busy} onClick={() => void run(async () => setEnrolment(await api.enrolAuthenticator()))}>
          <KeyRound className="size-4" aria-hidden /> {t("admin.mfa.start")}
        </Button>
      )}
      {enrolment && (
        <div className="mt-4 text-sm">
          <p>{t("admin.mfa.scan")}</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- a data URL from Supabase Auth, no image service */}
          <img src={enrolment.qrCode} alt={t("admin.mfa.qrAlt")} className="mx-auto mt-3 size-44 rounded-xl bg-white p-2" />
          <p className="mt-3 text-xs text-muted-foreground">{t("admin.mfa.typeInstead")}</p>
          <p className="mt-1 break-all rounded-lg bg-secondary p-2 font-mono text-xs">{enrolment.secret}</p>
        </div>
      )}
      {(mode === "verify" || enrolment) && (
        <form
          className="mt-4 flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            void run(async () => {
              await api.verifyAuthenticator(code, enrolment?.factorId)
              toast(t("admin.mfa.done"))
              onDone()
            })
          }}
        >
          <Field id="mfa-code" label={t("admin.mfa.code")}>
            <Input id="mfa-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
          </Field>
          <Button type="submit" className="min-h-11" disabled={busy || code.length !== 6}>
            {t("admin.mfa.verify")}
          </Button>
        </form>
      )}
      {mode === "verify" && (
        <button type="button" className="mt-4 min-h-11 text-sm font-semibold text-foreground underline underline-offset-4" onClick={() => setMode("setup")}>
          {t("admin.mfa.firstTime")}
        </button>
      )}
    </div>
  )
}

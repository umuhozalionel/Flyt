"use client"

import { KeyRound, Mail, ShieldCheck } from "lucide-react"
import { useState } from "react"
import { Logo } from "@/components/shared/logo"
import { Button } from "@/components/ui/button"
import { Field, Input } from "@/components/ui/input"
import * as api from "@/lib/api"
import type { AdminPortal, MfaEnrolment } from "@/lib/api"
import { normalizePhone } from "@/lib/format"
import { useT } from "@/lib/i18n"
import { DevSignIn } from "./dev-sign-in"

type Step = "email" | "code" | "mfa"

/**
 * Sign-in for Ops and the company portal with Supabase: an email code, then (platform admins only) a code from an
 * authenticator app. The person must be on the team list. Phone sign-in stays available for older team rows.
 */
export function AdminSignIn({ portal, onSignedIn, toast, needsMfa = false }: { portal: AdminPortal; onSignedIn: () => void; toast: (message: string) => void; needsMfa?: boolean }) {
  const t = useT()
  const [step, setStep] = useState<Step>(needsMfa ? "mfa" : "email")
  const [usePhone, setUsePhone] = useState(false)
  const [email, setEmail] = useState("")
  const [phone, setPhone] = useState("")
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState(false)

  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    try {
      await action()
    } catch (error) {
      toast(error instanceof Error ? error.message : t("rider.signin.failed"))
    } finally {
      setBusy(false)
    }
  }

  async function afterSignIn(session: { needsMfa: boolean }) {
    if (session.needsMfa) {
      setCode("")
      setStep("mfa")
      return
    }
    onSignedIn()
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-secondary/45 p-4">
      <div className="w-full max-w-sm rounded-3xl border bg-background p-6 shadow-sm">
        <Logo small />
        <h1 className="mt-4 text-xl font-semibold">{t(portal === "ops" ? "signin.admin.opsTitle" : "signin.admin.companyTitle")}</h1>
        {step === "mfa" ? (
          <AuthenticatorStep toast={toast} onDone={onSignedIn} />
        ) : usePhone ? (
          <PhoneSignIn portal={portal} phone={phone} setPhone={setPhone} busy={busy} run={run} toast={toast} onSignedIn={onSignedIn} />
        ) : (
          <>
            <p className="mt-1 text-sm text-muted-foreground">{t(step === "email" ? "admin.signin.emailDetail" : "admin.signin.codeDetail", { email: email.trim() })}</p>
            {step === "email" ? (
              <form
                className="mt-4 flex flex-col gap-3"
                onSubmit={(event) => {
                  event.preventDefault()
                  void run(async () => {
                    const result = await api.requestAdminCode(email)
                    toast(result.note ?? t("admin.signin.codeSent"))
                    setCode("")
                    setStep("code")
                  })
                }}
              >
                <Field id="admin-email" label={t("admin.signin.email")}>
                  <Input id="admin-email" type="email" inputMode="email" autoComplete="email" required placeholder="name@company.rw" value={email} onChange={(event) => setEmail(event.target.value)} />
                </Field>
                <Button type="submit" className="min-h-11" disabled={busy}>
                  <Mail className="size-4" aria-hidden /> {busy ? t("admin.signin.sending") : t("admin.signin.sendCode")}
                </Button>
              </form>
            ) : (
              <form
                className="mt-4 flex flex-col gap-3"
                onSubmit={(event) => {
                  event.preventDefault()
                  void run(async () => afterSignIn(await api.verifyAdminCode({ email, code, portal })))
                }}
              >
                <Field id="admin-code" label={t("admin.signin.code")}>
                  <Input id="admin-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
                </Field>
                <Button type="submit" className="min-h-11" disabled={busy || code.length !== 6}>
                  {t("rider.signin.continue")}
                </Button>
                <Button type="button" variant="ghost" className="min-h-11" onClick={() => setStep("email")}>
                  {t("admin.signin.otherEmail")}
                </Button>
              </form>
            )}
          </>
        )}
        {step !== "mfa" && (
          <button type="button" className="mt-4 min-h-11 text-sm font-semibold text-primary underline-offset-4 hover:underline" onClick={() => setUsePhone((value) => !value)}>
            {usePhone ? t("admin.signin.useEmail") : t("admin.signin.usePhone")}
          </button>
        )}
        <DevSignIn
          toast={toast}
          onSignedIn={async () => {
            const session = await api.getAdminSession(portal)
            if (!session.admins.length && !session.needsMfa) throw new Error(t("signin.admin.noAccess"))
            await afterSignIn(session)
          }}
        />
      </div>
    </main>
  )
}

/** Older team rows were added by phone: phone and SMS code (needs an SMS provider, or a local test code). */
function PhoneSignIn({ portal, phone, setPhone, busy, run, toast, onSignedIn }: { portal: AdminPortal; phone: string; setPhone: (value: string) => void; busy: boolean; run: (action: () => Promise<unknown>) => Promise<void>; toast: (message: string) => void; onSignedIn: () => void }) {
  const t = useT()
  const [code, setCode] = useState("")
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
function AuthenticatorStep({ toast, onDone }: { toast: (message: string) => void; onDone: () => void }) {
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
      toast(error instanceof Error ? error.message : t("rider.signin.failed"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-2">
      <p className="flex items-start gap-2 rounded-2xl bg-secondary p-3 text-sm">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /> {t("admin.mfa.why")}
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
        <button type="button" className="mt-4 min-h-11 text-sm font-semibold text-primary underline-offset-4 hover:underline" onClick={() => setMode("setup")}>
          {t("admin.mfa.firstTime")}
        </button>
      )}
    </div>
  )
}

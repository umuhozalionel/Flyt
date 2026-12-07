"use client"

import Link from "next/link"
import { Eye, EyeOff, KeyRound, Mail } from "lucide-react"
import { useState, type ReactNode } from "react"
import { Logo } from "@/components/shared/logo"
import { Toast, useToastMessage } from "@/components/shared/toast"
import { Button } from "@/components/ui/button"
import { Field, Input } from "@/components/ui/input"
import * as api from "@/lib/api"
import type { AuthPortal } from "@/lib/api"
import { useT } from "@/lib/i18n"

/** The page around every sign-in and sign-up form: logo, title, the form, and a toast for messages. */
export function AuthPage({ title, detail, children, footer }: { title: string; detail?: string; children: (toast: (message: string) => void) => ReactNode; footer?: ReactNode }) {
  const t = useT()
  const { message, toast, clear } = useToastMessage()
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-secondary/45 px-4 py-8">
      <div className="w-full max-w-sm rounded-3xl border bg-background p-6 shadow-sm">
        <Link href="/" aria-label={t("auth.home")} className="inline-flex">
          <Logo small />
        </Link>
        <h1 className="mt-5 text-xl font-semibold">{title}</h1>
        {detail && <p className="mt-1 text-sm text-muted-foreground">{detail}</p>}
        {children(toast)}
      </div>
      {footer && <div className="mt-5 flex w-full max-w-sm flex-col items-center gap-2 text-sm">{footer}</div>}
      {message && <Toast message={message} onClose={clear} />}
    </main>
  )
}

/** "New to Flyt? Create an account": a line under the card. */
export function AuthLink({ text, href, label }: { text?: string; href: string; label: string }) {
  return (
    <p className="text-muted-foreground">
      {text}{" "}
      <Link href={href} className="inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline">
        {label}
      </Link>
    </p>
  )
}

export function EmailField({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  const t = useT()
  return (
    <Field id={id} label={t("auth.email")}>
      <Input id={id} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required value={value} onChange={(event) => onChange(event.target.value)} />
    </Field>
  )
}

/** Password with a show/hide button. New passwords need at least 8 characters. */
export function PasswordField({ id, value, onChange, isNew = false, label }: { id: string; value: string; onChange: (value: string) => void; isNew?: boolean; label?: string }) {
  const t = useT()
  const [shown, setShown] = useState(false)
  return (
    <Field id={id} label={label ?? t("auth.password")} hint={isNew ? t("auth.passwordHint") : undefined}>
      <div className="relative">
        <Input id={id} type={shown ? "text" : "password"} autoComplete={isNew ? "new-password" : "current-password"} minLength={isNew ? 8 : undefined} required value={value} onChange={(event) => onChange(event.target.value)} className="pr-12" />
        <button type="button" onClick={() => setShown((value) => !value)} aria-label={t(shown ? "auth.hide" : "auth.show")} aria-pressed={shown} className="absolute inset-y-0 right-0 grid w-11 place-items-center text-muted-foreground hover:text-foreground">
          {shown ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
        </button>
      </div>
    </Field>
  )
}

export function ConsentBox({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  const t = useT()
  return (
    <label className="flex min-h-11 items-start gap-3 text-sm leading-5">
      <input type="checkbox" required checked={checked} onChange={(event) => onChange(event.target.checked)} className="mt-0.5 size-4 accent-primary" />
      <span>{t("auth.consent")}</span>
    </label>
  )
}

/** Runs a sign-in action with a busy state; errors go to the toast in plain words. */
export function useAuthAction(toast: (message: string) => void) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    try {
      await action()
    } catch (error) {
      toast(error instanceof Error && error.message ? error.message : t("auth.failed"))
    } finally {
      setBusy(false)
    }
  }
  return { busy, run }
}

/**
 * "First time or forgot password?": a 6-digit code by email, then a new password. The code proves the email, so this
 * is also how invited staff and drivers a firm added sign in the first time. onDone gets the email and new password.
 */
export function PasswordCodeForm({ portal, startEmail, toast, onDone, onCancel }: { portal: AuthPortal; startEmail: string; toast: (message: string) => void; onDone: (email: string, password: string) => Promise<void>; onCancel: () => void }) {
  const t = useT()
  const [email, setEmail] = useState(startEmail)
  const [sent, setSent] = useState(false)
  const [code, setCode] = useState("")
  const [password, setPassword] = useState("")
  const { busy, run } = useAuthAction(toast)
  return (
    <div className="mt-4">
      <h2 className="text-base font-semibold">{t("auth.reset.title")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{sent ? t("auth.reset.codeDetail", { email: email.trim() }) : t("auth.reset.detail")}</p>
      {!sent ? (
        <form
          className="mt-4 flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            void run(async () => {
              const result = await api.requestPasswordCode(email, portal)
              toast(result.note ?? t("auth.reset.codeSent"))
              setSent(true)
            })
          }}
        >
          <EmailField id={`${portal}-reset-email`} value={email} onChange={setEmail} />
          <Button type="submit" className="min-h-11" disabled={busy}>
            <Mail className="size-4" aria-hidden /> {busy ? t("auth.reset.sending") : t("auth.reset.sendCode")}
          </Button>
        </form>
      ) : (
        <form
          className="mt-4 flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (password.length < 8) return toast(t("auth.tooShort"))
            void run(async () => {
              await api.setPasswordWithCode({ email, code, password, portal })
              toast(t("auth.reset.done"))
              await onDone(email, password)
            })
          }}
        >
          <Field id={`${portal}-reset-code`} label={t("auth.reset.code")}>
            <Input id={`${portal}-reset-code`} inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} className="tracking-[.3em]" />
          </Field>
          <PasswordField id={`${portal}-reset-password`} value={password} onChange={setPassword} isNew label={t("auth.newPassword")} />
          <Button type="submit" className="min-h-11" disabled={busy || code.length !== 6}>
            <KeyRound className="size-4" aria-hidden /> {t("auth.reset.save")}
          </Button>
          <Button type="button" variant="ghost" className="min-h-11" onClick={() => setSent(false)}>
            {t("auth.reset.otherEmail")}
          </Button>
        </form>
      )}
      <button type="button" className="mt-3 min-h-11 text-sm font-semibold text-primary underline-offset-4 hover:underline" onClick={onCancel}>
        {t("auth.backToSignIn")}
      </button>
    </div>
  )
}

/** Email + password form with the "First time or forgot password?" switch. */
export function SignInForm({ portal, toast, onSignIn }: { portal: AuthPortal; toast: (message: string) => void; onSignIn: (email: string, password: string) => Promise<void> }) {
  const t = useT()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [resetting, setResetting] = useState(false)
  const { busy, run } = useAuthAction(toast)
  if (resetting) return <PasswordCodeForm portal={portal} startEmail={email} toast={toast} onCancel={() => setResetting(false)} onDone={(address, next) => onSignIn(address, next)} />
  return (
    <form
      className="mt-5 flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        void run(() => onSignIn(email, password))
      }}
    >
      <EmailField id={`${portal}-email`} value={email} onChange={setEmail} />
      <PasswordField id={`${portal}-password`} value={password} onChange={setPassword} />
      <Button type="submit" className="mt-1 min-h-12" disabled={busy}>
        {busy ? t("auth.signingIn") : t("auth.signIn")}
      </Button>
      <button type="button" className="min-h-11 self-start text-sm font-semibold text-primary underline-offset-4 hover:underline" onClick={() => setResetting(true)}>
        {t("auth.forgot")}
      </button>
    </form>
  )
}

/** After sign-up while "confirm your email" is on. */
export function CheckEmail({ email }: { email: string }) {
  const t = useT()
  return (
    <div className="mt-5 rounded-2xl bg-secondary p-4 text-sm">
      <p className="flex items-center gap-2 font-semibold">
        <Mail className="size-4 text-primary" aria-hidden /> {t("auth.checkEmail")}
      </p>
      <p className="mt-1 text-muted-foreground">{t("auth.checkEmailDetail", { email: email.trim() })}</p>
    </div>
  )
}

/** Only same-site paths are followed after sign-in. */
export function safeNext(next: string | null, fallback: string) {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : fallback
}

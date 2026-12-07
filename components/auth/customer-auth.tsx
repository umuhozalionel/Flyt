"use client"

import { useRouter, useSearchParams } from "next/navigation"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Field, Input } from "@/components/ui/input"
import * as api from "@/lib/api"
import type { Rider } from "@/lib/types"
import { useLanguage, useT } from "@/lib/i18n"
import { writeStored } from "@/lib/use-stored"
import { AuthLink, AuthPage, CheckEmail, ConsentBox, EmailField, PasswordField, SignInForm, safeNext, useAuthAction } from "./auth-parts"

/** Where the customer app keeps who is signed in on this device. */
export const CUSTOMER_KEY = "flyt-rider-id"

function useSignedIn() {
  const router = useRouter()
  const params = useSearchParams()
  const { setLanguage } = useLanguage()
  const t = useT()
  return (rider: Rider, toast: (message: string) => void) => {
    writeStored(CUSTOMER_KEY, rider.id)
    setLanguage(rider.language)
    toast(t("auth.welcome"))
    router.replace(safeNext(params.get("next"), "/rider"))
  }
}

const withNext = (path: string, next: string | null) => (next ? `${path}?next=${encodeURIComponent(next)}` : path)

export function CustomerSignIn() {
  const t = useT()
  const params = useSearchParams()
  const signedIn = useSignedIn()
  const next = params.get("next")
  const booking = !!next?.includes("resume=book")
  return (
    <AuthPage
      title={t("auth.customer.signInTitle")}
      detail={t(booking ? "auth.customer.toBook" : "auth.customer.signInDetail")}
      footer={
        <>
          <AuthLink text={t("auth.customer.noAccount")} href={withNext("/rider/sign-up", next)} label={t("auth.customer.createLink")} />
          <AuthLink href="/driver/sign-in" label={t("auth.customer.driverLink")} />
        </>
      }
    >
      {(toast) => <SignInForm portal="customer" toast={toast} onSignIn={async (email, password) => signedIn(await api.signInCustomer(email, password), toast)} />}
    </AuthPage>
  )
}

export function CustomerSignUp() {
  const t = useT()
  const params = useSearchParams()
  const signedIn = useSignedIn()
  const next = params.get("next")
  return (
    <AuthPage
      title={t("auth.customer.signUpTitle")}
      detail={t("auth.customer.signUpDetail")}
      footer={<AuthLink text={t("auth.customer.haveAccount")} href={withNext("/rider/sign-in", next)} label={t("auth.signIn")} />}
    >
      {(toast) => <CustomerSignUpForm toast={toast} onDone={(rider) => signedIn(rider, toast)} />}
    </AuthPage>
  )
}

function CustomerSignUpForm({ toast, onDone }: { toast: (message: string) => void; onDone: (rider: Rider) => void }) {
  const t = useT()
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [phone, setPhone] = useState("")
  const [password, setPassword] = useState("")
  const [consent, setConsent] = useState(false)
  const [checkEmail, setCheckEmail] = useState(false)
  const { busy, run } = useAuthAction(toast)
  if (checkEmail) return <CheckEmail email={email} />
  return (
    <form
      className="mt-5 flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (password.length < 8) return toast(t("auth.tooShort"))
        void run(async () => {
          const result = await api.signUpCustomer({ name, email, phone, password, consent })
          if (result.status === "check_email") setCheckEmail(true)
          else onDone(result.account)
        })
      }}
    >
      <Field id="customer-name" label={t("auth.name")}>
        <Input id="customer-name" autoComplete="name" required value={name} onChange={(event) => setName(event.target.value)} />
      </Field>
      <EmailField id="customer-signup-email" value={email} onChange={setEmail} />
      <Field id="customer-phone" label={t("auth.phone")} hint={t("auth.phoneHint")}>
        <Input id="customer-phone" type="tel" inputMode="tel" autoComplete="tel" required placeholder="0788 123 456" value={phone} onChange={(event) => setPhone(event.target.value)} />
      </Field>
      <PasswordField id="customer-signup-password" value={password} onChange={setPassword} isNew />
      <ConsentBox checked={consent} onChange={setConsent} />
      <Button type="submit" className="min-h-12" disabled={busy}>
        {busy ? t("auth.creating") : t("auth.signUp")}
      </Button>
    </form>
  )
}

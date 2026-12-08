"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Field, Input, Select } from "@/components/ui/input"
import * as api from "@/lib/api"
import type { Driver } from "@/lib/types"
import { useT } from "@/lib/i18n"
import { useLive } from "@/lib/use-live"
import { writeStored } from "@/lib/use-stored"
import { DRIVER_KEY, nextAfterSignIn } from "@/lib/app-access"
import { AuthLink, AuthPage, CheckEmail, ConsentBox, EmailField, PasswordField, SignInForm, useAuthAction } from "./auth-parts"

export { DRIVER_KEY }

function useSignedIn() {
  const router = useRouter()
  const t = useT()
  return (driver: Driver, toast: (message: string) => void) => {
    writeStored(DRIVER_KEY, driver.id)
    toast(t("auth.welcome"))
    // Back to where they were when the session ended (only inside the driver app).
    router.replace(nextAfterSignIn("driver", new URLSearchParams(window.location.search).get("next")))
  }
}

export function DriverSignInPage() {
  const t = useT()
  const signedIn = useSignedIn()
  return (
    <AuthPage
      title={t("auth.driver.signInTitle")}
      detail={t("auth.driver.signInDetail")}
      footer={
        <>
          <AuthLink text={t("auth.driver.noAccount")} href="/driver/sign-up" label={t("auth.driver.createLink")} />
          <AuthLink href="/rider/sign-in" label={t("auth.driver.customerLink")} />
        </>
      }
    >
      {(toast) => <SignInForm portal="driver" toast={toast} onSignIn={async (email, password) => signedIn(await api.signInDriverByEmail(email, password), toast)} />}
    </AuthPage>
  )
}

export function DriverSignUpPage() {
  const t = useT()
  const signedIn = useSignedIn()
  return (
    <AuthPage title={t("auth.driver.signUpTitle")} detail={t("auth.driver.signUpDetail")} footer={<AuthLink text={t("auth.driver.haveAccount")} href="/driver/sign-in" label={t("auth.signIn")} />}>
      {(toast) => <DriverSignUpForm toast={toast} onDone={(driver) => signedIn(driver, toast)} />}
    </AuthPage>
  )
}

function DriverSignUpForm({ toast, onDone }: { toast: (message: string) => void; onDone: (driver: Driver) => void }) {
  const t = useT()
  // Active firms only. "On my own with Flyt" (Flyt Ltd) is listed only while privateOwnerCars is on and Flyt Ltd is active.
  const firms = useLive(() => api.getSignupFirms(), ["firms"])
  const [firmId, setFirmId] = useState("")
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [phone, setPhone] = useState("")
  const [password, setPassword] = useState("")
  const [consent, setConsent] = useState(false)
  const [checkEmail, setCheckEmail] = useState(false)
  const { busy, run } = useAuthAction(toast)
  if (checkEmail) return <CheckEmail email={email} />
  const noFirms = firms.data?.length === 0
  return (
    <form
      className="mt-5 flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (password.length < 8) return toast(t("auth.tooShort"))
        void run(async () => {
          const result = await api.signUpDriver({ firmId, name, email, phone, password, consent })
          if (result.status === "check_email") setCheckEmail(true)
          else onDone(result.account)
        })
      }}
    >
      <Field id="driver-firm" label={t("auth.driver.how")} hint={noFirms ? t("auth.driver.noFirms") : t("auth.driver.howHint")}>
        <Select id="driver-firm" required value={firmId} onChange={(event) => setFirmId(event.target.value)} disabled={!firms.data?.length}>
          <option value="">{t("auth.driver.pickFirm")}</option>
          {(firms.data ?? []).map((firm) => (
            <option key={firm.id} value={firm.id}>
              {firm.type === "flyt_direct" ? t("auth.driver.ownWithFlyt") : firm.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field id="driver-name" label={t("auth.name")}>
        <Input id="driver-name" autoComplete="name" required value={name} onChange={(event) => setName(event.target.value)} />
      </Field>
      <EmailField id="driver-signup-email" value={email} onChange={setEmail} />
      <Field id="driver-phone" label={t("auth.phone")}>
        <Input id="driver-phone" type="tel" inputMode="tel" autoComplete="tel" required placeholder="0788 123 456" value={phone} onChange={(event) => setPhone(event.target.value)} />
      </Field>
      <PasswordField id="driver-signup-password" value={password} onChange={setPassword} isNew />
      <ConsentBox checked={consent} onChange={setConsent} />
      <Button type="submit" className="min-h-12" disabled={busy || noFirms}>
        {busy ? t("auth.creating") : t("auth.signUp")}
      </Button>
    </form>
  )
}

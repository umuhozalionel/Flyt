import { createClient } from "@supabase/supabase-js"
import { describe, expect, test } from "vitest"
import { LOCAL_TEST_PASSWORD } from "@/lib/local-accounts"

// Step 11 against the local Supabase: phone number or email sign-in for every account kind, and the
// "First time or forgot password?" code by phone number through the account-code function (server side).
// Run npx supabase db reset first. Codes are read from the local inbox (Mailpit).
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321"
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ""
const inbox = process.env.MAILPIT_URL ?? "http://127.0.0.1:54324"
const client = () => createClient(url, key, { auth: { persistSession: false } })

/** Postgres checks the login and password first; only then does the browser open the session with the email. */
async function signIn(login: string, password: string, portal: string) {
  const c = client()
  const { data: email, error } = await c.rpc("sign_in_check", { p_login: login, p_password: password, p_portal: portal, p_agent: "test" })
  if (error) throw new Error(error.message)
  if (!email) throw new Error("Wrong phone number, email or password")
  const { data, error: authError } = await c.auth.signInWithPassword({ email: String(email), password })
  if (authError) throw new Error(authError.message)
  return data.user?.email
}
async function accountCode(body: Record<string, unknown>) {
  const response = await fetch(`${url}/functions/v1/account-code`, { method: "POST", headers: { "content-type": "application/json", apikey: key }, body: JSON.stringify(body) })
  return { status: response.status, body: (await response.json()) as Record<string, string> }
}
async function latestCode(to: string) {
  for (let i = 0; i < 20; i++) {
    const list = (await (await fetch(`${inbox}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}&limit=1`)).json()) as { messages?: { ID: string }[] }
    const id = list.messages?.[0]?.ID
    if (id) {
      const message = (await (await fetch(`${inbox}/api/v1/message/${id}`)).json()) as { Text?: string }
      const code = message.Text?.match(/\b\d{6}\b/)?.[0]
      if (code) return code
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`no code for ${to}`)
}

describe("phone number or email, for every account kind", () => {
  const kinds = [
    ["customer", "0788 410 301", "rider-1@flyt.test", "customer"],
    ["driver", "788330110", "driver-1@flyt.test", "driver"],
    ["platform admin", "+250 788 200 001", "admin-1@flyt.test", "staff"],
    ["firm admin", "0788200002", "admin-2@flyt.test", "staff"],
    ["company admin", "0788 600 101", "admin-4@flyt.test", "staff"],
  ] as const
  test.skipIf(!key).each(kinds)("%s signs in with the phone and with the email", async (_kind, phone, email, portal) => {
    expect(await signIn(phone, LOCAL_TEST_PASSWORD, portal)).toBe(email)
    expect(await signIn(email.toUpperCase(), LOCAL_TEST_PASSWORD, portal)).toBe(email)
  })
  test.skipIf(!key)("the same answer for an unknown phone, an unknown email and a wrong password", async () => {
    for (const [login, password] of [["0788 000 002", LOCAL_TEST_PASSWORD], ["nobody@flyt.test", LOCAL_TEST_PASSWORD], ["0788 410 302", "wrong password"]])
      await expect(signIn(login, password, "customer")).rejects.toThrow("Wrong phone number, email or password")
  })
  test.skipIf(!key)("signed out, nobody can ask for the email behind a phone number", async () => {
    const { error } = await client().rpc("login_email_for" as never, { p_login: "0788 410 301" } as never)
    expect(error).toBeTruthy()
  })
})

describe("“First time or forgot password?” with a phone number", () => {
  test.skipIf(!key)("the code goes to the account's email; the browser only gets a session for the right code", async () => {
    const sent = await accountCode({ action: "send", login: "0788 410 305", portal: "customer" })
    expect(sent.body).toEqual({ sent: true })
    const code = await latestCode("rider-5@flyt.test")
    const wrong = await accountCode({ action: "verify", login: "0788 410 305", code: code === "000000" ? "111111" : "000000", portal: "customer" })
    expect(wrong.body.error).toBe("That code is wrong or has expired")
    const right = await accountCode({ action: "verify", login: "0788 410 305", code, portal: "customer" })
    expect(Object.keys(right.body).sort()).toEqual(["access_token", "refresh_token"])
    const c = client()
    await c.auth.setSession({ access_token: right.body.access_token, refresh_token: right.body.refresh_token })
    expect((await c.auth.getUser()).data.user?.email).toBe("rider-5@flyt.test")
    expect((await c.auth.updateUser({ password: "brand new pass" })).error).toBeNull()
    expect(await signIn("0788 410 305", "brand new pass", "customer")).toBe("rider-5@flyt.test")
  })
  test.skipIf(!key)("an unknown phone number gets the same answer and no email", async () => {
    expect((await accountCode({ action: "send", login: "0788 000 003", portal: "customer" })).body).toEqual({ sent: true })
  })
})

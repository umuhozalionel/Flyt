import { createClient } from "@supabase/supabase-js"
import { describe, expect, test } from "vitest"
import { LOCAL_TEST_PASSWORD } from "@/lib/local-accounts"

// Step 3b against the local Supabase: Supabase Auth email and password, and the Postgres sign-in rules.
// Needs the local Supabase (anon key from .env.local or the environment). Run npx supabase db reset first.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321"
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ""
const client = () => createClient(url, key, { auth: { persistSession: false } })
const unique = () => `${Date.now()}${Math.floor(Math.random() * 1000)}`

describe("email and password with Supabase Auth", () => {
  test.skipIf(!key)("a password needs at least 8 characters", async () => {
    const { error } = await client().auth.signUp({ email: `short-${unique()}@example.com`, password: "1234567" })
    expect(error?.message).toMatch(/at least 8|password/i)
  })

  test.skipIf(!key)("customer sign-up makes the account from what was given", async () => {
    const c = client()
    const email = `customer-${unique()}@example.com`
    const phone = `0788 ${String(Math.floor(100 + Math.random() * 899))} ${String(Math.floor(100 + Math.random() * 899))}`
    const { data, error } = await c.auth.signUp({ email, password: "long enough", options: { data: { name: "Ama Test", phone, consent: true } } })
    expect(error).toBeNull()
    expect(data.session).toBeTruthy() // "confirm your email" is off locally
    const { data: rider, error: riderError } = await c.rpc("register_rider")
    expect(riderError).toBeNull()
    expect(rider).toMatchObject({ name: "Ama Test", email, company_id: null })
    const { error: logError } = await c.rpc("log_auth_event", { p_event: "sign_in", p_email: email, p_portal: "customer", p_agent: "test" })
    expect(logError).toBeNull()
    const { data: history } = await c.from("sign_in_history").select("event, email")
    expect(history).toEqual([{ event: "sign_in", email }])
  })

  test.skipIf(!key)("seeded staff sign in with the test password; a platform admin still needs the authenticator", async () => {
    const c = client()
    expect((await c.auth.signInWithPassword({ email: "admin-2@flyt.test", password: LOCAL_TEST_PASSWORD })).error).toBeNull()
    const { data: rows } = await c.rpc("claim_admin", { p_portal: "ops" })
    expect((rows as { id: string }[]).map((row) => row.id)).toEqual(["admin-2"])
    const owner = client()
    expect((await owner.auth.signInWithPassword({ email: "admin-1@flyt.test", password: LOCAL_TEST_PASSWORD })).error).toBeNull()
    const { data: status } = await owner.rpc("my_admin_status")
    expect(status).toMatchObject({ needsMfa: true })
  })

  // Signing up with an invited staff email gives no staff access: supabase/tests/sign_in_test.sql and admin_test.sql.

  test.skipIf(!key)("the seeded sole driver signs in and stays pending", async () => {
    const c = client()
    expect((await c.auth.signInWithPassword({ email: "driver-13@flyt.test", password: LOCAL_TEST_PASSWORD })).error).toBeNull()
    const { data } = await c.rpc("claim_driver")
    expect(data).toMatchObject({ id: "driver-13", firm_id: "flyt-ltd", approval: "pending" })
  })
})

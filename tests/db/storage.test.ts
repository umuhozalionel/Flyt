import { createHmac } from "node:crypto"
import { createClient } from "@supabase/supabase-js"
import { describe, expect, test } from "vitest"

// Document files (ID, criminal record certificate...) are in a private bucket. Only the driver, their firm admin and
// platform admins can open one, through a link that lasts 60 seconds. Signs in with the local test SMS code.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321"
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ""
const client = () => createClient(url, key, { auth: { persistSession: false } })
async function as(phone: string) {
  const c = client()
  const { error } = await c.auth.verifyOtp({ phone, token: "123456", type: "sms" })
  if (error) throw error
  return c
}
/** The current 6-digit authenticator code for a base32 secret (RFC 6238), as an authenticator app shows it. */
function totp(secret: string) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  const bits = [...secret.replace(/=+$/, "")].map((char) => alphabet.indexOf(char).toString(2).padStart(5, "0")).join("")
  const keyBytes = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)))
  const hash = createHmac("sha1", keyBytes).update(counter).digest()
  const offset = hash[19] & 15
  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0")
}
/** Since Phase 9 a platform admin sees nothing until they confirm with an authenticator app. */
async function withAuthenticator(c: ReturnType<typeof client>) {
  // A local database that was used by hand may already hold a verified authenticator for this admin (from signing in to
  // Ops), which blocks a new one. With the service key (`npx supabase status -o env`), remove it first; test data only.
  const service = process.env.SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY
  const userId = (await c.auth.getUser()).data.user?.id
  if (service && userId) {
    const admin = createClient(url, service, { auth: { persistSession: false } }).auth.admin.mfa
    for (const factor of (await admin.listFactors({ userId })).data?.factors ?? []) await admin.deleteFactor({ userId, id: factor.id })
  }
  const { data, error } = await c.auth.mfa.enroll({ factorType: "totp", friendlyName: `storage-test-${new Date().toISOString()}` })
  if (error) throw error
  const verified = await c.auth.mfa.challengeAndVerify({ factorId: data.id, code: totp(data.totp.secret) })
  if (verified.error) throw verified.error
  return c
}
const path = `driver-3/driving_licence/test-${Date.now()}.pdf`
const file = new Blob([new Uint8Array([37, 80, 68, 70])], { type: "application/pdf" })

describe.skipIf(!key)("private document files", () => {
  test("upload, review link per role, and no public access", async () => {
    const driver = await as("+250788330112") // driver-3, firm-1
    expect((await driver.storage.from("documents").upload(path, file, { contentType: "application/pdf" })).error).toBeNull()
    expect((await driver.storage.from("documents").upload("driver-4/driving_licence/x.pdf", file, { contentType: "application/pdf" })).error).not.toBeNull()
    const link = async (c: ReturnType<typeof client>) => !!(await c.storage.from("documents").createSignedUrl(path, 60)).data?.signedUrl
    expect(await link(driver)).toBe(true)
    expect(await link(await as("+250788200002"))).toBe(true) // firm-1 admin
    expect(await link(await as("+250788200001"))).toBe(false) // platform admin without the authenticator step
    expect(await link(await withAuthenticator(await as("+250788200001")))).toBe(true) // platform admin with it
    expect(await link(await as("+250788200003"))).toBe(false) // firm-2 admin
    expect(await link(await as("+250788600101"))).toBe(false) // company admin
    expect(await link(client())).toBe(false) // not signed in
    expect((await fetch(`${url}/storage/v1/object/public/documents/${path}`)).ok).toBe(false)
  })
})

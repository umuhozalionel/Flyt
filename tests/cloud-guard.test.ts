import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { cloudProblems, readEnvFile } from "../scripts/cloud-guard.mjs"

const config = readFileSync(new URL("../supabase/config.toml", import.meta.url), "utf8")
const withoutTestCodes = config.replace(/\[auth\.sms\.test_otp\][\s\S]*?(?=\n\[)/, "[auth.sms.test_otp]\n")

describe("test sign-in code stays local", () => {
  it("blocks a cloud push while config.toml has test codes", () => {
    expect(cloudProblems(config, {})).toHaveLength(1)
  })
  it("passes once the test codes are taken out", () => {
    expect(cloudProblems(withoutTestCodes, {})).toEqual([])
  })
  it("blocks dev sign-in against a cloud URL, allows it locally", () => {
    expect(cloudProblems(withoutTestCodes, { NEXT_PUBLIC_DATA_SOURCE: "supabase", NEXT_PUBLIC_DEV_SIGNIN: "true", NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co" })).toHaveLength(1)
    expect(cloudProblems(withoutTestCodes, { NEXT_PUBLIC_DEV_SIGNIN: "true", NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" })).toEqual([])
  })
})

describe("the app settings check (npm run cloud:check)", () => {
  const jwt = (role: string) => `x.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.y`
  it("does not look at config.toml test codes: those only matter for config push", () => {
    expect(cloudProblems(config, {}, { config: false })).toEqual([])
  })
  it("blocks a service_role key in any NEXT_PUBLIC_ setting, allows the anon key", () => {
    expect(cloudProblems(config, { NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt("service_role") }, { config: false })).toHaveLength(1)
    expect(cloudProblems(config, { NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_secret_abc" }, { config: false })).toHaveLength(1)
    expect(cloudProblems(config, { NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt("anon") }, { config: false })).toEqual([])
  })
  it("reads .env.local lines, with or without quotes", () => {
    expect(readEnvFile('A=1\nB = "two"\n# C=3\n')).toEqual({ A: "1", B: "two" })
  })

  it("refuses local data (and its Reset data button) with a cloud project", () => {
    expect(cloudProblems("", { NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co" }, { config: false })).toHaveLength(1)
    expect(cloudProblems("", { NEXT_PUBLIC_DATA_SOURCE: "mock", NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co" }, { config: false })).toHaveLength(1)
    expect(cloudProblems("", { NEXT_PUBLIC_DATA_SOURCE: "supabase", NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co" }, { config: false })).toEqual([])
    expect(cloudProblems("", { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" }, { config: false })).toEqual([])
  })
})

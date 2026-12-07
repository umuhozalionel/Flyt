// Cloud safety check. Run before anything goes to a cloud Supabase project.
// - `npm run cloud:check` checks the app settings (process env and .env.local): Supabase data (not local data), no dev sign-in and no
//   service_role key in a NEXT_PUBLIC_ setting. Run it before `supabase db push` and before deploying.
// - `npm run cloud:config-push` also refuses while supabase/config.toml has test sign-in codes
//   ([auth.sms.test_otp]): they work on local Supabase only, and `supabase config push` would copy them to the cloud.
import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

/** The role inside a Supabase API key (a JWT), or undefined when it is not one. */
function keyRole(key) {
  const part = String(key ?? "").split(".")[1]
  if (!part) return undefined
  try {
    return JSON.parse(Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")).role
  } catch {
    return undefined
  }
}

/** Problems that block a cloud step. Empty means safe. `config: true` also checks config.toml for test codes. */
export function cloudProblems(configToml, env = {}, { config = true } = {}) {
  const problems = []
  if (config) {
    let section = ""
    for (const raw of configToml.split(/\r?\n/)) {
      const line = raw.replace(/#.*$/, "").trim()
      if (!line) continue
      const header = line.match(/^\[([^\]]+)\]$/)
      if (header) {
        section = header[1].trim()
        continue
      }
      if (section === "auth.sms.test_otp" && /=/.test(line)) {
        problems.push("supabase/config.toml has test sign-in codes ([auth.sms.test_otp]). They work on local Supabase only and must never reach a cloud project.")
        break
      }
    }
  }
  const url = env.NEXT_PUBLIC_SUPABASE_URL ?? ""
  const local = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(url)
  if (url && !local && env.NEXT_PUBLIC_DATA_SOURCE !== "supabase") problems.push("NEXT_PUBLIC_DATA_SOURCE is not \"supabase\" for a cloud project. Local data (and its Reset data button) is for this computer only.")
  if (env.NEXT_PUBLIC_DEV_SIGNIN === "true" && !local) problems.push("NEXT_PUBLIC_DEV_SIGNIN=true is set for a cloud project. Dev sign-in is local only.")
  for (const [name, value] of Object.entries(env)) {
    if (name.startsWith("NEXT_PUBLIC_") && (keyRole(value) === "service_role" || String(value).startsWith("sb_secret_"))) {
      problems.push(`${name} holds a service_role (secret) key. Only the anon public key may be in the app.`)
    }
  }
  return problems
}

/** KEY=value lines of a .env file. */
export function readEnvFile(text) {
  const env = {}
  for (const raw of text.split(/\r?\n/)) {
    const match = raw.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
    if (match) env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, "$2")
  }
  return env
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = readFileSync(new URL("../supabase/config.toml", import.meta.url), "utf8")
  const envFile = new URL("../.env.local", import.meta.url)
  const env = { ...(existsSync(envFile) ? readEnvFile(readFileSync(envFile, "utf8")) : {}), ...process.env }
  const problems = cloudProblems(config, env, { config: process.argv.includes("--config") })
  if (problems.length) {
    for (const problem of problems) console.error(`Blocked: ${problem}`)
    process.exit(1)
  }
  console.log("Cloud check passed.")
}

// Step 11: "First time or forgot password?" with a phone number. The phone is matched to its account here, on the
// server, so the browser never learns which email belongs to a phone number. The code goes to that account's email.
// No imports and no keys of its own: it uses the project's URL and keys that Supabase gives every function.
// Also works with an email. The service role key stays in this function; it never reaches the browser.

const url = Deno.env.get("SUPABASE_URL") ?? ""
const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? ""
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
  "access-control-allow-methods": "POST, OPTIONS",
}
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json" } })
const WRONG_CODE = "That code is wrong or has expired"

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" },
    body: JSON.stringify(args),
  })
  if (!response.ok) throw new Error(`rpc ${name}: ${response.status}`)
  return (await response.json()) as T
}

function auth(path: string, body: unknown) {
  return fetch(`${url}/auth/v1/${path}`, { method: "POST", headers: { apikey: anonKey, authorization: `Bearer ${anonKey}`, "content-type": "application/json" }, body: JSON.stringify(body) })
}

const waitMessage = (minutes: number) => `Too many tries. Wait ${minutes} minutes and try again`

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors })
  if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405)
  const input = (await request.json().catch(() => ({}))) as { action?: string; login?: string; code?: string; portal?: string; agent?: string; device?: string }
  const login = String(input.login ?? "").slice(0, 120)
  const portal = ["customer", "driver", "staff"].includes(String(input.portal)) ? String(input.portal) : "customer"
  const agent = input.agent ? String(input.agent).slice(0, 300) : null
  // Step 18: wrong codes lock this device only (the browser's random id), never the login everywhere.
  const device = input.device ? String(input.device).slice(0, 64) : null
  if (!login.trim()) return reply({ error: "Enter your phone number or email" }, 400)

  try {
    const email = await rpc<string | null>("login_email_for", { p_login: login, p_device: device })

    if (input.action === "send") {
      const wait = await rpc<number>("note_code_attempt", { p_login: login, p_event: "reset_requested", p_portal: portal, p_agent: agent, p_device: device })
      if (wait > 0) return reply({ error: waitMessage(wait) }, 429)
      // The same answer whether or not the phone or email has an account.
      if (email) {
        // Staff and drivers a firm added may have no login yet: the code makes one. Customers sign up instead.
        const response = await auth("otp", { email, create_user: portal !== "customer" })
        if (response.status === 429) return reply({ error: "Too many codes asked for. Wait a few minutes and try again" }, 429)
      }
      return reply({ sent: true })
    }

    if (input.action === "verify") {
      const code = String(input.code ?? "")
      if (!/^\d{6}$/.test(code)) return reply({ error: "Enter the 6-digit code from the email" }, 400)
      const response = email ? await auth("verify", { type: "email", email, token: code }) : undefined
      const session = response?.ok ? ((await response.json()) as { access_token?: string; refresh_token?: string }) : undefined
      if (!session?.access_token || !session.refresh_token) {
        const wait = await rpc<number>("note_code_attempt", { p_login: login, p_event: "failed_sign_in", p_portal: portal, p_agent: agent, p_device: device })
        return reply({ error: wait > 0 ? waitMessage(wait) : WRONG_CODE }, 400)
      }
      await rpc("note_code_attempt", { p_login: login, p_event: "password_reset", p_portal: portal, p_agent: agent, p_device: device })
      return reply({ access_token: session.access_token, refresh_token: session.refresh_token })
    }

    return reply({ error: "Unknown action" }, 400)
  } catch {
    return reply({ error: "Something went wrong. Try again in a minute" }, 500)
  }
})

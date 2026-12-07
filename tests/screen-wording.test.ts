import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import en from "../lib/i18n/en"

// Flyt is not a demo (Step 2, Dec 2026): no screen may say "demo" or "sample".
const banned = /\b(demo|sample)s?\b/i

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : /\.(tsx|ts)$/.test(name) ? [path] : []
  })
}

/** Code with comments taken out, so only text that can reach a screen is checked. */
function withoutComments(code: string) {
  return code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1").replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
}

describe("no demo or sample wording on screen", () => {
  it("has no English string that says demo or sample", () => {
    const found = Object.entries(en).filter(([, text]) => banned.test(text))
    expect(found).toEqual([])
  })

  it("has no demo or sample text in screens, pages and the manifest", () => {
    const found = [...files("app"), ...files("components")].flatMap((path) =>
      withoutComments(readFileSync(path, "utf8"))
        .split("\n")
        .filter((line) => banned.test(line))
        .map((line) => `${path}: ${line.trim()}`),
    )
    expect(found).toEqual([])
  })
})

// Step 3 (Dec 2026): people who book are "Customers" on screen. Code names (rider_id, /rider) stay.
describe("Customer wording on screen", () => {
  it("has no English string that says rider", () => {
    const found = Object.entries(en).filter(([, text]) => /\briders?\b/i.test(text.replace(/\{[^}]*\}/g, "")))
    expect(found).toEqual([])
  })

  it("calls the installed app Flyt App", () => {
    expect(en["meta.title"]).toMatch(/^Flyt App/)
    const manifest = readFileSync("app/manifest.ts", "utf8")
    expect(manifest).toContain('name: "Flyt App"')
    expect(manifest).toContain('short_name: "Flyt App"')
    expect(readFileSync("app/layout.tsx", "utf8")).toContain('title: "Flyt App"')
  })
})

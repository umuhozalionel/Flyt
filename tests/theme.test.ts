import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import manifest from "@/app/manifest"
import { brand } from "@/lib/brand"

// Step 8 (approved 2026-12-07): the yellow and black theme. Lionel's 12 tokens, WCAG AA contrast on every pair
// that is used together, and yellow only ever as a fill (never yellow text on a light background).
const css = readFileSync("app/globals.css", "utf8")
function block(selector: string) {
  const line = css.split("\n").find((item) => item.startsWith(selector))!
  const vars: Record<string, string> = {}
  for (const [, name, value] of line.matchAll(/--([\w-]+):\s*([^;]+);/g)) vars[name] = value.trim()
  const resolve = (value: string): string => (value.startsWith("var(--") ? resolve(vars[value.slice(6, -1)]) : value)
  return (name: string) => resolve(vars[name])
}
const light = block(":root { color-scheme: light;")
const dark = block(".dark { color-scheme: dark;")

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

describe("Lionel's tokens", () => {
  test.each([
    ["primary", "#FFC800", "#FFC800"],
    ["primary-hover", "#E6B400", "#FFD633"],
    ["primary-soft", "#FFF4CC", "#2E2500"],
    ["on-primary", "#0A0A0A", "#0A0A0A"],
    ["background", "#FAFAF7", "#0A0A0A"],
    ["card", "#FFFFFF", "#161616"],
    ["foreground", "#0A0A0A", "#F5F5F0"],
    ["muted-foreground", "#6B6B6B", "#A3A3A3"],
    ["border", "#E5E5E0", "#2A2A2A"],
    ["success", "#16A34A", "#22C55E"],
    ["warning", "#EA580C", "#FB923C"],
    ["danger", "#DC2626", "#EF4444"],
  ])("%s is %s light and %s dark", (name, l, d) => {
    expect(light(name)).toBe(l)
    expect(dark(name)).toBe(d)
  })

  test("shadcn names point at them (buttons, cards, errors use the tokens, not per-component colours)", () => {
    for (const mode of [light, dark]) {
      expect(mode("primary-foreground")).toBe(mode("on-primary"))
      expect(mode("destructive")).toBe(mode("danger"))
      expect(mode("surface")).toBe(mode("card"))
    }
  })

  test("copies for MapLibre, the manifest and theme-color match the CSS", () => {
    expect(brand.primary).toBe(light("primary"))
    expect(brand.onPrimary).toBe(light("on-primary"))
    expect(brand.light.background).toBe(light("background"))
    expect(brand.dark.background).toBe(dark("background"))
    expect(brand.light.mapLand).toBe(light("map-land"))
    expect(brand.dark.mapLand).toBe(dark("map-land"))
    expect(brand.route).toBe(light("route"))
    expect(brand.routeCasing).toBe(light("route-casing"))
    expect(manifest().theme_color).toBe("#FFC800")
    const offline = readFileSync("public/offline.html", "utf8")
    expect(offline).toContain('content="#FFC800"')
    expect(readFileSync("public/icon.svg", "utf8")).toContain("#FFC800")
  })
})

describe("contrast (WCAG 2.2 AA)", () => {
  // Text: 4.5:1. Every text colour on every surface it is drawn on.
  const text: [string, string][] = [
    ["foreground", "background"], ["foreground", "card"], ["foreground", "secondary"], ["foreground", "primary-soft"],
    ["muted-foreground", "background"], ["muted-foreground", "card"],
    ["on-primary", "primary"], ["on-primary", "primary-hover"],
    ["on-ink", "ink"],
    ["warning-foreground", "warning-soft"], ["warning-foreground", "card"], ["warning-foreground", "background"],
    ["success-foreground", "card"], ["success-foreground", "background"],
    ["danger", "card"], ["danger", "background"],
    ["sidebar-primary-foreground", "sidebar-primary"], ["sidebar-accent-foreground", "sidebar-accent"],
  ]
  // Icons, switches, focus rings, chart bars: 3:1 against what is next to them.
  const shapes: [string, string][] = [
    ["warning", "card"], ["warning", "background"], ["success", "card"], ["success", "background"], ["danger", "card"],
    ["primary", "ink"], ["ring", "background"], ["ring", "card"], ["route", "route-casing"],
  ]
  for (const [modeName, mode] of [["light", light], ["dark", dark]] as const) {
    test.each(text)(`${modeName}: text %s on %s is at least 4.5:1`, (fg, bg) => {
      expect(contrast(mode(fg), mode(bg))).toBeGreaterThanOrEqual(4.5)
    })
    test.each(shapes)(`${modeName}: %s next to %s is at least 3:1`, (fg, bg) => {
      expect(contrast(mode(fg), mode(bg))).toBeGreaterThanOrEqual(3)
    })
  }
  test("yellow text on a light background would fail (why the rule exists)", () => {
    expect(contrast(light("primary"), light("background"))).toBeLessThan(3)
  })
})

describe("no page uses yellow as a text colour, and the old greens are gone", () => {
  const files: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (/\.(tsx|ts|css|html|svg)$/.test(name)) files.push(path)
    }
  }
  for (const dir of ["app", "components", "public"]) walk(dir)
  const source = files.filter((file) => !file.includes("vendor")).map((file) => [file, readFileSync(file, "utf8")] as const)

  test("no text-primary, yellow/amber text or yellow hex text in any component", () => {
    const bad = source.flatMap(([file, text]) =>
      [...text.matchAll(/(?<![\w-])(?:[\w-]+:)*text-(?:primary(?![-\w/])|primary\/\d+|yellow-\d+|amber-\d+|\[#ffc800\]|sidebar-primary(?![-\w]))/gi)].map((m) => `${file}: ${m[0]}`),
    )
    expect(bad).toEqual([])
  })

  test("no green classes or the old green hex values", () => {
    const bad = source.flatMap(([file, text]) =>
      [...text.matchAll(/(?:emerald|green|teal)-\d+|#(?:008e53|13925f|3db87c|4fd39b|2cab70)\b/gi)].map((m) => `${file}: ${m[0]}`),
    )
    expect(bad).toEqual([])
  })
})

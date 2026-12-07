import { fileURLToPath } from "node:url"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

// fileURLToPath, not .pathname: on Windows .pathname gives "/F:/..." and paths break.
const root = fileURLToPath(new URL("..", import.meta.url))
const read = (path: string) => readFileSync(join(root, path), "utf8")

function sourceFiles(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(join(root, path)).isDirectory()) return sourceFiles(path)
    return /\.(ts|tsx|mjs|sql|toml|md|html|js|example)$/.test(name) || name.startsWith(".env") ? [path] : []
  })
}

describe("npm only", () => {
  it("has no pnpm files and no packageManager field", () => {
    expect(existsSync(join(root, "pnpm-lock.yaml"))).toBe(false)
    expect(existsSync(join(root, "pnpm-workspace.yaml"))).toBe(false)
    expect(existsSync(join(root, "package-lock.json"))).toBe(true)
    const pkg = JSON.parse(read("package.json"))
    expect(pkg.packageManager).toBeUndefined()
    expect(JSON.stringify(pkg.scripts)).not.toMatch(/pnpm/)
  })
})

describe("one support email", () => {
  it("is Muhozalionel@gmail.com, and the old address is gone everywhere", async () => {
    const { SUPPORT_EMAIL } = await import("../lib/config")
    expect(SUPPORT_EMAIL).toBe("Muhozalionel@gmail.com")
    const files = [...sourceFiles("app"), ...sourceFiles("components"), ...sourceFiles("lib"), ...sourceFiles("supabase"), ...sourceFiles("public"), "README.md"]
    for (const file of files) expect(read(file), file).not.toMatch(/hello@flyt\.rw/)
    expect(read("supabase/functions/push/index.ts")).toContain(`mailto:${SUPPORT_EMAIL}`)
  })
})

describe("demo code only in sample mode", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it("never treats Supabase data as local data", async () => {
    vi.stubEnv("NEXT_PUBLIC_DATA_SOURCE", "supabase")
    vi.resetModules()
    const api = await import("../lib/api")
    expect(api.isLocalData).toBe(false)
  })

  it("never allows dev sign-in against a cloud project", async () => {
    vi.stubEnv("NEXT_PUBLIC_DATA_SOURCE", "supabase")
    vi.stubEnv("NEXT_PUBLIC_DEV_SIGNIN", "true")
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co")
    vi.resetModules()
    expect((await import("../lib/config")).devSignIn).toBe(false)
  })

  it("keeps the hosted sample on sample data", () => {
    expect(read("netlify.toml")).toMatch(/NEXT_PUBLIC_DATA_SOURCE = "mock"/)
  })
})

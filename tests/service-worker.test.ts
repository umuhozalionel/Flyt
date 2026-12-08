import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { join } from "node:path"
import vm from "node:vm"
import { afterEach, describe, expect, test, vi } from "vitest"

// Step 18: the service worker never runs in development, and in production its cache belongs to one build.
const root = fileURLToPath(new URL("..", import.meta.url))
const read = (path: string) => readFileSync(join(root, path), "utf8")

type Listener = (event: { waitUntil: (p: Promise<unknown>) => void; respondWith?: (p: Promise<unknown>) => void; request?: unknown }) => void

/** Runs public/sw.js in a small fake worker: its caches, its clients, and whether it unregistered itself. */
function loadWorker(scriptUrl: string, startCaches: string[]) {
  const stores = new Map<string, Map<string, string>>(startCaches.map((name) => [name, new Map([["/old.js", "old"]])]))
  const listeners: Record<string, Listener> = {}
  const state = { unregistered: false, claimed: false, skipped: false, navigated: [] as string[] }
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map())
      const store = stores.get(name)!
      return { addAll: async (urls: string[]) => urls.forEach((url) => store.set(url, "shell")), put: async (request: { url: string }, value: string) => store.set(request.url, value) }
    },
    match: async () => undefined,
  }
  const self = {
    location: new URL(scriptUrl, "https://flyt.example"),
    addEventListener: (type: string, listener: Listener) => (listeners[type] = listener),
    skipWaiting: async () => (state.skipped = true),
    clients: {
      claim: async () => (state.claimed = true),
      matchAll: async () => [{ url: "https://flyt.example/rider", navigate: async (url: string) => state.navigated.push(url) }],
      openWindow: async () => undefined,
    },
    registration: { unregister: async () => (state.unregistered = true), showNotification: async () => undefined },
  }
  vm.runInNewContext(read("public/sw.js"), { self, caches, URL, fetch: async () => ({ ok: true, clone: () => "copy" }), Promise, console })
  const run = async (type: string, extra: Record<string, unknown> = {}) => {
    const waits: Promise<unknown>[] = []
    listeners[type]?.({ waitUntil: (p) => waits.push(p), ...extra })
    await Promise.all(waits)
  }
  return { stores, state, run, listeners }
}

describe("service worker in production", () => {
  test("its cache is named after the build, and a new build deletes the older caches", async () => {
    const worker = loadWorker("/sw.js?build=build-two", ["flyt-build-one", "flyt-v3", "someone-else"])
    await worker.run("install")
    await worker.run("activate")
    expect([...worker.stores.keys()].sort()).toEqual(["flyt-build-two", "someone-else"])
    expect(worker.stores.get("flyt-build-two")!.has("/offline.html")).toBe(true)
    expect(worker.state.claimed).toBe(true)
    expect(worker.state.unregistered).toBe(false)
  })
})

describe("a worker without a build id (older Flyt, or a development run)", () => {
  test("removes itself and every Flyt cache, reloads open pages, and answers no requests", async () => {
    const worker = loadWorker("/sw.js", ["flyt-v3", "flyt-build-one", "someone-else"])
    await worker.run("install")
    await worker.run("activate")
    expect([...worker.stores.keys()]).toEqual(["someone-else"])
    expect(worker.state.unregistered).toBe(true)
    expect(worker.state.navigated).toEqual(["https://flyt.example/rider"])
    const respondWith = vi.fn()
    worker.listeners.fetch({ waitUntil: () => undefined, respondWith, request: { method: "GET", url: "https://flyt.example/_next/static/chunks/app.js", mode: "no-cors" } })
    expect(respondWith).not.toHaveBeenCalled()
  })
})

describe("the app", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  function fakeBrowser(existing: number) {
    const unregister = vi.fn(async () => true)
    const register = vi.fn(async () => ({}))
    const deleted: string[] = []
    vi.stubGlobal("window", { caches: true })
    vi.stubGlobal("navigator", { serviceWorker: { register, getRegistrations: async () => Array.from({ length: existing }, () => ({ unregister })) } })
    vi.stubGlobal("caches", { keys: async () => ["flyt-v3", "flyt-abc", "other"], delete: async (key: string) => deleted.push(key) })
    return { unregister, register, deleted }
  }

  test("in development it never registers the worker, and removes any left from a production run", async () => {
    vi.stubEnv("NODE_ENV", "development")
    vi.stubEnv("NEXT_PUBLIC_BUILD_ID", "abc")
    const browser = fakeBrowser(2)
    const { registerServiceWorker } = await import("@/lib/push")
    expect(await registerServiceWorker()).toBeUndefined()
    expect(browser.register).not.toHaveBeenCalled()
    expect(browser.unregister).toHaveBeenCalledTimes(2)
    expect(browser.deleted.sort()).toEqual(["flyt-abc", "flyt-v3"])
  })

  test("in production it registers /sw.js with this build's id", async () => {
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("NEXT_PUBLIC_BUILD_ID", "abc123")
    const browser = fakeBrowser(0)
    const { registerServiceWorker } = await import("@/lib/push")
    await registerServiceWorker()
    expect(browser.register).toHaveBeenCalledWith("/sw.js?build=abc123", { scope: "/" })
  })

  test("the build id comes from next.config.mjs, one per build, and is the same for Next and the app", async () => {
    vi.stubEnv("FLYT_BUILD_ID", "")
    const first = (await import("../next.config.mjs")).default
    const id = await first.generateBuildId!()
    expect(id).toMatch(/^[0-9a-f]{16}$/)
    expect(first.env!.NEXT_PUBLIC_BUILD_ID).toBe(id)
    // The build's worker processes load the config again: they get the same id from the environment.
    vi.resetModules()
    const again = (await import("../next.config.mjs")).default
    expect(await again.generateBuildId!()).toBe(id)
  })

  test("the development clean-up script runs before the app, in development only", () => {
    const layout = read("app/layout.tsx")
    expect(layout).toMatch(/process\.env\.NODE_ENV !== "production" && \(\s*<Script id="flyt-dev-sw-cleanup" strategy="beforeInteractive">/)
    const devWorkerCleanupScript = read("lib/sw-dev.ts")
    expect(devWorkerCleanupScript).toContain("getRegistrations")
    expect(devWorkerCleanupScript).toContain('indexOf("flyt-")===0')
  })
})

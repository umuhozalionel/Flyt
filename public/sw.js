/* Flyt service worker: one worker for notifications and for working offline.
 * - Browser notifications: shows pushes (Web Push with VAPID keys, free) and notifications the open app asks for.
 * - Offline: pages are fetched from the network first; without a connection the last copy or the offline page is shown.
 *   Built files (/_next/static) are cached once. Data (Supabase, map tiles) is never cached here.
 * Step 18: the app registers /sw.js?build=<build id> in production only. The cache is named after that build, so a new
 * build installs a new worker and deletes every older cache. A worker registered without a build id (older versions of
 * Flyt, or a development run) removes itself and all Flyt caches, and reloads the open pages once.
 */
const BUILD = new URL(self.location.href).searchParams.get("build")
const VERSION = BUILD ? `flyt-${BUILD}` : ""
const SHELL = ["/offline.html", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/maskable-512.png", "/icons/badge-72.png"]

const flytCaches = () => caches.keys().then((keys) => keys.filter((key) => key.startsWith("flyt-")))

self.addEventListener("install", (event) => {
  if (!BUILD) {
    event.waitUntil(self.skipWaiting())
    return
  }
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener("activate", (event) => {
  if (!BUILD) {
    // Old worker with no build id: clear everything and step aside.
    event.waitUntil(
      flytCaches()
        .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
        .then(() => self.registration.unregister())
        .then(() => self.clients.matchAll({ type: "window" }))
        .then((clients) => Promise.all(clients.map((client) => client.navigate(client.url).catch(() => undefined)))),
    )
    return
  }
  event.waitUntil(
    flytCaches()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener("fetch", (event) => {
  if (!BUILD) return
  const request = event.request
  if (request.method !== "GET") return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/") || url.pathname.startsWith("/fonts/")) {
    event.respondWith(
      caches.match(request, { cacheName: VERSION }).then(
        (hit) =>
          hit ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone()
              caches.open(VERSION).then((cache) => cache.put(request, copy))
            }
            return response
          }),
      ),
    )
    return
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone()
            caches.open(VERSION).then((cache) => cache.put(request, copy))
          }
          return response
        })
        .catch(() => caches.match(request, { cacheName: VERSION }).then((hit) => hit || caches.match("/offline.html", { cacheName: VERSION }))),
    )
  }
})

// ── Notifications ────────────────────────────────────────────────────────────────────────

self.addEventListener("push", (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { title: "Flyt", body: event.data ? event.data.text() : "" }
  }
  const options = {
    body: data.body || "",
    tag: data.tag || undefined,
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-72.png",
    data: { link: data.link || "/" },
  }
  if (data.type === "offer_new") {
    // Every offer alerts again with the phone's notification sound and a vibration, even if an older one is still showing.
    options.vibrate = [200, 100, 200]
    options.requireInteraction = true
    options.silent = false
    options.renotify = true
    options.tag = options.tag || "flyt-offer"
  }
  event.waitUntil(self.registration.showNotification(data.title || "Flyt", options))
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const link = (event.notification.data && event.notification.data.link) || "/"
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (new URL(client.url).pathname === new URL(link, self.location.origin).pathname && "focus" in client) return client.focus()
      }
      return self.clients.openWindow(link)
    }),
  )
})

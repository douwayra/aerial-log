const CACHE_NAME = "aerial-log-v2-shell-1"
const CORE_SHELL_ASSETS = [
  "/",
  "/AeralPilot/",
  "/AeralPilot/index.html",
  "/AeralPilot/aeral_pilot.css",
  "/AeralPilot/aeral_pilot.js",
  "/FastLog/v2/",
  "/FastLog/v2/index.html",
  "/FastLog/v2/app.css",
  "/FastLog/v2/app.js",
  "/FastLog/v2/guide.html",
  "/images/aeriallog-logo.png",
  "/images/savior_channels.png",
  "/manifest.webmanifest"
]

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE_NAME)
      await Promise.allSettled(
        CORE_SHELL_ASSETS.map((url) => cache.add(url))
      )
    } catch {
      // Non-fatal: runtime fetch will populate the cache
    }
    await self.skipWaiting()
  })())
})

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(
      keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
    )
    await self.clients.claim()
  })())
})

self.addEventListener("fetch", (event) => {
  const { request } = event
  if (request.method !== "GET") return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith("/api/")) return

  // Network-first so online Vercel updates apply immediately, with cache fallback offline
  event.respondWith((async () => {
    try {
      const response = await fetch(request)
      if (response && response.ok && response.type === "basic") {
        const cache = await caches.open(CACHE_NAME)
        cache.put(request, response.clone()).catch(() => {})
      }
      return response
    } catch {
      const cached = await caches.match(request, { ignoreSearch: true })
      if (cached) return cached
      throw new Error("Offline and not cached")
    }
  })())
})

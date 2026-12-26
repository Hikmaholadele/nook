/* Nook service worker: makes the app load and work offline.
 *
 * - App pages: network first, falling back to the cached copy when offline.
 *   Pages take their data from IndexedDB, so a cached page is fully usable.
 * - Build assets under /_next/static are content-hashed: cache first.
 * - API calls are never cached; the app queues changes and syncs later.
 */
// Raise this when a file in STATIC changes: those are only fetched once per version.
const VERSION = "nook-v2";
const PAGES = [
  "/",
  "/login",
  "/register",
  "/app",
  "/app/notes",
  "/app/search",
  "/app/study",
  "/app/study/review",
  "/app/study/deck",
  "/app/bookmarks",
  "/app/settings",
];
const STATIC = ["/manifest.webmanifest", "/icon.svg", "/icon-192.png", "/icon-512.png"];

async function precache() {
  const cache = await caches.open(VERSION);
  await cache.addAll(STATIC).catch(() => {});
  await Promise.all(
    PAGES.map(async (path) => {
      try {
        const res = await fetch(path, { credentials: "same-origin" });
        if (!res.ok) return;
        await cache.put(path, res.clone());
        // Cache the scripts and styles each page needs, so it can boot offline.
        const html = await res.text();
        const assets = [...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)].map((m) => m[1]);
        await Promise.all(
          [...new Set(assets)].map(async (url) => {
            if (await cache.match(url)) return;
            const asset = await fetch(url);
            if (asset.ok) await cache.put(url, asset);
          }),
        );
      } catch {
        /* offline during install: pages are cached as they are visited */
      }
    }),
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
}

async function networkFirst(request) {
  const cache = await caches.open(VERSION);
  const url = new URL(request.url);
  try {
    const res = await Promise.race([fetch(request), timeout(4000)]);
    if (res.ok && res.type === "basic") await cache.put(url.pathname, res.clone());
    return res;
  } catch {
    const cached =
      (await cache.match(url.pathname)) ||
      (url.pathname.startsWith("/app") ? await cache.match("/app") : undefined) ||
      (await cache.match("/"));
    return cached || Response.error();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(VERSION);
  const cached = await cache.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  if (res.ok) await cache.put(request, res.clone());
  return res;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request));
  } else if (url.pathname.startsWith("/_next/static/") || STATIC.includes(url.pathname)) {
    event.respondWith(cacheFirst(request));
  }
});

self.addEventListener("message", (event) => {
  if (event.data === "refresh-cache") event.waitUntil(precache());
});

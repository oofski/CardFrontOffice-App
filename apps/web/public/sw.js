/*
 * Card Front Office service worker: just enough to make the app installable
 * and to open instantly on a flaky connection.
 *
 *   - /api/* and /health are NEVER cached or intercepted: data is always live,
 *     and a cached answer about someone's workspace is a bug waiting to leak.
 *   - Page loads go to the network first, falling back to the cached shell
 *     only when offline.
 *   - Built assets (/assets/*, hashed names) are cache-first: a new build has
 *     new names, so a stale copy can never be served for a new file.
 */
const SHELL = 'cfo-shell-v1'
const ASSETS = 'cfo-assets-v1'

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/', '/manifest.webmanifest', '/icon.svg'])).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== ASSETS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') return

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone()
          if (res.ok) caches.open(SHELL).then((c) => c.put('/', copy))
          return res
        })
        .catch(() => caches.match('/'))
    )
    return
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            const copy = res.clone()
            if (res.ok) caches.open(ASSETS).then((c) => c.put(req, copy))
            return res
          })
      )
    )
  }
})

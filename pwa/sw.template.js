/* ROGUEON service worker. pwa.vite.ts fills in the values in capitals when the app is built.
 *
 * - The app itself (HTML, scripts, styles, icons) is saved when installed, so it opens with no connection.
 * - API reads (GET) go to the network first and are saved; with no connection the saved copy is served,
 *   marked with X-Rogueon-Saved-At so the app can say it is read-only and how old the copy is.
 * - Writes (POST, PATCH, PUT, DELETE) are never saved or replayed here. The app keeps its own queue of offline sales.
 * - Photos are saved as they are loaded, up to a limit. The app loads every product photo once, ahead of time.
 * - The payment QR has its own cache, so product photos can never push it out.
 * - Signing in or out wipes the saved API data, so the next person on a shared device sees none of it.
 */
// Saved files are matched with ignoreVary: a <script crossorigin> or CSS mask sends an Origin header that
// the request which saved the file did not, and a server that answers "Vary: Origin" would otherwise
// make every saved file miss.
const VERSION = '__VERSION__'
const APP = '__APP__'
const API_ORIGIN = '__API_ORIGIN__'
const PRECACHE = __PRECACHE__

const SHELL = `rogueon-${APP}-shell-${VERSION}`
const API = `rogueon-${APP}-api`
const IMAGES = `rogueon-${APP}-images`
const MAX_API_ENTRIES = 500
const QR = `rogueon-${APP}-payment-qr`
const MAX_IMAGE_ENTRIES = 400
const MAX_QR_ENTRIES = 3
const QR_PATH = /\/payment-qr\//
const NETWORK_TIMEOUT_MS = 6000
// Auth answers are never saved, except who is signed in (so the app can open offline).
const AUTH_PATH = /\/api\/v\d+\/auth\//
const SESSION_PATH = /\/api\/v\d+\/auth\/get-session$/
const SIGN_IN_OR_OUT = /\/api\/v\d+\/auth\/(sign-in|sign-out|sign-up)/

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL)
    // One missing file must not stop the rest; the page itself is required.
    await cache.add(new Request('/index.html', { cache: 'reload' }))
    await Promise.allSettled(PRECACHE.filter((path) => path !== '/index.html').map((path) => cache.add(new Request(path, { cache: 'reload' }))))
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys()
    await Promise.all(names.filter((name) => name.startsWith(`rogueon-${APP}-shell-`) && name !== SHELL).map((name) => caches.delete(name)))
    await self.clients.claim()
  })())
})

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting()
  if (event.data?.type === 'CLEAR_SAVED_DATA') event.waitUntil(caches.delete(API))
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)
  const isApi = url.origin === API_ORIGIN && url.pathname.startsWith('/api/')

  if (request.method !== 'GET') {
    // Only a sign-in or sign-out that worked: a failed one must not lock staff out of the offline app.
    if (isApi && SIGN_IN_OR_OUT.test(url.pathname)) event.respondWith(fetch(request).then(async (response) => { if (response.ok) await caches.delete(API); return response }))
    return
  }
  if (request.headers.has('range') || request.cache === 'no-store') return

  if (url.origin === self.location.origin) {
    if (request.mode === 'navigate') return event.respondWith(page(request))
    if (url.pathname.startsWith('/assets/')) return event.respondWith(cacheFirst(request, SHELL))
    if (PRECACHE.includes(url.pathname)) return event.respondWith(staleWhileRevalidate(request, SHELL))
    return
  }
  if (isApi) {
    if (AUTH_PATH.test(url.pathname) && !SESSION_PATH.test(url.pathname)) return
    return event.respondWith(apiRead(event, request, SESSION_PATH.test(url.pathname)))
  }
  if (request.destination === 'image') return event.respondWith(image(request))
})

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms)
    promise.then((value) => { clearTimeout(timer); resolve(value) }, (error) => { clearTimeout(timer); reject(error) })
  })
}

/** Pages: the live page when the network answers, else the saved app (every route is the same single page). */
async function page(request) {
  try {
    return await withTimeout(fetch(request), NETWORK_TIMEOUT_MS)
  } catch {
    const saved = await caches.match('/index.html', { cacheName: SHELL, ignoreVary: true })
    return saved ?? new Response('<h1>Offline</h1><p>Open this app once while online so it can be saved on this device.</p>', { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  }
}

/** Built files have a content hash in their name, so a saved copy is always right. */
async function cacheFirst(request, cacheName) {
  const saved = await caches.match(request, { ignoreVary: true })
  if (saved) return saved
  const response = await fetch(request)
  if (response.ok) await put(cacheName, request, response.clone())
  return response
}

async function staleWhileRevalidate(request, cacheName) {
  const saved = await caches.match(request, { ignoreVary: true })
  const fresh = fetch(request).then(async (response) => { if (response.ok) await put(cacheName, request, response.clone()); return response })
  if (saved) { fresh.catch(() => undefined); return saved }
  return fresh
}

/** API reads: network first. A slow network falls back to the saved copy but still refreshes it. */
async function apiRead(event, request, isSession) {
  const network = fetch(request).then(async (response) => {
    if (response.ok && (response.headers.get('content-type') ?? '').includes('application/json')) {
      const body = await response.clone().blob()
      const headers = new Headers(response.headers)
      headers.set('X-Rogueon-Saved-At', new Date().toISOString())
      await put(API, request, new Response(body, { status: response.status, statusText: response.statusText, headers }), MAX_API_ENTRIES)
    } else if (isSession && response.status === 401) {
      await caches.delete(API)
    } else if (isSession && response.status >= 500) {
      // The server is down, not the person signed out.
      throw new Error('server unavailable')
    }
    return response
  })
  event.waitUntil(network.catch(() => undefined))
  try {
    return await withTimeout(network, NETWORK_TIMEOUT_MS)
  } catch {
    const saved = await caches.match(request, { cacheName: API, ignoreVary: true })
    if (saved) return saved
    try { return await network } catch {
      return new Response(JSON.stringify({ error: { code: 'OFFLINE_NOT_SAVED', message: 'You are offline and this page was not opened on this device before, so there is nothing saved to show.' } }), {
        status: 503, headers: { 'Content-Type': 'application/json', 'X-Rogueon-Saved-At': 'none' },
      })
    }
  }
}

async function image(request) {
  const isQr = QR_PATH.test(new URL(request.url).pathname)
  const cacheName = isQr ? QR : IMAGES
  const saved = await caches.match(request, { cacheName, ignoreVary: true })
  if (saved) return saved
  try {
    const response = await fetch(request)
    if (response.ok || response.type === 'opaque') await put(cacheName, request, response.clone(), isQr ? MAX_QR_ENTRIES : MAX_IMAGE_ENTRIES)
    return response
  } catch {
    return new Response('', { status: 504 })
  }
}

async function put(cacheName, request, response, limit) {
  try {
    const cache = await caches.open(cacheName)
    await cache.put(request, response)
    if (limit) {
      // Oldest first: drop what is over the limit, but never who is signed in (the app could not open offline).
      const keys = (await cache.keys()).filter((key) => !SESSION_PATH.test(new URL(key.url).pathname))
      await Promise.all(keys.slice(0, Math.max(0, keys.length - limit)).map((key) => cache.delete(key)))
    }
  } catch {
    // Storage full or blocked: the app still works, it just saves less.
  }
}

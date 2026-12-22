import { useSyncExternalStore } from 'react'

/**
 * Is the server reachable, how old is the data on screen, and is a new version waiting?
 *
 * "Offline" is decided by one thing only: whether our own server answers. The browser's own flag
 * (navigator.onLine) and a single slow or failed request are hints that make the app check, never the
 * verdict: the flag can be false with working internet (VPN, firewall, virtual network cards, a phone that
 * woke up on another network), and the first request after sleep often goes into a dead connection.
 */
type PwaState = { offline: boolean; savedAt: string | null; updateReady: boolean; missing: boolean }

let state: PwaState = { offline: false, savedAt: null, updateReady: false, missing: false }
const listeners = new Set<() => void>()
let registration: ServiceWorkerRegistration | null = null
let onReconnect: () => void = () => undefined

const PROBE_URL = `${(import.meta.env.VITE_API_URL ?? 'http://localhost:3000').replace(/\/$/, '')}/api/v1/health`
const PROBE_TIMEOUTS_MS = [4_000, 7_000]
const OFFLINE_CHECK_MS = 10_000
const RELOAD_GAP_MS = 30_000

function set(next: Partial<PwaState>) {
  const merged = { ...state, ...next }
  if (merged.offline === state.offline && merged.savedAt === state.savedAt && merged.updateReady === state.updateReady && merged.missing === state.missing) return
  state = merged
  listeners.forEach((listener) => listener())
}

export function usePwa() {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => state)
}

/** Writes are refused only once the server is known to be out of reach; until then they are tried. */
export const isReadOnly = () => state.offline

function reached() {
  const back = state.offline
  set({ offline: false, savedAt: null, missing: false })
  if (back) { reloadedAt = Date.now(); onReconnect() }
}

async function serverAnswers() {
  for (const timeout of PROBE_TIMEOUTS_MS) {
    try {
      // no-store also keeps the service worker out of it, so this is never a saved answer.
      const response = await fetch(PROBE_URL, { cache: 'no-store', signal: AbortSignal.timeout(timeout) })
      if (response.ok) return true
    } catch { /* The second try gets a fresh connection if the first one was dead. */ }
    await new Promise((resolve) => setTimeout(resolve, 400))
  }
  return false
}

let reloadedAt = 0
let checking: Promise<boolean> | null = null
/** Asks the server itself, twice before giving up. Resolves to whether it answered. */
export function checkConnection(): Promise<boolean> {
  checking ??= serverAnswers().then((online) => {
    if (online) reached()
    else set({ offline: true })
    return online
  }).finally(() => { checking = null })
  return checking
}

/** Called by apiRequest with each answer. A live one proves we are online; a saved one is a reason to check. */
export function noteResponse(savedAt: string | null, status = 200) {
  if (!savedAt) { if (status < 500) reached(); return }
  set(savedAt === 'none' ? { missing: true } : { savedAt })
  void checkConnection().then((online) => {
    // The server is there, that one answer was just slow: replace the older data on screen, but not over and over.
    if (!online || Date.now() - reloadedAt < RELOAD_GAP_MS) return
    reloadedAt = Date.now()
    onReconnect()
  })
}

/** A new screen: forget that the last one had nothing saved. */
export function notePageChange() {
  set({ missing: false })
}

export function applyUpdate() {
  const waiting = registration?.waiting
  if (!waiting) { window.location.reload(); return }
  let reloaded = false
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; window.location.reload() } })
  waiting.postMessage({ type: 'SKIP_WAITING' })
}

export function registerPwa(reconnected: () => void) {
  onReconnect = reconnected
  const check = () => { void checkConnection() }
  window.addEventListener('online', check)
  window.addEventListener('offline', check)
  // A phone or laptop that slept gets no reliable event, so look again whenever the app comes to the front.
  window.addEventListener('pageshow', check)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check() })
  // Offline is never final: keep asking until the server answers, whatever the browser says about the network.
  window.setInterval(() => { if (state.offline) check() }, OFFLINE_CHECK_MS)
  // Ask the browser not to clear the queue, catalogue and photos when space runs low.
  void navigator.storage?.persist?.().catch(() => undefined)
  // Development serves unbundled files; the service worker is for built apps only.
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then((reg) => {
      registration = reg
      const watch = (worker: ServiceWorker | null) => worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) set({ updateReady: true })
      })
      if (reg.waiting && navigator.serviceWorker.controller) set({ updateReady: true })
      watch(reg.installing)
      reg.addEventListener('updatefound', () => watch(reg.installing))
      // Look for a new deploy every 30 minutes and whenever the app comes back to the front.
      window.setInterval(() => { reg.update().catch(() => undefined) }, 30 * 60_000)
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => undefined) })
    }).catch(() => undefined)
  })
}

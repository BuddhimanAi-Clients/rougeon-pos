import { useSyncExternalStore } from 'react'

/**
 * Installed-app state: offline (read-only), how old the saved data on screen is, and whether a new
 * version is waiting. "Offline" also covers a connection that is up but cannot reach the server: the
 * service worker then answers from saved data and marks it.
 */
type PwaState = { offline: boolean; savedAt: string | null; updateReady: boolean; missing: boolean }

let state: PwaState = { offline: typeof navigator !== 'undefined' && !navigator.onLine, savedAt: null, updateReady: false, missing: false }
const listeners = new Set<() => void>()
let registration: ServiceWorkerRegistration | null = null

function set(next: Partial<PwaState>) {
  const merged = { ...state, ...next }
  if (merged.offline === state.offline && merged.savedAt === state.savedAt && merged.updateReady === state.updateReady && merged.missing === state.missing) return
  state = merged
  listeners.forEach((listener) => listener())
}

export function usePwa() {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => state)
}

/**
 * Writes are refused only when the device itself is offline. When it is online but the server could not
 * be reached, a write is still tried: it either works (and clears the banner) or fails with a clear error.
 */
export const isReadOnly = () => typeof navigator !== 'undefined' && !navigator.onLine

/** Called by apiRequest with each answer: a saved copy means offline, a live one means back online. */
export function noteResponse(savedAt: string | null) {
  if (savedAt === 'none') set({ offline: true, missing: true })
  else if (savedAt) set({ offline: true, savedAt })
  else if (navigator.onLine) set({ offline: false, savedAt: null, missing: false })
}

/** A new screen: forget that the last one had nothing saved. */
export function notePageChange() {
  set({ missing: false })
}

/** Forget saved API data (called on sign-out; the service worker also does this itself). */
export function clearSavedData() {
  navigator.serviceWorker?.controller?.postMessage({ type: 'CLEAR_SAVED_DATA' })
}

export function applyUpdate() {
  const waiting = registration?.waiting
  if (!waiting) { window.location.reload(); return }
  let reloaded = false
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; window.location.reload() } })
  waiting.postMessage({ type: 'SKIP_WAITING' })
}

export function registerPwa(onReconnect: () => void) {
  window.addEventListener('online', () => { set({ offline: false }); onReconnect() })
  // Showing saved data while the device says it is online: try the server again every 30 seconds.
  window.setInterval(() => { if (state.offline && navigator.onLine) onReconnect() }, 30_000)
  window.addEventListener('offline', () => set({ offline: true }))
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

import { useQuery } from '@tanstack/react-query'
import { apiRequest } from './api'

/**
 * For numbers that must be current: refreshed every 10 seconds while the app is on screen, and at once when it is
 * opened or comes back to the front. The value on screen stays until the new one arrives. Offline, the service
 * worker answers with the last saved one.
 */
export const LIVE = { refetchInterval: 10_000, refetchOnWindowFocus: true, staleTime: 0 } as const

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kathmandu' })
const keyOf = (path: string) => `rogueon-last:${path}`

/** The last numbers this device showed today, so a dashboard opens with them instead of waiting on a slow connection. */
function recall<T>(path: string): T | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(keyOf(path)) ?? 'null') as { day: string; value: T } | null
    return saved?.day === today() ? saved.value : undefined
  } catch { return undefined }
}

function remember(path: string, value: unknown) {
  // Hand-picked dates are not kept: there is no end to them.
  if (path.includes('from=')) return
  try { localStorage.setItem(keyOf(path), JSON.stringify({ day: today(), value })) } catch { /* Storage full: it only opens a little slower. */ }
}

/** A live dashboard number. isPlaceholderData is true while it is still the remembered one. */
export function useLive<T>(queryKey: readonly unknown[], path: string) {
  return useQuery<T>({
    queryKey,
    queryFn: async () => { const value = await apiRequest<T>(path); remember(path, value); return value },
    placeholderData: () => recall<T>(path) as never,
    ...LIVE,
  })
}

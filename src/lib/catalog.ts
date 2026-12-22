import { queryOptions, useQuery, type QueryClient } from '@tanstack/react-query'
import type { CatalogProduct, PaymentQr, PosCustomer } from '../types/pos'
import { ApiError, apiRequest } from './api'
import { forgetValue, readValue, saveValue } from './offline-db'
import { copies } from './photo-copies'

/**
 * What the till needs to sell with no connection: the whole catalogue, its photos, the
 * customers and the payment QR.
 * Each is read from the server when it answers and from this device when it does not.
 */
const CATALOG = 'catalog'
const CUSTOMERS = 'customers'
const SERVER = 'server'
const PAYMENT_QR = 'payment-qr'
const PAGE_SIZE = 100

/** Past the service worker (it would answer with its own saved copy), and never waiting on a dead connection. */
export const live = (timeoutMs = 10_000): RequestInit => ({ cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) })

export const isUnreachable = (error: unknown) => error instanceof ApiError && (error.status === 0 || error.status >= 500)

/** Every page of a list. An answer cut off half way fails, so it can never replace a good saved copy. */
async function loadAll<T extends { id: string }>(path: string): Promise<T[]> {
  const byId = new Map<string, T>()
  for (let page = 1, pages = 1; page <= pages; page += 1) {
    const response = await apiRequest<{ data: T[]; pagination: { totalPages: number } }>(`${path}&limit=${PAGE_SIZE}&page=${page}`, live())
    if (!Array.isArray(response.data)) throw new ApiError(0)
    for (const item of response.data) byId.set(item.id, item)
    pages = response.pagination.totalPages
  }
  return [...byId.values()]
}

/** The server's answer, saved for later; or the saved copy when the server cannot be reached. */
export async function liveOrSaved<T>(key: string, load: () => Promise<T>): Promise<T> {
  let value: T
  try {
    value = await load()
  } catch (error) {
    if (!isUnreachable(error)) throw error
    const saved = await readValue<T>(key)
    if (!saved) throw error
    return saved.value
  }
  // No room to save is not a reason to stop selling.
  await saveValue(key, value).catch(() => undefined)
  return value
}

export const catalogQuery = queryOptions({
  queryKey: ['pos-catalog'],
  queryFn: () => liveOrSaved(CATALOG, () => loadAll<CatalogProduct>('/api/v1/products?channel=pos')),
  retry: false,
  gcTime: Infinity,
  refetchInterval: 60_000,
  refetchOnWindowFocus: true,
})

/** null: no QR is set up in Admin. */
export const paymentQrQuery = queryOptions({
  queryKey: ['pos-payment-qr'],
  queryFn: () => liveOrSaved<PaymentQr | null>(PAYMENT_QR, async () => {
    try {
      const { data } = await apiRequest<{ data: PaymentQr }>('/api/v1/pos/payment-qr', live())
      if (!data) throw new ApiError(0)
      return data
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null
      throw error
    }
  }),
  retry: false,
  gcTime: Infinity,
  staleTime: 60_000,
  refetchInterval: 5 * 60_000,
})

/** Every customer, with only what the till shows. Refreshed every five minutes. */
export const customersQuery = queryOptions({
  queryKey: ['pos-customer-book'],
  queryFn: () => liveOrSaved(CUSTOMERS, async () => (await loadAll<PosCustomer>('/api/v1/pos/customers?sort=name_asc'))
    .map(({ id, fullName, normalizedPhone, normalizedEmail, eligibleNetSpend, tierName, discountPercent }): PosCustomer => ({ id, fullName, normalizedPhone, normalizedEmail, eligibleNetSpend, tierName, discountPercent }))),
  retry: false,
  gcTime: Infinity,
  staleTime: 60_000,
  refetchInterval: 5 * 60_000,
})

/** An older server drops the customer from an offline sale, so the till asks before it attaches one. */
export const serverQuery = queryOptions({
  queryKey: ['pos-server'],
  queryFn: () => liveOrSaved(SERVER, async () => {
    const server = await apiRequest<{ offlineCustomers?: boolean; walkInSales?: boolean }>('/api/v1/pos', live())
    return { offlineCustomers: server.offlineCustomers === true, walkInSales: server.walkInSales === true }
  }),
  retry: false,
  gcTime: Infinity,
  staleTime: 60_000,
  refetchInterval: 5 * 60_000,
})

/** Personal details do not stay on a shared device after sign-out. */
export const forgetCustomers = () => forgetValue(CUSTOMERS)

export const useCatalog = () => useQuery(catalogQuery)
export const usePaymentQr = () => useQuery(paymentQrQuery)

/** Fills the screen from the saved copies while the live ones load. */
export async function restoreSaved(client: QueryClient) {
  // The catalogue used to live here, holding only the last search.
  localStorage.removeItem('rogueon-pos-catalog')
  const restore = async (key: string, queryKey: readonly unknown[]) => {
    const saved = await readValue(key)
    if (saved && client.getQueryData(queryKey) === undefined) client.setQueryData(queryKey, saved.value, { updatedAt: 1 })
  }
  await Promise.all([restore(CATALOG, catalogQuery.queryKey), restore(CUSTOMERS, customersQuery.queryKey), restore(PAYMENT_QR, paymentQrQuery.queryKey), restore(SERVER, serverQuery.queryKey)])
}

/** Every word must appear somewhere in the name, colour, category or a SKU. Works the same with no connection. */
export function searchCatalog(products: CatalogProduct[], search: string) {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return products
  return products.filter((product) => {
    const text = [product.name, product.category?.name, ...product.variants.flatMap((variant) => [variant.sku, variant.color])].join(' ').toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

const warmed = new Set<string>()
const loadPhoto = (src: string) => new Promise<boolean>((resolve) => {
  const photo = new Image()
  photo.onload = () => resolve(true)
  photo.onerror = () => resolve(false)
  photo.src = src
})

/** Loads each photo once, a few at a time, so the service worker has it saved before the connection drops. */
export async function warmPhotos(urls: string[]) {
  // Without the service worker in charge of this page nothing would be saved.
  if (!navigator.serviceWorker?.controller) return
  const waiting = [...new Set(urls)].filter((url) => !warmed.has(url))
  waiting.forEach((url) => warmed.add(url))
  const next = async () => {
    for (let url = waiting.shift(); url; url = waiting.shift()) {
      const copy = copies(url, 'small')?.src
      // Same choice as <Img size="small">: the small copy, or the original where there is none.
      const loaded = (copy && await loadPhoto(copy)) || await loadPhoto(url)
      if (!loaded) warmed.delete(url)
    }
  }
  await Promise.all(Array.from({ length: 4 }, next))
}

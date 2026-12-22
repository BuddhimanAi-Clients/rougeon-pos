import { useMemo } from 'react'
import { useQuery, type QueryClient } from '@tanstack/react-query'
import type { CustomerInput, PosCustomer, QueuedCustomer } from '../types/pos'
import { ApiError, apiRequest } from './api'
import { customersQuery, isUnreachable, live } from './catalog'
import { listQueuedCustomers, putQueuedCustomer } from './offline-db'

export const CUSTOMER_QUEUE_KEY = ['customer-queue']
export const isLocal = (id: string) => id.startsWith('local:')

/** The server's rule (normalizeNepalPhone): a Nepal mobile number, with or without +977. */
export function nepalPhone(phone: string) {
  const compact = phone.trim().replace(/[\s().-]/g, '')
  const number = compact.startsWith('+977') ? compact.slice(4) : compact.startsWith('977') && compact.length === 13 ? compact.slice(3) : compact
  return /^9\d{9}$/.test(number) ? `+977${number}` : null
}

const asCustomer = ({ localId, input, serverId }: QueuedCustomer): PosCustomer => ({
  id: serverId ?? localId, fullName: input.fullName.trim(), normalizedPhone: nepalPhone(input.phone) ?? input.phone, normalizedEmail: input.email.trim().toLowerCase(), pending: !serverId,
})

export const useCustomerQueue = () => useQuery({ queryKey: CUSTOMER_QUEUE_KEY, queryFn: listQueuedCustomers, networkMode: 'always', staleTime: 0 }).data ?? []

/** Everyone this device knows: the saved customer list and those registered here while offline. */
export function useCustomerBook() {
  const saved = useQuery(customersQuery).data
  const queued = useQuery({ queryKey: CUSTOMER_QUEUE_KEY, queryFn: listQueuedCustomers, networkMode: 'always', staleTime: 0 }).data
  return useMemo(() => {
    const known = new Set(saved?.map((customer) => customer.normalizedPhone))
    return [...(queued ?? []).map(asCustomer).filter((customer) => !known.has(customer.normalizedPhone)), ...(saved ?? [])]
  }, [saved, queued])
}

/** By name, phone or email. Phone numbers match however they are typed. */
export function searchCustomers(customers: PosCustomer[], search: string) {
  const term = search.trim().toLowerCase()
  const digits = /^[\d\s+().-]+$/.test(term) ? term.replace(/\D/g, '') : ''
  return customers.filter((customer) => customer.fullName.toLowerCase().includes(term) || customer.normalizedEmail?.includes(term) || (digits.length > 0 && customer.normalizedPhone?.replace(/\D/g, '').includes(digits)))
}

/** Registers a customer on the server, or on this device when the server does not answer. */
export async function registerCustomer(client: QueryClient, input: CustomerInput, offline: boolean): Promise<PosCustomer> {
  if (!offline) {
    try {
      const { data } = await apiRequest<{ data: PosCustomer }>('/api/v1/pos/customers', { method: 'POST', body: JSON.stringify(input), signal: AbortSignal.timeout(15_000) })
      if (!data?.id) throw new ApiError(0)
      void client.invalidateQueries({ queryKey: customersQuery.queryKey })
      return data
    } catch (error) {
      // If the lost answer was in fact a yes, sending it again finds the same customer by phone.
      if (!isUnreachable(error)) throw error
    }
  }
  const queued: QueuedCustomer = { localId: `local:${crypto.randomUUID()}`, createdAt: new Date().toISOString(), input }
  await putQueuedCustomer(queued)
  await client.invalidateQueries({ queryKey: CUSTOMER_QUEUE_KEY })
  return asCustomer(queued)
}

/** Sends a customer registered offline and returns the server's id. Repeating it is safe. */
export async function sendCustomer(localId: string): Promise<string> {
  const queued = (await listQueuedCustomers()).find((customer) => customer.localId === localId)
  if (!queued) throw new ApiError(404, { message: 'This customer is no longer on this device.' })
  if (queued.serverId) return queued.serverId
  const saved = async (serverId: string) => { const { lastError: _, ...rest } = queued; await putQueuedCustomer({ ...rest, serverId }); return serverId }
  try {
    const { data } = await apiRequest<{ data: PosCustomer }>('/api/v1/pos/customers', { method: 'POST', body: JSON.stringify(queued.input), signal: AbortSignal.timeout(15_000) })
    if (!data?.id) throw new ApiError(0)
    return await saved(data.id)
  } catch (error) {
    if (isUnreachable(error) || !(error instanceof ApiError)) throw error
    if (error.status === 409) {
      // Already registered: by an earlier try whose answer was lost, on another till, or on the website.
      const phone = nepalPhone(queued.input.phone)
      const { data } = await apiRequest<{ data: PosCustomer[] }>(`/api/v1/pos/customers?limit=5&search=${encodeURIComponent(phone ?? queued.input.phone)}`, live())
      const match = data.find((customer) => customer.normalizedPhone === phone)
      if (match) return saved(match.id)
    }
    // Signed out is not the customer's fault: keep it ready for the next try.
    if (error.status !== 401 && error.status !== 403) await putQueuedCustomer({ ...queued, lastError: { code: error.code ?? 'REFUSED', message: error.message } })
    throw error
  }
}

import { useQuery, type QueryClient } from '@tanstack/react-query'
import type { QueuedSale, Sale, SaleItemInput, SaleListItem, SyncResult } from '../types/pos'
import { ApiError, apiRequest } from './api'
import { customersQuery, isUnreachable, live } from './catalog'
import { deleteQueuedCustomer, deleteQueuedSale, listQueuedCustomers, listQueuedSales, updateQueuedSale } from './offline-db'
import { CUSTOMER_QUEUE_KEY, isLocal, sendCustomer } from './customers'

export const QUEUE_KEY = ['sale-queue']
const BATCH_SIZE = 20

/** Sales made on this device that the server does not have yet. */
export const useSaleQueue = () => useQuery({ queryKey: QUEUE_KEY, queryFn: listQueuedSales, networkMode: 'always', staleTime: 0, refetchOnWindowFocus: true }).data ?? []

export const belongsTo = (sale: QueuedSale, staffId: string | undefined) => !sale.staffId || sale.staffId === staffId

/** The time of this person's newest sale on the server; anything later was made after this moment. */
export async function newestSaleTime() {
  const { data } = await apiRequest<{ data: SaleListItem[] }>('/api/v1/pos/sales?limit=1', live())
  if (!Array.isArray(data)) throw new ApiError(0)
  return data[0]?.createdAt ?? null
}

const sameItems = (left: SaleItemInput[], right: SaleItemInput[]) =>
  left.length === right.length && left.every((item) => right.some((other) => other.variantId === item.variantId && other.qty === item.qty))

/** After an attempt that got no answer: did the server record it anyway? */
export async function findRecordedSale(after: string | null, items: SaleItemInput[]): Promise<Sale | null> {
  const { data } = await apiRequest<{ data: SaleListItem[] }>('/api/v1/pos/sales?limit=20', live())
  if (!Array.isArray(data)) throw new ApiError(0)
  for (const { id } of data.filter((sale) => !after || sale.createdAt > after)) {
    const { data: sale } = await apiRequest<{ data: Sale }>(`/api/v1/pos/sales/${id}`, live())
    // A sale with a clientSaleId came from the queue, so it is not that attempt.
    if (!sale.clientSaleId && sameItems(sale.items, items)) return sale
  }
  return null
}

export type SyncOutcome = { customers: number; synced: number; failed: number; review: number; repriced: number }

const send = async (sales: QueuedSale[]) => {
  const { data } = await apiRequest<{ data: { results: SyncResult[] } }>('/api/v1/pos/sync', {
    method: 'POST',
    signal: AbortSignal.timeout(60_000),
    body: JSON.stringify({ sales: sales.map(({ clientSaleId, occurredAt, items, paymentMethod, split, customer, walkInName, walkInPhone, discountWaiverReason }) => ({
      clientSaleId, occurredAt, items, paymentMethod,
      ...(split ? { split } : {}),
      ...(customer ? { customerProfileId: customer.id } : { ...(walkInName ? { walkInName } : {}), ...(walkInPhone ? { walkInPhone } : {}) }),
      ...(discountWaiverReason ? { applyMembershipDiscount: false, discountWaiverReason } : {}),
    })) }),
  })
  if (!data?.results) throw new ApiError(0)
  return data.results
}

/** No answer, or signed out: nothing is wrong with the sale or customer itself, so leave them all for the next run. */
const mustStop = (error: unknown) => isUnreachable(error) || (error instanceof ApiError && (error.status === 401 || error.status === 403))

async function sendQueue(staffId: string, retryFailed: boolean): Promise<SyncOutcome> {
  const outcome: SyncOutcome = { customers: 0, synced: 0, failed: 0, review: 0, repriced: 0 }
  // Customers first: their sales need the id the server gives them.
  for (const customer of await listQueuedCustomers()) {
    if (customer.serverId || (customer.lastError && !retryFailed)) continue
    // A refused customer keeps its error and shows in Sync status; no answer stops the whole run.
    try { await sendCustomer(customer.localId); outcome.customers += 1 } catch (error) { if (mustStop(error)) throw error; outcome.failed += 1 }
  }
  const waiting: QueuedSale[] = []
  for (const original of await listQueuedSales()) {
    let sale = original
    if (!belongsTo(sale, staffId)) continue
    // A refused sale waits for a person; a server hiccup is simply tried again.
    if (sale.lastError && !retryFailed && sale.lastError.code !== 'POS_SYNC_FAILED') continue
    if (sale.customer && isLocal(sale.customer.id)) {
      try {
        sale = { ...sale, customer: { ...sale.customer, id: await sendCustomer(sale.customer.id) } }
        await updateQueuedSale(sale)
      } catch (error) {
        if (mustStop(error) || !(error instanceof ApiError)) throw error
        await updateQueuedSale({ ...sale, lastError: { code: 'CUSTOMER_NOT_SAVED', message: `${sale.customer!.name} could not be registered. ${error.message}` } })
        outcome.failed += 1
        continue
      }
    }
    if (sale.maybeSavedAfter !== undefined && await findRecordedSale(sale.maybeSavedAfter, sale.items)) {
      await deleteQueuedSale(sale.clientSaleId)
      outcome.synced += 1
    } else waiting.push(sale)
  }
  const deliver = async (batch: QueuedSale[]) => {
    let results: SyncResult[]
    try {
      results = await send(batch)
    } catch (error) {
      // One malformed sale makes the server refuse the whole batch: send them one by one so it cannot hold up the rest.
      if (!(error instanceof ApiError) || ![400, 413, 422].includes(error.status)) throw error
      if (batch.length > 1) { for (const sale of batch) await deliver([sale]); return }
      results = [{ index: 0, status: 'failed', error: { code: error.code ?? 'REFUSED', message: error.message } }]
    }
    for (const result of results) {
      const queued = batch[result.index]
      if (!queued) continue
      if (result.status === 'synced') {
        await deleteQueuedSale(queued.clientSaleId)
        outcome.synced += 1
        if (result.needsReview) outcome.review += 1
        if (Number(result.sale.total) !== Number(queued.previewTotal)) outcome.repriced += 1
      } else {
        await updateQueuedSale({ ...queued, lastError: result.error })
        outcome.failed += 1
      }
    }
  }
  for (let start = 0; start < waiting.length; start += BATCH_SIZE) await deliver(waiting.slice(start, start + BATCH_SIZE))
  // Forget sent customers once nothing here can still point at them.
  const inUse = new Set((await listQueuedSales()).map((sale) => sale.customer?.id))
  const dayAgo = new Date(Date.now() - 86_400_000).toISOString()
  for (const customer of await listQueuedCustomers()) if (customer.serverId && customer.createdAt < dayAgo && !inUse.has(customer.localId)) await deleteQueuedCustomer(customer.localId)
  return outcome
}

let running: Promise<SyncOutcome> | null = null

/**
 * Sends the waiting sales. Safe to call at any time and to repeat: one run at a time across tabs, and the
 * server knows each clientSaleId, so a sale whose answer was lost is not recorded twice.
 */
export function syncQueue(client: QueryClient, staffId: string, retryFailed = false): Promise<SyncOutcome> {
  running ??= (async () => {
    const run = () => sendQueue(staffId, retryFailed)
    try {
      return await (navigator.locks ? navigator.locks.request('rogueon-pos-sync', run) : run())
    } finally {
      running = null
      await client.invalidateQueries({ queryKey: QUEUE_KEY })
      await client.invalidateQueries({ queryKey: CUSTOMER_QUEUE_KEY })
      void client.invalidateQueries({ queryKey: ['pos-catalog'] })
      void client.invalidateQueries({ queryKey: customersQuery.queryKey })
    }
  })()
  return running
}

export function describeSync({ customers, synced, failed, review, repriced }: SyncOutcome) {
  const count = (number: number) => `${number} offline sale${number === 1 ? '' : 's'}`
  return [
    customers && `${customers} new customer${customers === 1 ? '' : 's'} saved`,
    synced && `${count(synced)} sent`,
    failed && `${failed} could not be sent, see Sync status`,
    review && `${review} went below stock and ${review === 1 ? 'needs' : 'need'} an admin to check`,
    repriced && `${repriced} saved at a different price than charged, check History`,
  ].filter(Boolean).join('. ')
}

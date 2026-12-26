import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Cloud, CloudOff, RefreshCw, Trash2, UserPlus, UserX } from 'lucide-react'
import { toast } from 'sonner'
import { authClient } from '../lib/auth-client'
import { useCatalog, usePaymentQr } from '../lib/catalog'
import { useCustomerBook, useCustomerQueue, CUSTOMER_QUEUE_KEY } from '../lib/customers'
import { deleteQueuedCustomer, deleteQueuedSale, updateQueuedSale } from '../lib/offline-db'
import { usePwa } from '../lib/pwa'
import { belongsTo, describeSync, QUEUE_KEY, syncQueue, useSaleQueue } from '../lib/sale-queue'
import type { QueuedSale } from '../types/pos'
import { dateTime } from '../lib/time'

const money = new Intl.NumberFormat('en-NP', { style: 'currency', currency: 'NPR', maximumFractionDigits: 0 })
const units = (sale: QueuedSale) => sale.items.reduce((total, item) => total + item.qty, 0)

export function SyncPage() {
  const client = useQueryClient()
  const { offline } = usePwa()
  const queue = useSaleQueue()
  const products = useCatalog().data?.length ?? 0
  const qr = usePaymentQr().data
  const staffId = authClient.useSession().data?.user.id
  const [removing, setRemoving] = useState<QueuedSale | null>(null)
  const mine = queue.filter((sale) => belongsTo(sale, staffId))
  const customers = useCustomerQueue().filter((customer) => !customer.serverId)
  const book = useCustomerBook().length
  const total = queue.reduce((sum, sale) => sum + Number(sale.previewTotal), 0)
  const sync = useMutation({
    mutationFn: () => syncQueue(client, staffId!, true),
    onSuccess: (outcome) => { const text = describeSync(outcome); if (outcome.failed || outcome.review || outcome.repriced) toast.warning(text, { duration: 12_000 }); else if (text) toast.success(text) },
    onError: (error) => toast.error(`${error.message} The sales are still saved here.`),
  })
  /** For a sale held up by its customer: the money and stock are recorded, only the member link is lost. */
  async function withoutCustomer(sale: QueuedSale) {
    await updateQueuedSale({ ...sale, customer: undefined, discountWaiverReason: undefined, lastError: undefined })
    await client.invalidateQueries({ queryKey: QUEUE_KEY })
    if (!offline) sync.mutate()
  }
  return <main className="admin-page"><header className="admin-page-head"><div><p>THIS DEVICE</p><h1>SYNC STATUS</h1><span>Offline sales are saved on this device and send themselves when the internet is back.</span></div><button className="admin-primary" disabled={offline || !staffId || !(mine.length + customers.length) || sync.isPending} onClick={() => sync.mutate()}><RefreshCw />{sync.isPending ? 'Sending…' : 'Send now'}</button></header>
    <section className="metric-grid sync-metrics">
      <article className="metric-primary"><div><RefreshCw /><span>Waiting to send</span></div><strong>{queue.length + customers.length}</strong><small>{queue.length || customers.length ? [queue.length && `${queue.length} ${queue.length === 1 ? 'sale' : 'sales'}, ${money.format(total)}`, customers.length && `${customers.length} new ${customers.length === 1 ? 'customer' : 'customers'}`].filter(Boolean).join(' · ') : 'Nothing waiting'}</small></article>
      <article><div>{offline ? <CloudOff /> : <Cloud />}<span>Connection</span></div><strong>{offline ? 'Offline' : 'Online'}</strong><small>{offline ? 'You can still sell' : 'Sales go straight to the server'}</small></article>
      <article><div><CheckCircle2 /><span>Saved for offline</span></div><strong>{products} products</strong><small>{book} customers · payment QR {qr ? 'saved' : 'not set up'}</small></article>
    </section>
    <section className="admin-panel"><header><div><p>OFFLINE QUEUE</p><h2>Sales on this device</h2></div><strong>{queue.length}</strong></header>
      {queue.length ? <div className="queue-list">{queue.map((sale) => <article key={sale.clientSaleId}>
        {sale.lastError ? <AlertTriangle className="failed" /> : <CloudOff />}
        <div><strong>{sale.previewItems.map((item) => `${item.productName} ${item.size}${item.qty > 1 ? ` ×${item.qty}` : ''}`).join(', ')}</strong><small>{sale.customer ? `${sale.customer.name} · ` : ''}{dateTime(sale.occurredAt)} · {units(sale)} {units(sale) === 1 ? 'unit' : 'units'} · {sale.paymentMethod.toUpperCase()}</small>
          {sale.lastError && <em>Not accepted: {sale.lastError.message}</em>}
          {!belongsTo(sale, staffId) && <em>Made by {sale.staffName ?? 'another account'}. It sends when they sign in here.</em>}</div>
        <b>{money.format(Number(sale.previewTotal))}</b>
        {sale.customer && sale.lastError && <button className="admin-secondary" onClick={() => { void withoutCustomer(sale) }}><UserX />Send without customer</button>}
        <button className="queue-remove" aria-label="Remove this sale from the device" onClick={() => setRemoving(sale)}><Trash2 /></button>
      </article>)}</div> : <div className="admin-empty compact"><CheckCircle2 /><h2>ALL SENT</h2><p>No offline sales are waiting on this device.</p></div>}
    </section>
    {customers.length > 0 && <section className="admin-panel sync-customers"><header><div><p>NEW CUSTOMERS</p><h2>Waiting to be registered</h2></div><strong>{customers.length}</strong></header>
      <div className="queue-list">{customers.map((customer) => <article key={customer.localId}>
        {customer.lastError ? <AlertTriangle className="failed" /> : <UserPlus />}
        <div><strong>{customer.input.fullName}</strong><small>{customer.input.phone} · {customer.input.email}</small>{customer.lastError && <em>Not accepted: {customer.lastError.message}</em>}</div>
        {customer.lastError && !queue.some((sale) => sale.customer?.id === customer.localId) && <button className="queue-remove" aria-label={`Remove ${customer.input.fullName}`} onClick={async () => { await deleteQueuedCustomer(customer.localId); await client.invalidateQueries({ queryKey: CUSTOMER_QUEUE_KEY }) }}><Trash2 /></button>}
      </article>)}</div>
    </section>}
    {removing && <div className="admin-modal-backdrop" role="dialog" aria-modal="true" aria-label="Remove offline sale"><section className="admin-modal small"><header><div><p>CANNOT BE UNDONE</p><h2>Remove this sale?</h2></div></header>
      <div className="modal-body"><p>{units(removing)} {units(removing) === 1 ? 'unit' : 'units'} for {money.format(Number(removing.previewTotal))} was never sent. If you remove it, it will not be in the sales or the stock count.</p><footer><button className="admin-secondary" onClick={() => setRemoving(null)}>Keep it</button><button className="admin-danger" onClick={async () => { await deleteQueuedSale(removing.clientSaleId); setRemoving(null); await client.invalidateQueries({ queryKey: QUEUE_KEY }) }}><Trash2 />Remove</button></footer></div>
    </section></div>}
  </main>
}

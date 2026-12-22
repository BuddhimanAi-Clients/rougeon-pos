import { Check, CloudOff, Printer, ReceiptText, RotateCcw } from 'lucide-react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { areaLabel } from '../lib/delivery'
import type { QueuedSale, Sale } from '../types/pos'

type SuccessState = { kind: 'synced'; sale: Sale } | { kind: 'queued'; queued: QueuedSale }
const money = new Intl.NumberFormat('en-NP', { style: 'currency', currency: 'NPR', maximumFractionDigits: 0 })

export function SaleSuccessPage() {
  const state = useLocation().state as SuccessState | null
  if (!state) return <Navigate to="/sale" replace />
  const synced = state.kind === 'synced'
  const reference = synced ? state.sale.saleNumber : state.queued.clientSaleId
  const total = synced ? state.sale.total : state.queued.previewTotal
  const parcel = synced ? state.sale.delivery ?? null : null
  const pr = synced && state.sale.manualDiscountKind === 'pr'
  return <main className="sale-success"><section className={`success-icon ${synced ? '' : 'queued'}`}>{synced ? <Check /> : <CloudOff />}</section><p>{parcel ? 'PR PARCEL CREATED' : pr ? 'PR GIVEAWAY RECORDED' : synced ? 'TRANSACTION COMPLETE' : 'SAVED ON THIS DEVICE'}</p><h1>{parcel ? 'READY\nTO PACK.' : pr ? 'GIFT\nRECORDED.' : synced ? 'SALE\nCOMPLETE.' : 'SALE\nSAVED.'}</h1><div className="success-reference"><span>{parcel ? 'Parcel number' : synced ? 'Sale number' : 'Offline reference'}</span><strong>{parcel?.orderNumber ?? reference}</strong></div><div className="success-total"><span>{parcel ? `Going to ${parcel.name}, ${areaLabel(parcel.branch)} · receiver pays` : pr ? `Given to ${state.sale.prRecipient ?? 'recipient'} · stock reduced` : 'Total charged'}</span><strong>{money.format(Number(total))}</strong></div>{parcel && <ol className="parcel-next"><li><b>Now</b>Print the slip and keep it with the items.</li><li><b>Next</b>The admin packs it and books Nepal Can Move.</li><li><b>After</b>Follow it any time in Sales history.</li></ol>}<div className="success-actions"><Link className="admin-primary" to="/sale"><RotateCcw /> New sale</Link>{synced ? <Link className="admin-secondary" to={`/receipt/${state.sale.id}`}><ReceiptText /> View receipt</Link> : <Link className="admin-secondary" to="/sync"><CloudOff /> View waiting sales</Link>}{synced && <Link className="admin-secondary" to={`/receipt/${state.sale.id}?print=1`}><Printer /> {parcel ? 'Print packing slip' : 'Print receipt'}</Link>}</div>{!synced && <small>It sends itself when the internet is back. Keep this app installed and signed in until then.</small>}</main>
}

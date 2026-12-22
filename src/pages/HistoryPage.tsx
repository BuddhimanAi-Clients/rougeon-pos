import { useQuery } from '@tanstack/react-query'
import { ArrowRight, ScanLine } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { parcelStatus } from '../lib/pr-delivery'
import { apiRequest } from '../lib/api'
import { LIVE } from '../lib/live'
import type { SaleListItem } from '../types/pos'

type SalesResponse = { data: SaleListItem[]; pagination: { page: number; limit: number; total: number; totalPages: number } }
const money = new Intl.NumberFormat('en-NP', { style: 'currency', currency: 'NPR', maximumFractionDigits: 0 })

export function HistoryPage() {
  const [params, setParams] = useSearchParams()
  const page = Number(params.get('page') ?? 1)
  const sales = useQuery({ queryKey: ['pos-sales', page], queryFn: () => apiRequest<SalesResponse>(`/api/v1/pos/sales?page=${page}&limit=20`), ...LIVE })
  return <main className="admin-page"><header className="admin-page-head"><div><p>TRANSACTION LOG</p><h1>SALES HISTORY</h1><span>Sales recorded under your name, newest first.</span></div></header>
    {sales.isPending ? <div className="admin-loading">Loading transactions…</div> : sales.data?.data.length ? <>
      <div className="admin-data-table pos-history-table"><div className="admin-table-head"><span>Sale</span><span>Payment</span><span>Total</span><span>Review</span><span /></div>
        {sales.data.data.map((sale) => <Link to={`/history/${sale.id}`} key={sale.id}>
          <div><strong>{sale.saleNumber}</strong><small>{new Date(sale.createdAt).toLocaleString()}</small>{sale.manualDiscountKind === 'pr' && <small className="pos-kind pr">PR · {sale.prRecipient}{sale.delivery ? ` · ${parcelStatus[sale.delivery.status]}` : ''}</small>}</div>
          {sale.manualDiscountKind === 'pr' ? <em className="admin-status pr">PR gift</em> : sale.paymentMethod === 'split' ? <div className="split-cell"><em className="admin-status warning">split</em>{sale.qrAmount && <small>QR {money.format(Number(sale.qrAmount ?? 0))} + cash {money.format(Number(sale.cashAmount ?? 0))}</small>}</div> : <em className="admin-status neutral">{sale.paymentMethod}</em>}
          <strong>{money.format(Number(sale.total))}</strong>
          {sale.needsReview ? <em className="admin-status warning">review</em> : <em className="admin-status active">clear</em>}<ArrowRight />
        </Link>)}
      </div>
      <nav className="pos-pagination"><button className="admin-secondary" disabled={page <= 1} onClick={() => setParams({ page: String(page - 1) })}>Previous</button><span>{page} / {sales.data.pagination.totalPages}</span><button className="admin-secondary" disabled={page >= sales.data.pagination.totalPages} onClick={() => setParams({ page: String(page + 1) })}>Next</button></nav>
    </> : <div className="admin-empty"><ScanLine /><h2>NO SALES YET</h2><p>Completed sales from this account appear here.</p><Link className="admin-secondary" to="/sale">Start a sale</Link></div>}
  </main>
}

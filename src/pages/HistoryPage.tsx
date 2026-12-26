import { useQuery } from '@tanstack/react-query'
import { ArrowRight, ScanLine } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { parcelStatus } from '../lib/pr-delivery'
import { apiRequest } from '../lib/api'
import { authClient } from '../lib/auth-client'
import { LIVE } from '../lib/live'
import type { SaleListItem } from '../types/pos'
import { dateTime } from '../lib/time'

type SalesResponse = { data: SaleListItem[]; pagination: { page: number; limit: number; total: number; totalPages: number } }
const money = new Intl.NumberFormat('en-NP', { style: 'currency', currency: 'NPR', maximumFractionDigits: 0 })

export function HistoryPage() {
  const [params, setParams] = useSearchParams()
  const page = Number(params.get('page') ?? 1)
  const unknown = params.get('customer') === 'unknown'
  const isAdmin = (authClient.useSession().data?.user as { role?: string } | undefined)?.role === 'admin'
  const sales = useQuery({ queryKey: ['pos-sales', page, unknown], queryFn: () => apiRequest<SalesResponse>(`/api/v1/pos/sales?page=${page}&limit=20${unknown ? '&customer=unknown' : ''}`), ...LIVE })
  const goTo = (next: number) => setParams({ ...(unknown ? { customer: 'unknown' } : {}), page: String(next) })
  return <main className="admin-page"><header className="admin-page-head"><div><p>TRANSACTION LOG</p><h1>SALES HISTORY</h1><span>{unknown ? isAdmin ? 'Every cashier\'s sales without customer details. Open one to add them.' : 'Your sales without customer details. An admin can add them.' : 'Sales recorded under your name, newest first.'}</span></div></header>
    <div className="history-filter" role="group" aria-label="Which sales"><button type="button" aria-pressed={!unknown} onClick={() => setParams({})}>All sales</button><button type="button" aria-pressed={unknown} onClick={() => setParams({ customer: 'unknown' })}>Unknown customers</button></div>
    {sales.isPending ? <div className="admin-loading">Loading transactions…</div> : sales.data?.data.length ? <>
      <div className="admin-data-table pos-history-table"><div className="admin-table-head"><span>Sale</span><span>Payment</span><span>Total</span><span>Review</span><span /></div>
        {sales.data.data.map((sale) => <Link to={`/history/${sale.id}`} key={sale.id}>
          <div><strong>{sale.saleNumber}</strong><small>{dateTime(sale.createdAt)}</small>{sale.manualDiscountKind !== 'pr' && sale.customerProfileId !== undefined && <small className={sale.customerProfile ? '' : 'pos-kind unknown'}>{sale.customerProfile?.fullName ?? (sale.walkInName ? `${sale.walkInName} · no details` : 'Unknown customer')}{unknown && isAdmin && sale.cashierName ? ` · sold by ${sale.cashierName}` : ''}{sale.recordedAt ? ' · added later' : ''}</small>}{sale.manualDiscountKind === 'pr' && <small className="pos-kind pr">PR · {sale.prRecipient}{sale.delivery ? ` · ${parcelStatus[sale.delivery.status]}` : ''}</small>}</div>
          {sale.manualDiscountKind === 'pr' ? <em className="admin-status pr">PR gift</em> : sale.paymentMethod === 'split' ? <div className="split-cell"><em className="admin-status warning">split</em>{sale.qrAmount && <small>QR {money.format(Number(sale.qrAmount ?? 0))} + cash {money.format(Number(sale.cashAmount ?? 0))}</small>}</div> : <em className="admin-status neutral">{sale.paymentMethod}</em>}
          <strong>{money.format(Number(sale.total))}</strong>
          {sale.needsReview ? <em className="admin-status warning">review</em> : <em className="admin-status active">clear</em>}<ArrowRight />
        </Link>)}
      </div>
      <nav className="pos-pagination"><button className="admin-secondary" disabled={page <= 1} onClick={() => goTo(page - 1)}>Previous</button><span>{page} / {sales.data.pagination.totalPages}</span><button className="admin-secondary" disabled={page >= sales.data.pagination.totalPages} onClick={() => goTo(page + 1)}>Next</button></nav>
    </> : <div className="admin-empty"><ScanLine /><h2>{unknown ? 'NOTHING TO FILL IN' : 'NO SALES YET'}</h2><p>{unknown ? 'Every sale has its customer.' : 'Completed sales from this account appear here.'}</p><Link className="admin-secondary" to="/sale">Start a sale</Link></div>}
  </main>
}

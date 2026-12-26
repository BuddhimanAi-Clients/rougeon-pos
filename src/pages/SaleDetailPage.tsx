import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, CalendarClock, CreditCard, ReceiptText, UserRound, UserRoundPlus, UserRoundX } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { AddCustomerDialog } from '../components/AddCustomerDialog'
import { PrParcel } from '../components/PrParcel'
import { apiRequest } from '../lib/api'
import { authClient } from '../lib/auth-client'
import type { Sale } from '../types/pos'
import { dateTime } from '../lib/time'

const money = new Intl.NumberFormat('en-NP', { style: 'currency', currency: 'NPR', maximumFractionDigits: 0 })
export function SaleDetailPage() {
  const { saleId = '' } = useParams()
  const [adding, setAdding] = useState(false)
  const isAdmin = (authClient.useSession().data?.user as { role?: string } | undefined)?.role === 'admin'
  const query = useQuery({ queryKey: ['pos-sale', saleId], queryFn: async () => (await apiRequest<{ data: Sale }>(`/api/v1/pos/sales/${saleId}`)).data })
  if (query.isPending) return <div className="admin-loading">Loading sale…</div>
  if (query.isError || !query.data) return <div className="admin-empty"><h2>SALE NOT FOUND</h2><Link to="/history">Return to history</Link></div>
  const sale = query.data
  const manual = Number(sale.manualDiscountAmount ?? 0)
  return <main className="admin-page"><Link className="admin-back" to="/history"><ArrowLeft />History</Link>
    <header className="admin-page-head sale-number-head"><div><p>{dateTime(sale.createdAt)}</p><h1>{sale.saleNumber}</h1><span>{sale.clientSaleId ? 'Made offline, sent later' : 'Live counter sale'} · {sale.cashierName}</span></div><Link className="admin-primary" to={`/receipt/${sale.id}`}><ReceiptText />Open receipt</Link></header>
    {sale.needsReview && <div className="review-banner"><AlertTriangle /><div><strong>This sale needs an admin to check it.</strong><span>Stock went below zero, or a split payment did not add up.</span></div></div>}
    {sale.recordedAt && <div className="review-banner past-banner"><CalendarClock /><div><strong>Added later by {sale.recordedByName ?? 'an admin'}.</strong><span>Entered on {dateTime(sale.recordedAt)} for the date above.</span></div></div>}
    {sale.delivery && <PrParcel delivery={sale.delivery} />}
    <div className="admin-two-column pos-detail-grid">
      <section className="admin-panel"><header><h2>Receipt items</h2><ReceiptText /></header>
        <div className="receipt-lines"><div><span>Item</span><span>Qty</span><span>Unit price</span><span>Total</span></div>{sale.items.map((item) => <article key={item.id}><div><strong>{item.productName}</strong><small>{item.variantSku} · {item.variantSize} / {item.variantColor}{item.saleName ? ` · ${item.saleName}` : ''}</small></div><span>{item.qty}</span><span>{item.originalPrice && <><s>{money.format(Number(item.originalPrice))}</s> </>}{money.format(Number(item.price))}</span><strong>{money.format(Number(item.price) * item.qty)}</strong></article>)}</div>
        <div className="order-totals"><p><span>Subtotal</span><strong>{money.format(Number(sale.subtotal))}</strong></p>{Number(sale.merchandiseDiscount ?? 0) > 0 && <p><span>Member discount</span><strong>−{money.format(Number(sale.merchandiseDiscount))}</strong></p>}{manual > 0 && <p><span>{sale.manualDiscountKind === 'pr' ? 'PR giveaway (100%)' : 'Discount'}</span><strong>−{money.format(manual)}</strong></p>}<p><span>Total</span><strong>{money.format(Number(sale.total))}</strong></p></div>
      </section>
      <aside className="order-detail-side">{sale.manualDiscountKind !== 'pr' && <section className="admin-panel"><header><h2>Customer</h2>{sale.customerProfile ? <UserRound /> : <UserRoundX />}</header>
        {sale.customerProfile ? <div className="meta-stack"><strong>{sale.customerProfile.fullName}</strong><span>{sale.customerProfile.normalizedPhone?.replace('+977', '')}</span></div>
          : <div className="meta-stack"><strong>{sale.walkInName ?? 'Unknown customer'}</strong><span>{sale.walkInPhone?.replace('+977', '') ?? 'No details were given.'}</span>{isAdmin ? <button type="button" className="admin-primary add-customer-button" onClick={() => setAdding(true)}><UserRoundPlus />Add their details</button> : <span>An admin can add their details later.</span>}</div>}
      </section>}<section className="admin-panel"><header><h2>Payment</h2><CreditCard /></header><div className="meta-stack"><strong>{sale.manualDiscountKind === 'pr' ? 'NO PAYMENT · PR' : sale.paymentMethod === 'split' ? 'SPLIT PAYMENT' : sale.paymentMethod.toUpperCase()}</strong><span>{sale.manualDiscountKind === 'pr' ? `Given to ${sale.prRecipient ?? 'recipient'}` : money.format(Number(sale.total))}</span></div>
        {sale.paymentMethod === 'split' && <dl className="split-breakdown"><div><dt>Paid by QR</dt><dd>{money.format(Number(sale.qrAmount ?? 0))}</dd></div><div><dt>Paid in cash</dt><dd>{money.format(Number(sale.cashAmount ?? 0))}</dd></div><div><dt>Sale total</dt><dd>{money.format(Number(sale.total))}</dd></div></dl>}
      </section></aside>
    </div>
    {adding && <AddCustomerDialog sale={sale} onClose={() => setAdding(false)} />}
  </main>
}

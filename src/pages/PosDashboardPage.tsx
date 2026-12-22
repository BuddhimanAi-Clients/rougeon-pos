import { useState } from 'react'
import { Boxes, CircleDollarSign, ClipboardList, ScanLine, Trophy } from 'lucide-react'
import { Img } from '../components/Img'
import { useLive } from '../lib/live'

type Sales = {
  range: string; totalSales: number; webSales: number; posSales: number; orderCount: number; saleCount: number; unitsSold?: number
  topProducts?: { productName: string; productImageUrl: string | null; posUnits: number; webUnits: number; units: number; revenue: number }[]
}
type LowStock = { data: { id: string; sku: string; size: string; color: string; stockQty: number; product: { name: string } }[] }
const money = new Intl.NumberFormat('en-NP', { style: 'currency', currency: 'NPR', maximumFractionDigits: 0 })

/** The same layout as the Admin sales overview (rogueon-admin src/pages/DashboardPage.tsx). */
export function PosDashboardPage() {
  const [range, setRange] = useState('today')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const query = from && to ? `from=${from}&to=${to}` : `range=${range}`
  const { data: sales, isError, isPlaceholderData } = useLive<Sales>(['pos-dashboard', query], `/api/v1/pos/dashboard/sales?${query}`)
  // Not loaded yet is not the same as nothing sold: never show a 0 the server did not send.
  const rs = (value?: number) => value === undefined ? '—' : money.format(value)
  const count = (value: number | undefined, label: string) => value === undefined ? isError ? 'Could not load. Trying again…' : 'Loading…' : `${value} ${label}`
  const stock = useLive<LowStock>(['pos-low-stock'], '/api/v1/pos/dashboard/low-stock?threshold=10').data
  return <main className="admin-page dashboard-page">
    <header className="admin-page-head"><div><p>UNIVERSAL SALES</p><h1>SALES OVERVIEW</h1><span>Overall, website, and POS performance in one place.</span></div>
      <div className="dashboard-filters">
        <div className="range-switch">{['today', 'week', 'month', 'year'].map((item) => <button className={!from && range === item ? 'active' : ''} onClick={() => { setRange(item); setFrom(''); setTo('') }} key={item}>{item}</button>)}</div>
        <div><input aria-label="From date" type="date" value={from} onChange={(event) => setFrom(event.target.value)} /><input aria-label="To date" type="date" value={to} onChange={(event) => setTo(event.target.value)} /></div>
      </div>
    </header>
    <section className="metric-grid">
      <article className="metric-primary"><div><CircleDollarSign /><span>Total sales</span></div><strong>{rs(sales?.totalSales)}</strong><small>{sales?.range ?? (from && to ? `${from} to ${to}` : range)}{isPlaceholderData ? ' · updating…' : ''}</small></article>
      <article><div><ClipboardList /><span>Website</span></div><strong>{rs(sales?.webSales)}</strong><small>{count(sales?.orderCount, 'paid orders')}</small></article>
      <article><div><ScanLine /><span>POS</span></div><strong>{rs(sales?.posSales)}</strong><small>{count(sales?.saleCount, 'counter sales')}</small></article>
      <article><div><Trophy /><span>Units sold</span></div><strong>{sales?.unitsSold ?? '—'}</strong><small>Paid product units</small></article>
    </section>
    <section className="admin-panel"><header><div><p>PRODUCT PERFORMANCE</p><h2>Best sellers</h2></div><Trophy /></header>
      {sales?.topProducts?.length ? <div className="order-item-list">{sales.topProducts.map((product, index) => <article key={product.productName}>{product.productImageUrl ? <Img size="thumb" src={product.productImageUrl} alt="" /> : <span className="item-placeholder">{index + 1}</span>}<div><strong>{product.productName}</strong><small>POS {product.posUnits} · Web {product.webUnits} · {product.units} units</small></div><strong>{money.format(product.revenue)}</strong></article>)}</div> : <div className="admin-empty-inline">{sales ? 'No paid product sales in this period.' : 'Loading…'}</div>}
    </section>
    <section className="dashboard-grid">
      <article className="channel-card"><header><div><p>CHANNEL MIX</p><h2>Revenue split</h2></div><Boxes /></header><div className="split-bar"><span style={{ width: `${sales?.totalSales ? Math.max(2, sales.webSales / sales.totalSales * 100) : 50}%` }} /><i /></div><dl><div><dt>Website</dt><dd>{rs(sales?.webSales)}</dd></div><div><dt>POS</dt><dd>{rs(sales?.posSales)}</dd></div></dl></article>
      <article className="low-stock-card"><header><div><p>INVENTORY ATTENTION</p><h2>Low-stock variants</h2></div></header>{stock?.data.length ? <div>{stock.data.slice(0, 6).map((item) => <div className="low-stock-row" key={item.id}><span><strong>{item.product.name}</strong><small>{item.sku} / {item.size} / {item.color}</small></span><em className={item.stockQty <= 0 ? 'empty' : ''}>{item.stockQty}</em></div>)}</div> : <div className="admin-empty-inline">{stock ? 'No active variants are below the threshold.' : 'Loading…'}</div>}</article>
    </section>
  </main>
}

import { Img } from '../components/Img'
import { useEffect, useMemo, useRef, useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banknote, Check, ImageOff, Split, Minus, PackageSearch, Plus, QrCode, Search, ShoppingCart, Trash2, WifiOff, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { ApiError, apiRequest } from '../lib/api'
import { readCatalog, saveCatalog } from '../lib/offline-db'
import type { CatalogProduct, CatalogVariant, PaymentMethod, PaymentQr, Sale } from '../types/pos'

type ProductResponse = { data: CatalogProduct[]; pagination: { total: number } }
type Line = { product: CatalogProduct; variant: CatalogVariant; qty: number }
type Customer = {
  id: string
  fullName: string
  normalizedPhone: string
  normalizedEmail: string
  eligibleNetSpend?: string
  tierName?: string | null
  discountPercent?: string
  activatedAt?: string | null
}

const money = new Intl.NumberFormat('en-NP', { style: 'currency', currency: 'NPR', maximumFractionDigits: 0 })
const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100

/** The same rule the server uses: on a sale that does not combine with membership, the member pays the lower of the two prices. */
function memberDiscount(lines: Line[], percent: number) {
  if (!(percent > 0)) return 0
  let base = 0
  let beyondSale = 0
  for (const { product, variant, qty } of lines) {
    // Products an administrator excluded from membership discounts stay at full price.
    if (product.membershipDiscountEligible === false) continue
    const lineTotal = Number(variant.price) * qty
    if (!variant.originalPrice || product.sale?.stackWithMembership) { base += lineTotal; continue }
    const original = Number(variant.originalPrice) * qty
    beyondSale += Math.max(0, round(original * percent / 100) - (original - lineTotal))
  }
  return round(round(base * percent / 100) + beyondSale)
}

const SIZE_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', '3XL']
function sizeRank(size: string) {
  const index = SIZE_ORDER.indexOf(size.trim().toUpperCase())
  if (index >= 0) return index
  const numeric = Number.parseFloat(size)
  return Number.isFinite(numeric) ? 100 + numeric : 1000
}

export function NewSalePage() {
  const navigate = useNavigate()
  const client = useQueryClient()
  const [search, setSearch] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash')
  // Split payment: the cashier types the QR part; cash is always the rest.
  const [splitQrInput, setSplitQrInput] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [customerSearch, setCustomerSearch] = useState('')
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [newCustomer, setNewCustomer] = useState(false)
  // A cashier may withhold a discount the customer qualifies for; the server
  // records who did it and why. It can never be used to add a discount.
  const [applyDiscount, setApplyDiscount] = useState(true)
  const [waiverReason, setWaiverReason] = useState('')
  const [dobCalendar, setDobCalendar] = useState<'AD' | 'BS'>('AD')
  const searchInput = useRef<HTMLInputElement>(null)
  const tillPane = useRef<HTMLElement>(null)

  // F2 jumps to the search box from anywhere on the screen, as the hint says.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'F2') { event.preventDefault(); searchInput.current?.focus(); searchInput.current?.select() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function selectCustomer(next: Customer | null) {
    setCustomer(next)
    setApplyDiscount(true)
    setWaiverReason('')
  }

  const customers = useQuery({
    queryKey: ['pos-customers', customerSearch],
    enabled: customerSearch.trim().length >= 3,
    queryFn: async () => (await apiRequest<{ data: Customer[] }>(`/api/v1/pos/customers?sort=name_asc&search=${encodeURIComponent(customerSearch)}`)).data,
  })
  const products = useQuery({
    queryKey: ['pos-products', search],
    // Keep showing the last results while the next search loads, so the grid does not flash empty.
    placeholderData: keepPreviousData,
    queryFn: async () => {
      try {
        const response = await apiRequest<ProductResponse>(`/api/v1/products?limit=50&channel=pos${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ''}`)
        saveCatalog(response.data)
        return response.data
      } catch {
        const cached = readCatalog<CatalogProduct[]>()
        if (cached) return cached.filter(p => !search.trim() || p.name.toLowerCase().includes(search.toLowerCase()) || p.variants.some(v => v.sku.toLowerCase().includes(search.toLowerCase())))
        throw new Error('Catalog unavailable')
      }
    },
  })
  const variants = useMemo(() => products.data?.flatMap(product => product.variants.map(variant => ({ product, variant }))) ?? [], [products.data])
  const itemCount = lines.reduce((count, line) => count + line.qty, 0)
  const inTicket = (variantId: string) => lines.find(line => line.variant.id === variantId)?.qty ?? 0

  // A barcode scanner types the SKU and presses Enter: an exact SKU adds the item at once.
  async function addBySku() {
    const term = search.trim().toLowerCase()
    if (!term) return
    const findIn = (list: CatalogProduct[]) => list.flatMap(product => product.variants.map(variant => ({ product, variant }))).find(({ variant }) => variant.sku.toLowerCase() === term)
    // The grid may still be loading the results for what was just typed, so look the SKU up directly.
    let match = findIn(products.data ?? [])
    if (!match) {
      try { match = findIn((await apiRequest<ProductResponse>(`/api/v1/products?limit=10&channel=pos&search=${encodeURIComponent(search.trim())}`)).data) }
      catch { match = findIn(readCatalog<CatalogProduct[]>() ?? []) }
    }
    if (match) { add(match.product, match.variant); setSearch('') }
    else toast.error(`No product with SKU ${search.trim()}`)
  }
  const subtotal = lines.reduce((sum, line) => sum + Number(line.variant.price) * line.qty, 0)
  const saleSavings = lines.reduce((sum, line) => line.variant.originalPrice ? sum + (Number(line.variant.originalPrice) - Number(line.variant.price)) * line.qty : sum, 0)
  const memberPercent = customer ? Number(customer.discountPercent ?? 0) : 0
  const entitledDiscount = memberDiscount(lines, memberPercent)
  const discountWithheld = entitledDiscount > 0 && !applyDiscount
  const discountPercent = discountWithheld ? 0 : memberPercent
  const discountAmount = discountWithheld ? 0 : entitledDiscount
  const estimatedTotal = subtotal - discountAmount
  const isSplit = paymentMethod === 'split'
  const usesQr = paymentMethod === 'qr' || isSplit
  const splitQr = Math.round((Number(splitQrInput) || 0) * 100) / 100
  const splitCash = Math.round((estimatedTotal - splitQr) * 100) / 100
  const splitValid = splitQr > 0 && splitCash > 0
  const reasonMissing = discountWithheld && waiverReason.trim().length < 3
  const paymentQr = useQuery({
    queryKey: ['pos-payment-qr'],
    enabled: usesQr,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => (await apiRequest<{ data: PaymentQr }>('/api/v1/pos/payment-qr')).data,
  })

  function add(product: CatalogProduct, variant: CatalogVariant) {
    const available = variant.stockQty ?? 0
    if (available <= 0) return toast.error(`${variant.sku} is out of stock`)
    setLines(current => {
      const item = current.find(line => line.variant.id === variant.id)
      if (item && item.qty >= available) {
        toast.error(`Only ${available} units available`)
        return current
      }
      return item
        ? current.map(line => line.variant.id === variant.id ? { ...line, qty: line.qty + 1 } : line)
        : [...current, { product, variant, qty: 1 }]
    })
  }
  function quantity(id: string, qty: number) {
    setLines(current => qty <= 0
      ? current.filter(line => line.variant.id !== id)
      : current.map(line => line.variant.id === id ? { ...line, qty: Math.min(qty, line.variant.stockQty ?? qty) } : line))
  }
  /** A sale started or ended while the ticket was open: show today's prices before anyone pays. */
  async function refreshTicketPrices() {
    const fresh = await Promise.all(lines.map(async line => {
      const found = await apiRequest<ProductResponse>(`/api/v1/products?limit=10&channel=pos&search=${encodeURIComponent(line.variant.sku)}`)
      return found.data.flatMap(product => product.variants.map(variant => ({ product, variant }))).find(({ variant }) => variant.id === line.variant.id)
    }))
    setLines(current => current.map(line => ({ ...line, ...fresh.find(item => item?.variant.id === line.variant.id) })))
    setSplitQrInput('')
    void client.invalidateQueries({ queryKey: ['pos-products'] })
  }
  const complete = useMutation({
    mutationFn: async () => {
      if (!navigator.onLine) throw new Error('Reconnect before completing this sale.')
      if (!customer) throw new Error('Select a customer before completing this sale.')
      return (await apiRequest<{ data: Sale }>('/api/v1/pos/sales', {
        method: 'POST',
        body: JSON.stringify({
          customerProfileId: customer.id,
          paymentMethod,
          ...(isSplit ? { split: { cashAmount: splitCash.toFixed(2), qrAmount: splitQr.toFixed(2) } } : {}),
          items: lines.map(line => ({ variantId: line.variant.id, qty: line.qty })),
          // Only an API that knows about sales accepts this check.
          ...(lines.every(line => line.product.sale !== undefined) ? { expectedSubtotal: subtotal.toFixed(2) } : {}),
          ...(discountWithheld ? { applyMembershipDiscount: false, discountWaiverReason: waiverReason.trim() } : {}),
        }),
      })).data
    },
    onSuccess: sale => { setLines([]); setSplitQrInput(''); setPaymentMethod('cash'); selectCustomer(null); navigate('/success', { state: { kind: 'synced', sale } }) },
    onError: (error: Error) => {
      toast.error(error.message)
      if (error instanceof ApiError && error.code === 'PRICES_CHANGED') refreshTicketPrices().catch(() => toast.error('The new prices did not load. Remove the items and add them again.'))
    },
  })
  const create = useMutation({
    mutationFn: (body: unknown) => apiRequest<{ data: Customer }>('/api/v1/pos/customers', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: ({ data }) => { selectCustomer(data); setNewCustomer(false); toast.success('Customer created and selected') },
    onError: (error: Error) => toast.error(error.message),
  })

  return <>
    {newCustomer && <div className="sale-confirm-backdrop" role="dialog" aria-modal="true"><section className="sale-confirm customer-create">
      <button className="sale-confirm-close" onClick={() => setNewCustomer(false)}><X /></button>
      <p>CREATE CUSTOMER</p><h2>NEW PROFILE</h2>
      <form onSubmit={event => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        const date = String(form.get('dob')).split('-').map(Number)
        create.mutate({ fullName: form.get('fullName'), phone: form.get('phone'), email: form.get('email'), dobCalendar, dob: { year: date[0], month: date[1], day: date[2] } })
      }}>
        <label>Full name<input name="fullName" required /></label>
        <label>Phone<input name="phone" type="tel" inputMode="tel" autoComplete="off" placeholder="98XXXXXXXX" required /></label>
        <label>Email<input name="email" type="email" inputMode="email" autoComplete="off" required /></label>
        <label>Birthday calendar<select value={dobCalendar} onChange={event => setDobCalendar(event.target.value as 'AD' | 'BS')}><option value="AD">AD (English)</option><option value="BS">BS (Nepali)</option></select></label>
        {dobCalendar === 'AD'
          ? <label>Date of birth<input key="ad" name="dob" type="date" max={new Date().toISOString().slice(0, 10)} required /></label>
          : <label>Date of birth (BS, YYYY-MM-DD)<input key="bs" name="dob" pattern="\d{4}-\d{1,2}-\d{1,2}" placeholder="2057-05-15" required /></label>}
        <button className="pos-primary-button" disabled={create.isPending}>{create.isPending ? 'Saving…' : 'Create & select'}</button>
      </form>
    </section></div>}
    <main className="sale-page"><section className="catalog-pane">
      <header className="sale-page-head"><div><p>SHIFT / NEW TRANSACTION</p><h1>NEW SALE</h1></div><div className="catalog-count">{products.data?.length ?? 0}<span>products · {variants.length} sizes</span></div></header>
      <form className="pos-search" onSubmit={event => { event.preventDefault(); void addBySku() }}><Search /><input ref={searchInput} autoFocus value={search} onChange={event => setSearch(event.target.value)} placeholder="Search product name or scan SKU" aria-label="Search product name or scan SKU" /><kbd>F2</kbd></form>
      {products.isError ? <div className="pos-empty"><PackageSearch /><h2>CATALOGUE UNAVAILABLE</h2><p>Connect before completing a customer sale.</p></div>
        : products.data?.length === 0 ? <div className="pos-empty"><PackageSearch /><h2>NO MATCHES</h2><p>Try another name or SKU.</p></div>
        : <div className="product-pick-grid">{products.data?.map(product => {
          const colours = [...new Set(product.variants.map(variant => variant.color))]
          const stock = product.variants.reduce((sum, variant) => sum + (variant.stockQty ?? 0), 0)
          const prices = product.variants.map(variant => Number(variant.price))
          return <article className={`product-pick ${stock <= 0 ? 'is-out' : ''}`} key={product.id}>
            <div className="product-pick__thumb">{product.images[0] ? <Img size="small" src={product.images[0]} alt="" loading="lazy" /> : <span>{product.name.slice(0, 1)}</span>}<em className={stock <= 0 ? 'out' : stock <= 5 ? 'low' : ''}>{stock} in stock</em>{product.sale && <b className="pos-sale-tag">−{product.sale.percent}%</b>}</div>
            <div className="product-pick__body">
              <h3>{product.name}</h3>
              <strong className={product.sale ? 'on-sale' : ''}>{prices.length && Math.min(...prices) !== Math.max(...prices) ? `${money.format(Math.min(...prices))}–${money.format(Math.max(...prices))}` : money.format(prices[0] ?? 0)}{product.variants[0]?.originalPrice && Math.min(...prices) === Math.max(...prices) && <s>{money.format(Number(product.variants[0].originalPrice))}</s>}</strong>
              {colours.map(colour => <div className="product-pick__row" key={colour}>
                {colours.length > 1 && <span>{colour}</span>}
                <div>{product.variants.filter(variant => variant.color === colour).sort((a, b) => sizeRank(a.size) - sizeRank(b.size)).map(variant => {
                  const left = (variant.stockQty ?? 0) - inTicket(variant.id)
                  return <button type="button" key={variant.id} disabled={left <= 0} title={`${variant.sku} · ${variant.stockQty ?? 0} in stock`} aria-label={`Add ${product.name} ${variant.color} ${variant.size}, ${left} left`} onClick={() => add(product, variant)} className={inTicket(variant.id) ? 'in-ticket' : ''}>
                    <b>{variant.size}</b><small>{left <= 0 ? 'out' : left}</small>
                  </button>
                })}</div>
              </div>)}
            </div>
          </article>
        })}</div>}
    </section><aside className="till-pane" ref={tillPane}>
      <header><div><ShoppingCart /><span>CURRENT TICKET</span></div><strong>{String(itemCount).padStart(2, '0')}</strong></header>
      <div className="payment-methods customer-picker">
        <p>CUSTOMER / MEMBERSHIP <button type="button" onClick={() => setNewCustomer(true)}><Plus /> New</button></p>
        {customer ? <><p><strong>{customer.fullName}</strong> · {customer.normalizedPhone}<button onClick={() => selectCustomer(null)}>Change</button></p>
          <div className="membership-ticket-summary"><span>{customer.tierName ?? 'No active tier'}</span><strong>{memberPercent > 0 ? `${memberPercent}% member price` : 'Standard price'}</strong>{customer.eligibleNetSpend !== undefined && <small>Eligible spend: {money.format(Number(customer.eligibleNetSpend))}</small>}</div>
          {memberPercent > 0 && <div className={`discount-control ${applyDiscount ? '' : 'withheld'}`}>
            <label><input type="checkbox" checked={applyDiscount} onChange={event => setApplyDiscount(event.target.checked)} /><span>Apply member discount</span></label>
            {!applyDiscount && <>
              <input value={waiverReason} maxLength={300} onChange={event => setWaiverReason(event.target.value)} placeholder="Reason for removing the discount (required)" aria-label="Reason for removing the member discount" />
              <small>This sale will be logged under your name with this reason.</small>
            </>}
          </div>}
        </> : <><input value={customerSearch} onChange={event => setCustomerSearch(event.target.value)} placeholder="Search phone, email, or name" />{customers.data?.map(result => <button key={result.id} onClick={() => { selectCustomer(result); setCustomerSearch('') }}>{result.fullName} · {result.normalizedPhone}</button>)}</>}
      </div>
      <div className="ticket-lines">{lines.length ? lines.map(line => <article key={line.variant.id}>
        <div><p>{line.variant.sku}</p><h3>{line.product.name}</h3><span>{line.variant.size} / {line.variant.color}</span>{line.product.membershipDiscountEligible === false && <em className="no-discount-tag">No member discount</em>}{line.product.sale && line.variant.originalPrice && <em className="sale-line-tag">{line.product.sale.name} −{line.product.sale.percent}%</em>}</div>
        <strong>{money.format(Number(line.variant.price) * line.qty)}{line.variant.originalPrice && <s>{money.format(Number(line.variant.originalPrice) * line.qty)}</s>}</strong>
        <div className="ticket-quantity"><button onClick={() => quantity(line.variant.id, line.qty - 1)}><Minus /></button><span>{line.qty}</span><button onClick={() => quantity(line.variant.id, line.qty + 1)}><Plus /></button></div>
        <button className="ticket-remove" onClick={() => quantity(line.variant.id, 0)}><Trash2 /></button>
      </article>) : <div className="empty-ticket"><ShoppingCart /><p>Add a variant to begin.</p></div>}</div>
      <div className="till-bottom">
        <div className="payment-methods"><p>PAYMENT METHOD</p><button className={paymentMethod === 'cash' ? 'selected' : ''} onClick={() => setPaymentMethod('cash')}><Banknote />Cash</button><button className={paymentMethod === 'qr' ? 'selected' : ''} onClick={() => setPaymentMethod('qr')}><QrCode />QR</button><button className={isSplit ? 'selected' : ''} onClick={() => setPaymentMethod('split')}><Split />Split</button></div>
        {isSplit && <div className="split-amounts"><label><span>QR amount</span><input inputMode="decimal" placeholder="0" value={splitQrInput} onChange={event => setSplitQrInput(event.target.value.replace(/[^0-9.]/g, ''))} /></label><label><span>Cash amount</span><input inputMode="decimal" placeholder="0" value={splitQr > 0 && splitCash >= 0 ? String(splitCash) : ''} onChange={event => { const cash = Number(event.target.value.replace(/[^0-9.]/g, '')) || 0; setSplitQrInput(cash > 0 && cash < estimatedTotal ? String(Math.round((estimatedTotal - cash) * 100) / 100) : '') }} /></label><small className={splitQrInput && !splitValid ? 'invalid' : ''}>{!lines.length ? 'Add items first, then enter one amount; the other fills in.' : splitValid ? `QR ${money.format(splitQr)} + cash ${money.format(splitCash)} = ${money.format(estimatedTotal)}` : splitQrInput ? `Each part must be more than zero and together equal ${money.format(estimatedTotal)}.` : 'Enter one amount; the other fills in.'}</small></div>}
        <div className="till-total">{saleSavings > 0 && <><span>Normal price</span><strong>{money.format(subtotal + saleSavings)}</strong><span>Sale</span><strong>−{money.format(saleSavings)}</strong></>}<span>Merchandise subtotal</span><strong>{money.format(subtotal)}</strong>{discountAmount > 0 && <><span>Member discount · {discountPercent}%</span><strong>−{money.format(discountAmount)}</strong></>}{discountWithheld && <><span>Member discount removed</span><strong>{money.format(0)}</strong></>}<span>Estimated total</span><strong>{money.format(estimatedTotal)}</strong></div>
        {!navigator.onLine && <div className="offline-notice"><WifiOff /> Reconnect to complete this membership sale.</div>}
        <button className="complete-sale-button" disabled={!lines.length || !customer || complete.isPending || !navigator.onLine} onClick={() => { if (!customer) toast.error('Select a customer first'); else if (reasonMissing) toast.error('Enter a reason for removing the member discount'); else if (isSplit && !splitValid) toast.error('Enter how much is paid by QR and how much in cash'); else setConfirming(true) }}>{complete.isPending ? 'Processing…' : 'Complete sale'}<span>→</span></button>
        <small>Membership totals are estimated here and rechecked by the server at payment.</small>
      </div>
    </aside></main>
    {/* On phones and small tablets the ticket sits below the catalogue; this bar jumps to it. */}
    <button type="button" className={`ticket-jump ${itemCount ? 'has-items' : ''}`} onClick={() => tillPane.current?.scrollIntoView({ behavior: 'smooth' })}>
      <ShoppingCart /><span>{itemCount} {itemCount === 1 ? 'item' : 'items'}{customer ? ` · ${customer.fullName}` : ' · no customer yet'}</span><strong>{money.format(estimatedTotal)}</strong>
    </button>
    {confirming && <div className="sale-confirm-backdrop" role="dialog" aria-modal="true">
      <section className={`sale-confirm ${usesQr ? 'with-qr' : ''}`}>
        <button className="sale-confirm-close" onClick={() => setConfirming(false)}><X /></button>
        <p>{isSplit ? 'SPLIT PAYMENT' : paymentMethod === 'qr' ? 'QR PAYMENT' : 'CONFIRM TRANSACTION'}</p>
        <h2>{isSplit ? `SCAN ${money.format(splitQr)}` : paymentMethod === 'qr' ? 'SCAN TO PAY' : 'COMPLETE SALE?'}</h2>
        {usesQr && <div className="sale-qr">
          {paymentQr.isPending ? <div className="sale-qr-state">Loading payment QR…</div>
            : paymentQr.data ? <>
              <img src={paymentQr.data.qrImageUrl} alt={`Payment QR${paymentQr.data.providerName ? ` for ${paymentQr.data.providerName}` : ''}`} />
              {(paymentQr.data.providerName || paymentQr.data.accountName) && <small>{[paymentQr.data.providerName, paymentQr.data.accountName].filter(Boolean).join(' · ')}</small>}
            </>
            : <div className="sale-qr-state"><ImageOff /><span>No payment QR is set up. Ask an admin to upload one under Payment QR, or use the counter QR.</span><button type="button" onClick={() => paymentQr.refetch()}>Try again</button></div>}
        </div>}
        <span>{lines.reduce((count, line) => count + line.qty, 0)} items · {paymentMethod.toUpperCase()}{discountWithheld ? ' · member discount removed' : ''}</span>
        <strong>{money.format(estimatedTotal)}</strong>
        {isSplit && <dl className="sale-split"><dt>Collect by QR</dt><dd>{money.format(splitQr)}</dd><dt>Collect in cash</dt><dd>{money.format(splitCash)}</dd></dl>}
        {usesQr && <em className="sale-qr-hint">{isSplit ? 'Confirm only after the QR payment shows as successful and the cash is in hand.' : 'Confirm only after the customer shows the successful payment.'}</em>}
        <div>
          <button className="pos-secondary-button" onClick={() => setConfirming(false)}>Review ticket</button>
          <button className="pos-primary-button" onClick={() => { setConfirming(false); complete.mutate() }}><Check />{isSplit ? 'Both received' : paymentMethod === 'qr' ? 'Payment received' : 'Confirm sale'}</button>
        </div>
      </section>
    </div>}
  </>
}

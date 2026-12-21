import { Img } from '../components/Img'
import { useEffect, useMemo, useRef, useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banknote, Check, Gift, ImageOff, Percent, Split, Truck, Minus, PackageSearch, Plus, QrCode, Search, ShoppingCart, Trash2, WifiOff, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { ApiError, apiRequest } from '../lib/api'
import { readCatalog, saveCatalog } from '../lib/offline-db'
import type { CatalogProduct, CatalogVariant, PaymentMethod, PaymentQr, Sale } from '../types/pos'
import { Select } from '../components/Select'
import { PrDeliveryFields } from '../components/PrDeliveryFields'
import { areaLabel } from '../lib/delivery'
import { deliveryProblem, EMPTY_DELIVERY, usePrReceivers, type PrDelivery } from '../lib/pr-delivery'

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

/** A discount chosen at the till. pr: the items are given away free (PR, seeding, gifts). */
type ManualDiscount =
  | { kind: 'discount'; mode: 'percent' | 'amount'; value: number; reason: string }
  | { kind: 'pr'; recipient: string; reason: string; delivery?: PrDelivery }

const DISCOUNT_REASONS = ['Damaged / stained item', 'Loyal customer', 'Staff purchase', 'Price match', 'Bulk purchase']
const PR_REASONS = ['Influencer seeding', 'Photoshoot', 'Collaboration', 'Gift', 'Event / giveaway']

/** The server's rule: a percentage of what is left after the member discount, an amount capped at it, PR takes everything. */
function manualOff(discount: ManualDiscount | null, afterMember: number) {
  if (!discount) return 0
  if (discount.kind === 'pr') return afterMember
  if (discount.mode === 'percent') return round(afterMember * discount.value / 100)
  return Math.min(discount.value, afterMember)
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
  const [manual, setManual] = useState<ManualDiscount | null>(null)
  const [discountOpen, setDiscountOpen] = useState(false)
  const isPr = manual?.kind === 'pr'
  const parcel = manual?.kind === 'pr' ? manual.delivery : undefined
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
  // A PR giveaway is free, so the member discount does not apply to it.
  const memberPercent = customer && !isPr ? Number(customer.discountPercent ?? 0) : 0
  const entitledDiscount = memberDiscount(lines, memberPercent)
  const discountWithheld = entitledDiscount > 0 && !applyDiscount
  const discountPercent = discountWithheld ? 0 : memberPercent
  const discountAmount = discountWithheld ? 0 : entitledDiscount
  const manualAmount = manualOff(manual, subtotal - discountAmount)
  const tooLarge = manual?.kind === 'discount' && manual.mode === 'amount' && manual.value > subtotal - discountAmount
  const estimatedTotal = round(subtotal - discountAmount - manualAmount)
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
      if (!customer && !isPr) throw new Error('Select a customer before completing this sale.')
      return (await apiRequest<{ data: Sale }>('/api/v1/pos/sales', {
        method: 'POST',
        body: JSON.stringify({
          ...(customer ? { customerProfileId: customer.id } : {}),
          paymentMethod: isPr ? 'cash' : paymentMethod,
          ...(manual ? { manualDiscount: manual.kind === 'pr'
            ? { kind: 'pr', recipient: manual.recipient, reason: manual.reason, ...(manual.delivery ? { delivery: manual.delivery } : {}) }
            : { kind: 'discount', [manual.mode]: manual.mode === 'percent' ? String(manual.value) : manual.value.toFixed(2), reason: manual.reason } } : {}),
          ...(isSplit && !isPr ? { split: { cashAmount: splitCash.toFixed(2), qrAmount: splitQr.toFixed(2) } } : {}),
          items: lines.map(line => ({ variantId: line.variant.id, qty: line.qty })),
          // Only an API that knows about sales accepts this check.
          ...(lines.every(line => line.product.sale !== undefined) ? { expectedSubtotal: subtotal.toFixed(2) } : {}),
          ...(discountWithheld ? { applyMembershipDiscount: false, discountWaiverReason: waiverReason.trim() } : {}),
        }),
      })).data
    },
    onSuccess: sale => { setLines([]); setSplitQrInput(''); setPaymentMethod('cash'); setManual(null); selectCustomer(null); navigate('/success', { state: { kind: 'synced', sale } }) },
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
        <label>Birthday calendar<Select value={dobCalendar} onChange={event => setDobCalendar(event.target.value as 'AD' | 'BS')}><option value="AD">AD (English)</option><option value="BS">BS (Nepali)</option></Select></label>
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
        {manual ? <div className={`manual-discount-chip ${isPr ? 'pr' : ''}`}>
          {parcel ? <Truck /> : isPr ? <Gift /> : <Percent />}
          <div><strong>{isPr ? `PR giveaway · ${manual.recipient}` : manual.mode === 'percent' ? `${manual.value}% off` : `${money.format(manual.value)} off`}</strong><small>{parcel ? `Courier to ${parcel.name}, ${areaLabel(parcel.branch)}` : manual.reason}</small></div>
          <button type="button" onClick={() => setDiscountOpen(true)}>Edit</button>
          <button type="button" aria-label="Remove discount" onClick={() => setManual(null)}><X /></button>
        </div> : <button type="button" className="add-discount-button" disabled={!lines.length} onClick={() => setDiscountOpen(true)}><Percent />Discount or PR giveaway</button>}
        {isPr ? <div className="pr-no-payment"><Gift /><span>{parcel ? 'No payment. Items leave stock now, and the admin packs and sends the parcel.' : 'No payment. Items leave stock as a PR giveaway and do not count as sales.'}</span></div> : <><div className="payment-methods"><p>PAYMENT METHOD</p><button className={paymentMethod === 'cash' ? 'selected' : ''} onClick={() => setPaymentMethod('cash')}><Banknote />Cash</button><button className={paymentMethod === 'qr' ? 'selected' : ''} onClick={() => setPaymentMethod('qr')}><QrCode />QR</button><button className={isSplit ? 'selected' : ''} onClick={() => setPaymentMethod('split')}><Split />Split</button></div>
        {isSplit && <div className="split-amounts"><label><span>QR amount</span><input inputMode="decimal" placeholder="0" value={splitQrInput} onChange={event => setSplitQrInput(event.target.value.replace(/[^0-9.]/g, ''))} /></label><label><span>Cash amount</span><input inputMode="decimal" placeholder="0" value={splitQr > 0 && splitCash >= 0 ? String(splitCash) : ''} onChange={event => { const cash = Number(event.target.value.replace(/[^0-9.]/g, '')) || 0; setSplitQrInput(cash > 0 && cash < estimatedTotal ? String(Math.round((estimatedTotal - cash) * 100) / 100) : '') }} /></label><small className={splitQrInput && !splitValid ? 'invalid' : ''}>{!lines.length ? 'Add items first, then enter one amount; the other fills in.' : splitValid ? `QR ${money.format(splitQr)} + cash ${money.format(splitCash)} = ${money.format(estimatedTotal)}` : splitQrInput ? `Each part must be more than zero and together equal ${money.format(estimatedTotal)}.` : 'Enter one amount; the other fills in.'}</small></div>}</>}
        <div className="till-total">{saleSavings > 0 && <><span>Normal price</span><strong>{money.format(subtotal + saleSavings)}</strong><span>Sale</span><strong>−{money.format(saleSavings)}</strong></>}<span>Merchandise subtotal</span><strong>{money.format(subtotal)}</strong>{discountAmount > 0 && <><span>Member discount · {discountPercent}%</span><strong>−{money.format(discountAmount)}</strong></>}{discountWithheld && <><span>Member discount removed</span><strong>{money.format(0)}</strong></>}{manual && manualAmount > 0 && <><span>{isPr ? 'PR giveaway · 100%' : manual.mode === 'percent' ? `Discount · ${manual.value}%` : 'Discount'}</span><strong>−{money.format(manualAmount)}</strong></>}<span>{isPr ? 'To pay' : 'Estimated total'}</span><strong>{money.format(estimatedTotal)}</strong></div>
        {!navigator.onLine && <div className="offline-notice"><WifiOff /> Reconnect to complete this membership sale.</div>}
        <button className={`complete-sale-button ${isPr ? 'pr' : ''}`} disabled={!lines.length || (!customer && !isPr) || complete.isPending || !navigator.onLine || tooLarge} onClick={() => { if (!customer && !isPr) toast.error('Select a customer first'); else if (tooLarge) toast.error('The discount is more than the ticket total'); else if (reasonMissing) toast.error('Enter a reason for removing the member discount'); else if (isSplit && !splitValid) toast.error('Enter how much is paid by QR and how much in cash'); else setConfirming(true) }}>{complete.isPending ? 'Processing…' : parcel ? 'Create PR parcel' : isPr ? 'Record PR giveaway' : 'Complete sale'}<span>→</span></button>
        <small>Membership totals are estimated here and rechecked by the server at payment.</small>
      </div>
    </aside></main>
    {/* On phones and small tablets the ticket sits below the catalogue; this bar jumps to it. */}
    <button type="button" className={`ticket-jump ${itemCount ? 'has-items' : ''}`} onClick={() => tillPane.current?.scrollIntoView({ behavior: 'smooth' })}>
      <ShoppingCart /><span>{itemCount} {itemCount === 1 ? 'item' : 'items'}{isPr ? ` · PR for ${manual.recipient}` : customer ? ` · ${customer.fullName}` : ' · no customer yet'}</span><strong>{money.format(estimatedTotal)}</strong>
    </button>
    {confirming && <div className="sale-confirm-backdrop" role="dialog" aria-modal="true">
      {isPr ? <section className="sale-confirm pr-confirm">
        <button className="sale-confirm-close" onClick={() => setConfirming(false)}><X /></button>
        <p>{parcel ? 'PR PARCEL' : 'PR GIVEAWAY'}</p>
        <h2>{parcel ? 'SEND' : 'GIVE AWAY'} {itemCount} {itemCount === 1 ? 'ITEM' : 'ITEMS'}?</h2>
        <span>To <b>{manual.recipient}</b> · {manual.reason}</span>
        <strong>{money.format(subtotal)}<small> worth of stock · customer pays {money.format(0)}</small></strong>
        {parcel && <address className="pr-send-to"><Truck /><div><strong>{parcel.name} · {parcel.phone.replace('+977', '')}</strong><span>{parcel.address}</span><span>{areaLabel(parcel.branch)} · {parcel.deliveryType === 'Door2Branch' ? 'pick up at branch' : 'home delivery'}</span></div></address>}
        <em className="sale-qr-hint">{parcel ? 'Read the address back to them. The admin books the courier after packing, so a mistake can still be fixed.' : <>Stock goes down now and is recorded under your name as a PR giveaway.</>}</em>
        <div>
          <button className="pos-secondary-button" onClick={() => setConfirming(false)}>Review ticket</button>
          <button className="pos-primary-button" onClick={() => { setConfirming(false); complete.mutate() }}>{parcel ? <Truck /> : <Gift />}{parcel ? 'Create parcel' : 'Record giveaway'}</button>
        </div>
      </section> : <section className={`sale-confirm ${usesQr ? 'with-qr' : ''}`}>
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
        <span>{lines.reduce((count, line) => count + line.qty, 0)} items · {paymentMethod.toUpperCase()}{discountWithheld ? ' · member discount removed' : ''}{manual?.kind === 'discount' ? ` · ${manual.mode === 'percent' ? `${manual.value}%` : money.format(manual.value)} off` : ''}</span>
        <strong>{money.format(estimatedTotal)}</strong>
        {isSplit && <dl className="sale-split"><dt>Collect by QR</dt><dd>{money.format(splitQr)}</dd><dt>Collect in cash</dt><dd>{money.format(splitCash)}</dd></dl>}
        {usesQr && <em className="sale-qr-hint">{isSplit ? 'Confirm only after the QR payment shows as successful and the cash is in hand.' : 'Confirm only after the customer shows the successful payment.'}</em>}
        <div>
          <button className="pos-secondary-button" onClick={() => setConfirming(false)}>Review ticket</button>
          <button className="pos-primary-button" onClick={() => { setConfirming(false); complete.mutate() }}><Check />{isSplit ? 'Both received' : paymentMethod === 'qr' ? 'Payment received' : 'Confirm sale'}</button>
        </div>
      </section>}
    </div>}
    {discountOpen && <DiscountDialog current={manual} customer={customer} afterMember={subtotal - discountAmount} onClose={() => setDiscountOpen(false)} onApply={next => { setManual(next); setDiscountOpen(false); if (next.kind === 'pr') setSplitQrInput('') }} />}
  </>
}

/** Pick a discount (percent or amount) or mark the ticket as a PR giveaway. A reason is always kept. */
function DiscountDialog({ current, customer, afterMember, onClose, onApply }: { current: ManualDiscount | null; customer: Customer | null; afterMember: number; onClose: () => void; onApply: (discount: ManualDiscount) => void }) {
  const [kind, setKind] = useState<'discount' | 'pr'>(current?.kind ?? 'discount')
  const [mode, setMode] = useState<'percent' | 'amount'>(current?.kind === 'discount' ? current.mode : 'percent')
  const [value, setValue] = useState(current?.kind === 'discount' ? String(current.value) : '')
  const [recipient, setRecipient] = useState(current?.kind === 'pr' ? current.recipient : '')
  const [courier, setCourier] = useState(current?.kind === 'pr' && Boolean(current.delivery))
  // An older server would record the giveaway and lose the address, so courier waits for this answer.
  const courierReady = usePrReceivers('', courier)
  const [delivery, setDelivery] = useState<PrDelivery>((current?.kind === 'pr' ? current.delivery : undefined) ?? EMPTY_DELIVERY)
  const [reason, setReason] = useState(current?.reason ?? '')
  const number = Number(value)
  const preview = kind === 'discount' && number > 0 ? manualOff({ kind, mode, value: number, reason }, afterMember) : 0
  const problem = kind === 'pr'
    ? recipient.trim().length < 2 ? 'Enter who the items are for' : courier && courierReady.isError ? 'Courier is not available yet' : courier && !courierReady.isSuccess ? 'One moment…' : courier && deliveryProblem(delivery) ? deliveryProblem(delivery) : reason.trim().length < 3 ? 'Choose or type a reason' : ''
    : !(number > 0) ? 'Enter the discount' : mode === 'percent' && number > 100 ? 'At most 100%' : mode === 'amount' && number > afterMember ? `At most ${money.format(afterMember)}` : reason.trim().length < 3 ? 'Choose or type a reason' : ''
  /** Choosing the courier fills in what the till already knows. */
  function chooseWay(next: boolean) {
    setCourier(next)
    if (!next || delivery.name || delivery.phone) return
    const typed = recipient.trim()
    setDelivery({ ...delivery, name: customer?.fullName ?? (typed.startsWith('@') ? '' : typed), phone: customer?.normalizedPhone ?? '' })
  }
  const reasons = kind === 'pr' ? PR_REASONS : DISCOUNT_REASONS
  return <div className="sale-confirm-backdrop" role="dialog" aria-modal="true" aria-label="Discount or PR giveaway">
    <section className="sale-confirm discount-dialog">
      <button className="sale-confirm-close" onClick={onClose} aria-label="Close"><X /></button>
      <p>TICKET ADJUSTMENT</p><h2>{kind === 'pr' ? 'PR GIVEAWAY' : 'DISCOUNT'}</h2>
      <div className="discount-kinds" role="tablist">
        <button type="button" role="tab" aria-selected={kind === 'discount'} onClick={() => { setKind('discount'); setReason('') }}><Percent />Discount</button>
        <button type="button" role="tab" aria-selected={kind === 'pr'} onClick={() => { setKind('pr'); setReason('') }}><Gift />PR / gift (100%)</button>
      </div>
      <form onSubmit={event => { event.preventDefault(); if (problem) return; onApply(kind === 'pr' ? { kind, recipient: recipient.trim(), reason: reason.trim(), ...(courier ? { delivery: { ...delivery, name: delivery.name.trim(), phone: delivery.phone.trim(), address: delivery.address.trim() } } : {}) } : { kind, mode, value: mode === 'percent' ? number : round(number), reason: reason.trim() }) }}>
        {kind === 'discount' ? <>
          <div className="discount-value">
            <div className="discount-mode"><button type="button" aria-pressed={mode === 'percent'} onClick={() => setMode('percent')}>%</button><button type="button" aria-pressed={mode === 'amount'} onClick={() => setMode('amount')}>Rs.</button></div>
            <input autoFocus inputMode="decimal" value={value} onChange={event => setValue(event.target.value.replace(/[^0-9.]/g, ''))} placeholder={mode === 'percent' ? '10' : '500'} aria-label={mode === 'percent' ? 'Discount percent' : 'Discount amount'} />
          </div>
          {mode === 'percent' && <div className="discount-chips">{[5, 10, 15, 20, 25].map(option => <button type="button" key={option} aria-pressed={number === option} onClick={() => setValue(String(option))}>{option}%</button>)}</div>}
          <small className="discount-preview">{preview > 0 ? `−${money.format(preview)} · customer pays ${money.format(round(afterMember - preview))}` : `Ticket after member discount: ${money.format(afterMember)}`}</small>
        </> : <>
          <label>Who is it for?<input autoFocus value={recipient} maxLength={120} onChange={event => setRecipient(event.target.value)} placeholder="Name, @instagram or outlet" /></label>
          <PrDeliveryFields recipient={recipient} courier={courier} delivery={delivery} onCourier={chooseWay} onDelivery={setDelivery}
            onReceiver={({ recipient: name, ...details }) => { if (!recipient.trim() || recipient.trim().length < name.length) setRecipient(name); setDelivery(details) }} />
          {!courier && <small className="discount-preview">Free for the recipient. {money.format(afterMember)} of stock leaves as PR and is reported separately from sales.</small>}
        </>}
        <label>Reason<input value={reason} maxLength={300} onChange={event => setReason(event.target.value)} placeholder={kind === 'pr' ? 'e.g. Instagram seeding for winter drop' : 'Why this discount?'} /></label>
        <div className="discount-chips">{reasons.map(option => <button type="button" key={option} aria-pressed={reason === option} onClick={() => setReason(option)}>{option}</button>)}</div>
        <small className="discount-note">Saved with the sale under your name.</small>
        <div>
          <button type="button" className="pos-secondary-button" onClick={onClose}>Cancel</button>
          <button className="pos-primary-button" disabled={Boolean(problem)} title={problem}>{kind === 'pr' ? <Gift /> : <Check />}{problem || (kind === 'pr' ? courier ? 'Add to ticket' : 'Mark as PR' : 'Apply discount')}</button>
        </div>
      </form>
    </section>
  </div>
}

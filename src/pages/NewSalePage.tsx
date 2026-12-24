import { Img } from '../components/Img'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banknote, Check, Gift, Percent, Split, Truck, Minus, PackageSearch, Plus, UserRoundX, QrCode, Search, ShoppingCart, Trash2, WifiOff, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { AddItemSheet } from '../components/AddItemSheet'
import { PackedCards } from '../components/PackedCards'
import { PayQr, QrImage } from '../components/PayQr'
import { ApiError, apiRequest } from '../lib/api'
import { authClient } from '../lib/auth-client'
import { catalogQuery, isUnreachable, live, searchCatalog, serverQuery, useCatalog, usePaymentQr } from '../lib/catalog'
import { isLocal, nepalPhone, registerCustomer, searchCustomers, sendCustomer, useCustomerBook } from '../lib/customers'
import { queueSale } from '../lib/offline-db'
import { checkConnection, usePwa } from '../lib/pwa'
import { findRecordedSale, newestSaleTime, QUEUE_KEY, useSaleQueue } from '../lib/sale-queue'
import type { CatalogProduct, CatalogVariant, CustomerInput, PaymentMethod, PosCustomer as Customer, QueuedSale, Sale, SaleItemInput } from '../types/pos'
import { CustomerForm } from '../components/CustomerForm'
import { PrDeliveryFields } from '../components/PrDeliveryFields'
import { areaLabel } from '../lib/delivery'
import { deliveryProblem, EMPTY_DELIVERY, usePrReceivers, type PrDelivery } from '../lib/pr-delivery'

type Line = { product: CatalogProduct; variant: CatalogVariant; qty: number }

const money = new Intl.NumberFormat('en-NP', { style: 'currency', currency: 'NPR', maximumFractionDigits: 0 })
const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100

/** Colours and sizes of one product can have different offers. */
const saleOf = ({ product, variant }: Pick<Line, 'product' | 'variant'>) => variant.sale === undefined ? product.sale : variant.sale

/** The same rule the server uses: on a sale that does not combine with membership, the member pays the lower of the two prices. */
function memberDiscount(lines: Line[], percent: number) {
  if (!(percent > 0)) return 0
  let base = 0
  let beyondSale = 0
  for (const { product, variant, qty } of lines) {
    // Products an administrator excluded from membership discounts stay at full price.
    if (product.membershipDiscountEligible === false) continue
    const lineTotal = Number(variant.price) * qty
    if (!variant.originalPrice || saleOf({ product, variant })?.stackWithMembership) { base += lineTotal; continue }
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

// About how tall a product card is, in pixels, to keep the columns even: the photo, or its colours and rows of sizes.
function cardHeight(product: CatalogProduct) {
  const colours = [...new Set(product.variants.map((variant) => variant.color))]
  const rows = colours.reduce((sum, colour) => sum + Math.ceil(product.variants.filter((variant) => variant.color === colour).length / 4), 0)
  return Math.max(142, 58 + (product.name.length > 24 ? 16 : 0) + rows * 50 + (colours.length > 1 ? colours.length * 17 : 0))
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
  // The way a sale is recorded is fixed when the cashier confirms, so the total cannot change while the customer pays.
  const [confirming, setConfirming] = useState<null | 'live' | 'offline'>(null)
  // On phones the ticket is under the products; the bar that jumps to it goes away once it is on screen.
  const [ticketSeen, setTicketSeen] = useState(false)
  useEffect(() => {
    if (!tillPane.current) return
    const observer = new IntersectionObserver(([entry]) => setTicketSeen(entry!.isIntersecting), { rootMargin: '0px 0px -40% 0px' })
    observer.observe(tillPane.current)
    return () => observer.disconnect()
  }, [])
  const customerInput = useRef<HTMLInputElement>(null)
  const payButton = useRef<HTMLButtonElement>(null)
  const returnToPay = useRef(false)
  const [qrOpen, setQrOpen] = useState(false)
  const [picking, setPicking] = useState<{ product: CatalogProduct; variant: CatalogVariant } | null>(null)
  // The last attempt got no answer, so the server may already have this sale. Holds its newest sale from before that.
  const [unsure, setUnsure] = useState<{ after: string | null; items: SaleItemInput[] } | null>(null)
  const staff = authClient.useSession().data?.user
  const { offline } = usePwa()
  const offlineSale = confirming ? confirming === 'offline' : offline
  // Until the server is updated it would drop the customer of an offline sale, so those are sold without one.
  const offlineCustomers = useQuery(serverQuery).data?.offlineCustomers === true
  const walkIn = offlineSale && !offlineCustomers
  // The customer is in a hurry or prefers not to say: sold without a profile, which an admin can add later.
  const canSkip = useQuery(serverQuery).data?.walkInSales === true
  const [skipped, setSkipped] = useState(false)
  const [walkInName, setWalkInName] = useState('')
  const [walkInPhone, setWalkInPhone] = useState('')
  const [customerSearch, setCustomerSearch] = useState('')
  const [chosenCustomer, setCustomer] = useState<Customer | null>(null)
  // A saved customer can be minutes old and their tier may have changed since: ask before showing them a total.
  const latest = useQuery({
    queryKey: ['pos-customer-now', chosenCustomer?.normalizedPhone],
    enabled: Boolean(chosenCustomer) && !isLocal(chosenCustomer?.id ?? 'local:') && !offline,
    queryFn: async () => (await apiRequest<{ data: Customer[] }>(`/api/v1/pos/customers?limit=5&search=${encodeURIComponent(chosenCustomer!.normalizedPhone)}`, live(10_000))).data,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
  const checkingMember = latest.isLoading
  const fresh = latest.data?.find((item) => item.id === chosenCustomer?.id)
  const customer = walkIn || !chosenCustomer ? null : { ...chosenCustomer, ...fresh }
  const [newCustomer, setNewCustomer] = useState(false)
  // A cashier may withhold a discount the customer qualifies for; the server
  // records who did it and why. It can never be used to add a discount.
  const [applyDiscount, setApplyDiscount] = useState(true)
  const [waiverReason, setWaiverReason] = useState('')
  const [chosenManual, setManual] = useState<ManualDiscount | null>(null)
  // The server only takes till discounts live.
  const manual = offlineSale && chosenManual?.kind === 'discount' ? null : chosenManual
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

  function skipCustomer(skip: boolean) {
    setSkipped(skip)
    setWalkInName('')
    setWalkInPhone('')
    setCustomerSearch('')
  }
  function selectCustomer(next: Customer | null) {
    setCustomer(next)
    skipCustomer(false)
    setApplyDiscount(true)
    setWaiverReason('')
  }

  // This device's own list answers at once and works offline; the server adds anyone registered elsewhere since.
  const customerBook = useCustomerBook()
  const customerTerm = customerSearch.trim()
  const customers = useQuery({
    queryKey: ['pos-customers', customerTerm],
    enabled: customerTerm.length >= 3 && !offline,
    queryFn: async () => (await apiRequest<{ data: Customer[] }>(`/api/v1/pos/customers?limit=8&sort=name_asc&search=${encodeURIComponent(customerTerm)}`)).data,
  })
  const customerMatches = useMemo(() => {
    if (customerTerm.length < 2) return []
    const fresh = customers.data ?? []
    const seen = new Set(fresh.map((item) => item.id))
    return [...fresh, ...searchCustomers(customerBook, customerTerm).filter((item) => !seen.has(item.id))].slice(0, 8)
  }, [customerBook, customerTerm, customers.data])

  const catalog = useCatalog()
  const queued = useSaleQueue()
  // Sales waiting on this device have already left the shelf, whatever the server's count says.
  const products = useMemo(() => {
    const sold = new Map<string, number>()
    for (const sale of queued) for (const item of sale.items) sold.set(item.variantId, (sold.get(item.variantId) ?? 0) + item.qty)
    if (!sold.size) return catalog.data
    return catalog.data?.map(product => ({ ...product, variants: product.variants.map(variant => sold.has(variant.id) ? { ...variant, stockQty: Math.max(0, (variant.stockQty ?? 0) - sold.get(variant.id)!) } : variant) }))
  }, [catalog.data, queued])
  const shown = useMemo(() => searchCatalog(products ?? [], search), [products, search])
  const itemCount = lines.reduce((count, line) => count + line.qty, 0)
  const inTicket = (variantId: string) => lines.find(line => line.variant.id === variantId)?.qty ?? 0

  // A barcode scanner types the SKU and presses Enter. A scan is deliberate, and the next one may follow at once, so an exact SKU is added without the sheet.
  async function addBySku() {
    const term = search.trim().toLowerCase()
    if (!term) return
    const findIn = (list: CatalogProduct[]) => list.flatMap(product => product.variants.map(variant => ({ product, variant }))).find(({ variant }) => variant.sku.toLowerCase() === term)
    // Not here: it may have been added to the shop since the last refresh.
    const match = findIn(products ?? []) ?? (shown.length || offline ? undefined : findIn(await client.fetchQuery({ ...catalogQuery, staleTime: 0 }).catch(() => [])))
    if (match) { if (add(match.product, match.variant)) toast.success(`Added ${match.product.name} · ${match.variant.size}`); setSearch('') }
    // Enter on a phone keyboard after typing a name: just show the results.
    else if (shown.length) searchInput.current?.blur()
    else toast.error(`Nothing found for ${search.trim()}`)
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
  const paymentQr = usePaymentQr()

  /** Returns false when there is not enough stock left. */
  function add(product: CatalogProduct, variant: CatalogVariant, qty = 1) {
    const available = variant.stockQty ?? 0
    const already = inTicket(variant.id)
    if (available <= 0) { toast.error(`${variant.sku} is out of stock`); return false }
    if (already + qty > available) { toast.error(`Only ${available} units available`); return false }
    setLines(current => current.some(line => line.variant.id === variant.id)
      ? current.map(line => line.variant.id === variant.id ? { ...line, qty: line.qty + qty } : line)
      : [...current, { product, variant, qty }])
    return true
  }
  function quantity(id: string, qty: number) {
    const removed = lines.find(line => line.variant.id === id)
    if (qty <= 0 && removed) {
      setLines(current => current.filter(line => line.variant.id !== id))
      toast(`${removed.product.name} · ${removed.variant.size} removed`, { action: { label: 'Undo', onClick: () => setLines(current => current.some(line => line.variant.id === id) ? current : [...current, removed]) } })
      return
    }
    setLines(current => current.map(line => line.variant.id === id ? { ...line, qty: Math.min(qty, line.variant.stockQty ?? qty) } : line))
  }
  /** A sale started or ended while the ticket was open: show today's prices before anyone pays. */
  async function refreshTicketPrices() {
    const fresh = (await client.fetchQuery({ ...catalogQuery, staleTime: 0 })).flatMap(product => product.variants.map(variant => ({ product, variant })))
    setLines(current => current.map(line => ({ ...line, ...fresh.find(item => item.variant.id === line.variant.id) })))
    setSplitQrInput('')
  }

  const items = lines.map(line => ({ variantId: line.variant.id, qty: line.qty }))
  const unknown = skipped && !customer && !isPr && !walkIn
  const phoneWrong = unknown && walkInPhone.trim() !== '' && !nepalPhone(walkInPhone)
  const walkInDetails = unknown ? { ...(walkInName.trim() ? { walkInName: walkInName.trim() } : {}), ...(walkInPhone.trim() ? { walkInPhone: walkInPhone.trim() } : {}) } : {}
  const split = isSplit && !isPr ? { cashAmount: splitCash.toFixed(2), qrAmount: splitQr.toFixed(2) } : undefined

  /** Kept on this device and sent by itself when the server answers again. */
  async function saveOffline(): Promise<QueuedSale> {
    const sale: QueuedSale = {
      clientSaleId: crypto.randomUUID(),
      occurredAt: new Date().toISOString(),
      items,
      paymentMethod,
      ...(split ? { split } : {}),
      ...(customer ? { customer: { id: customer.id, name: customer.fullName } } : walkInDetails),
      ...(discountWithheld ? { discountWaiverReason: waiverReason.trim() } : {}),
      ...(staff ? { staffId: staff.id, staffName: staff.name } : {}),
      ...(unsure ? { maybeSavedAfter: unsure.after } : {}),
      previewItems: lines.map(({ product, variant, qty }) => ({ variantId: variant.id, qty, productName: product.name, sku: variant.sku, size: variant.size, color: variant.color, price: variant.price })),
      previewTotal: estimatedTotal.toFixed(2),
    }
    try { await queueSale(sale) } catch { throw new Error('This device could not save the sale. Free some storage space and try again. Do not hand over the items yet.') }
    return sale
  }

  async function saveLive(): Promise<Sale> {
    if (!customer && !isPr && !unknown) throw new Error('Select a customer before completing this sale.')
    if (unsure) {
      const recorded = await findRecordedSale(unsure.after, unsure.items)
      setUnsure(null)
      if (recorded) {
        if (JSON.stringify(unsure.items) === JSON.stringify(items)) return recorded
        throw new Error(`The earlier attempt was saved as ${recorded.saleNumber}, before you changed the ticket. Check History before charging again.`)
      }
    }
    // Also proves the server answers before anything is sent, so a failure up to here is safe to repeat.
    const after = await newestSaleTime()
    const customerProfileId = customer && isLocal(customer.id) ? await sendCustomer(customer.id) : customer?.id
    try {
      const { data } = await apiRequest<{ data: Sale }>('/api/v1/pos/sales', {
        method: 'POST',
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({
          ...(customerProfileId ? { customerProfileId } : unknown ? { walkIn: true, ...walkInDetails } : {}),
          paymentMethod: isPr ? 'cash' : paymentMethod,
          ...(manual ? { manualDiscount: manual.kind === 'pr'
            ? { kind: 'pr', recipient: manual.recipient, reason: manual.reason, ...(manual.delivery ? { delivery: manual.delivery } : {}) }
            : { kind: 'discount', [manual.mode]: manual.mode === 'percent' ? String(manual.value) : manual.value.toFixed(2), reason: manual.reason } } : {}),
          ...(split ? { split } : {}),
          items,
          // Chrome resends a request by itself when a connection drops; the server records one id once.
          requestId: crypto.randomUUID(),
          // Only an API that knows about sales accepts this check.
          ...(lines.every(line => line.product.sale !== undefined) ? { expectedSubtotal: subtotal.toFixed(2) } : {}),
          ...(discountWithheld ? { applyMembershipDiscount: false, discountWaiverReason: waiverReason.trim() } : {}),
        }),
      })
      if (!data?.id) throw new ApiError(0)
      return data
    } catch (error) {
      // No answer after sending: it may or may not be saved. The next try looks before it sends again.
      if (isUnreachable(error)) setUnsure({ after, items })
      throw error
    }
  }

  const complete = useMutation({
    mutationFn: async (mode: 'live' | 'offline') => mode === 'offline' ? { kind: 'queued' as const, queued: await saveOffline() } : { kind: 'synced' as const, sale: await saveLive() },
    onSuccess: result => {
      setLines([]); setSplitQrInput(''); setPaymentMethod('cash'); setManual(null); selectCustomer(null); setUnsure(null); setConfirming(null)
      if (result.kind === 'queued') void client.invalidateQueries({ queryKey: QUEUE_KEY })
      else void client.invalidateQueries({ queryKey: catalogQuery.queryKey })
      navigate('/success', { state: result })
    },
    onError: async (error: Error) => {
      if (isUnreachable(error)) {
        const online = await checkConnection()
        toast.error(online ? 'The connection dropped for a moment. The ticket is kept: press Complete sale again.' : 'No answer from the server. The ticket is kept: check the total, then save it as an offline sale.', { duration: 9_000 })
      } else toast.error(error.message, { duration: 7_000 })
      setConfirming(null)
      if (error instanceof ApiError && error.code === 'PRICES_CHANGED') refreshTicketPrices().catch(() => toast.error('The new prices did not load. Remove the items and add them again.'))
    },
  })
  const create = useMutation({
    mutationFn: async (input: CustomerInput) => {
      const phone = nepalPhone(input.phone)
      if (!phone) throw new Error('Enter a valid Nepal mobile number (10 digits starting with 9)')
      const email = input.email.trim().toLowerCase()
      const known = customerBook.find(item => item.normalizedPhone === phone || item.normalizedEmail === email)
      if (known) return { customer: known, known: true }
      return { customer: await registerCustomer(client, input, offline), known: false }
    },
    onSuccess: ({ customer: next, known }) => {
      selectCustomer(next); setNewCustomer(false); setCustomerSearch('')
      toast.success(known ? `${next.fullName} is already a customer. Selected.` : next.pending ? 'Customer saved on this device and selected' : 'Customer created and selected')
    },
    onError: (error: Error) => toast.error(error.message),
  })
  const prOffline = isPr && offlineSale
  const needsCustomer = !customer && !isPr && !walkIn && !unknown
  const cannotPay = !lines.length || (checkingMember && !confirming) || needsCustomer || complete.isPending || tooLarge || prOffline
  // On a phone the customer box is off screen above the items: the button goes there, and back once one is chosen.
  const askCustomer = needsCustomer && lines.length > 0
  function goToCustomer() {
    returnToPay.current = true
    customerInput.current?.focus({ preventScroll: true })
    customerInput.current?.closest('.customer-picker')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  useEffect(() => {
    if (!chosenCustomer || !returnToPay.current) return
    returnToPay.current = false
    payButton.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [chosenCustomer])
  function confirmSale() {
    if (phoneWrong) toast.error('Check the phone number (10 digits starting with 9), or leave it empty')
    else if (reasonMissing) toast.error('Enter a reason for removing the member discount')
    else if (isSplit && !isPr && !splitValid) toast.error('Enter how much is paid by QR and how much in cash')
    else setConfirming(offline ? 'offline' : 'live')
  }

  return <>
    {newCustomer && <div className="sale-confirm-backdrop" role="dialog" aria-modal="true"><section className="sale-confirm customer-create">
      <button className="sale-confirm-close" aria-label="Close" onClick={() => setNewCustomer(false)}><X /></button>
      <p>CREATE CUSTOMER</p><h2>NEW PROFILE</h2>
      {offline && <small className="offline-hint"><WifiOff />Saved on this device now, and registered when the internet is back.</small>}
      <CustomerForm pending={create.isPending} submitLabel="Create & select" onSubmit={input => create.mutate(input)} />
    </section></div>}
    <main className="sale-page"><section className="catalog-pane">
      <header className="admin-page-head"><div><p>COUNTER</p><h1>NEW SALE</h1></div><span className="catalog-count">{shown.length} products</span></header>
      {offline && <div className="offline-strip" role="status"><WifiOff /><span><strong>Offline. You can keep selling.</strong> Sales are saved on this device and send themselves when the internet is back.</span></div>}
      <form className="pos-search" onSubmit={event => { event.preventDefault(); void addBySku() }}><Search /><input ref={searchInput} autoFocus value={search} onChange={event => setSearch(event.target.value)} placeholder="Search product name or scan SKU" aria-label="Search product name or scan SKU" /><kbd>F2</kbd></form>
      {!products && catalog.isError ? <div className="admin-empty"><PackageSearch /><h2>CATALOGUE UNAVAILABLE</h2><p>Connect once so the products can be saved on this device.</p></div>
        : !products ? <div className="admin-loading">Loading products…</div>
        : !shown.length ? <div className="admin-empty"><PackageSearch /><h2>NO MATCHES</h2><p>Try another name, colour or SKU.</p></div>
        : <PackedCards items={shown} heightOf={cardHeight} render={product => {
          const colours = [...new Set(product.variants.map(variant => variant.color))]
          const stock = product.variants.reduce((sum, variant) => sum + (variant.stockQty ?? 0), 0)
          const prices = product.variants.map(variant => Number(variant.price))
          return <article className={`product-pick ${stock <= 0 ? 'is-out' : ''}`} key={product.id}>
            <div className="product-pick__thumb">{product.images[0] ? <Img size="small" src={product.images[0]} alt="" loading="lazy" /> : <span>{product.name.slice(0, 1)}</span>}<em className={stock <= 0 ? 'out' : stock <= 5 ? 'low' : ''}>{stock <= 0 ? 'Sold out' : `${stock} in stock`}</em>{product.sale && <b className="pos-sale-tag">{product.sale.isUpTo ? 'Up to ' : '−'}{product.sale.percent}%</b>}</div>
            <div className="product-pick__body">
              <h3>{product.name}</h3>
              <strong className={product.sale ? 'on-sale' : ''}>{prices.length && Math.min(...prices) !== Math.max(...prices) ? `${money.format(Math.min(...prices))}–${money.format(Math.max(...prices))}` : money.format(prices[0] ?? 0)}{product.variants[0]?.originalPrice && Math.min(...prices) === Math.max(...prices) && <s>{money.format(Number(product.variants[0].originalPrice))}</s>}</strong>
              {colours.map(colour => <div className="product-pick__row" key={colour}>
                {colours.length > 1 && <span>{colour}</span>}
                <div>{product.variants.filter(variant => variant.color === colour).sort((a, b) => sizeRank(a.size) - sizeRank(b.size)).map(variant => {
                  const left = (variant.stockQty ?? 0) - inTicket(variant.id)
                  return <button type="button" key={variant.id} disabled={left <= 0} title={`${variant.sku} · ${variant.stockQty ?? 0} in stock`} aria-label={`Add ${product.name} ${variant.color} ${variant.size}, ${left} left`} onClick={() => setPicking({ product, variant })} className={inTicket(variant.id) ? 'in-ticket' : ''}>
                    <b>{variant.size}</b><small>{left <= 0 ? 'out' : left}</small>
                  </button>
                })}</div>
              </div>)}
            </div>
          </article>
        }} />}
    </section><aside className="till-pane" ref={tillPane}>
      <header><div><ShoppingCart /><span>CURRENT TICKET</span></div><strong>{String(itemCount).padStart(2, '0')}</strong></header>
      <div className="customer-picker">
        <header><span>Customer / membership</span>{!walkIn && <button type="button" onClick={() => setNewCustomer(true)}><Plus />New</button>}</header>
        {walkIn ? <div className="offline-strip"><WifiOff /><span>Offline sales are saved without a customer for now{chosenCustomer ? `, so ${chosenCustomer.fullName}'s discount and points do not apply` : ''}. Normal shop price.</span></div> : customer ? <><p><strong>{customer.fullName}</strong> <span>{customer.normalizedPhone.replace('+977', '')}</span><button type="button" onClick={() => selectCustomer(null)}>Change</button></p>
          <div className="membership-ticket-summary"><span>{customer.pending ? 'New · waiting to be registered' : customer.tierName ?? 'No active tier'}</span><strong>{memberPercent > 0 ? `${memberPercent}% member price` : 'Standard price'}</strong>{customer.eligibleNetSpend !== undefined && <small>Eligible spend: {money.format(Number(customer.eligibleNetSpend))}</small>}</div>
          {memberPercent > 0 && <div className={`discount-control ${applyDiscount ? '' : 'withheld'}`}>
            <label><input type="checkbox" checked={applyDiscount} onChange={event => setApplyDiscount(event.target.checked)} /><span>Apply member discount</span></label>
            {!applyDiscount && <>
              <input value={waiverReason} maxLength={300} onChange={event => setWaiverReason(event.target.value)} placeholder="Reason for removing the discount (required)" aria-label="Reason for removing the member discount" />
              <small>This sale will be logged under your name with this reason.</small>
            </>}
          </div>}
        </> : unknown ? <div className="unknown-customer">
          <p><UserRoundX /><span><strong>Unknown customer</strong><small>No details needed. An admin can add them later.</small></span><button type="button" onClick={() => skipCustomer(false)}>Change</button></p>
          <div>
            <input value={walkInName} maxLength={120} autoComplete="off" onChange={event => setWalkInName(event.target.value)} placeholder="Name (optional)" aria-label="Name, optional" />
            <input value={walkInPhone} maxLength={32} type="tel" inputMode="tel" autoComplete="off" aria-invalid={phoneWrong} onChange={event => setWalkInPhone(event.target.value)} placeholder="Phone (optional)" aria-label="Phone, optional" />
          </div>
        </div> : <><input ref={customerInput} value={customerSearch} onChange={event => setCustomerSearch(event.target.value)} placeholder="Search phone, email, or name" aria-label="Search customers" />
          {customerMatches.map(result => <button type="button" className="customer-match" key={result.id} onClick={() => { selectCustomer(result); setCustomerSearch('') }}><strong>{result.fullName}</strong><span>{result.normalizedPhone?.replace('+977', '')}{Number(result.discountPercent ?? 0) > 0 ? ` · ${Number(result.discountPercent)}% off` : ''}</span></button>)}
          {customerTerm.length >= 3 && !customerMatches.length && !customers.isFetching && <button type="button" className="customer-match none" onClick={() => setNewCustomer(true)}><strong>No match</strong><span>Add as a new customer</span></button>}
          {canSkip && !isPr && <button type="button" className="customer-skip" onClick={() => skipCustomer(true)}><UserRoundX /><span><strong>Customer in a hurry?</strong>Continue without details</span></button>}</>}
      </div>
      <div className="ticket-lines">{lines.length ? lines.map(line => <article key={line.variant.id}>
        <div><p>{line.variant.sku}</p><h3>{line.product.name}</h3><span>{line.variant.size} / {line.variant.color}</span>{line.product.membershipDiscountEligible === false && <em className="no-discount-tag">No member discount</em>}{line.variant.originalPrice && saleOf(line) && <em className="sale-line-tag">{saleOf(line)!.name} −{saleOf(line)!.percent}%</em>}</div>
        <strong>{money.format(Number(line.variant.price) * line.qty)}{line.variant.originalPrice && <s>{money.format(Number(line.variant.originalPrice) * line.qty)}</s>}</strong>
        <div className="ticket-quantity"><button type="button" aria-label="One less" onClick={() => quantity(line.variant.id, line.qty - 1)}><Minus /></button><span>{line.qty}</span><button type="button" aria-label="One more" disabled={line.qty >= (line.variant.stockQty ?? line.qty + 1)} onClick={() => quantity(line.variant.id, line.qty + 1)}><Plus /></button></div>
        <button type="button" className="ticket-remove" aria-label={`Remove ${line.product.name}`} onClick={() => quantity(line.variant.id, 0)}><Trash2 /></button>
      </article>) : <div className="empty-ticket"><ShoppingCart /><p>Tap a size to add an item.</p></div>}</div>
      <div className="till-bottom">
        {manual ? <div className={`manual-discount-chip ${isPr ? 'pr' : ''}`}>
          {parcel ? <Truck /> : isPr ? <Gift /> : <Percent />}
          <div><strong>{isPr ? `PR giveaway · ${manual.recipient}` : manual.mode === 'percent' ? `${manual.value}% off` : `${money.format(manual.value)} off`}</strong><small>{parcel ? `Courier to ${parcel.name}, ${areaLabel(parcel.branch)}` : manual.reason}</small></div>
          <button type="button" onClick={() => setDiscountOpen(true)}>Edit</button>
          <button type="button" aria-label="Remove discount" onClick={() => setManual(null)}><X /></button>
        </div> : offlineSale ? <small className="offline-hint"><Percent />{chosenManual ? 'Your discount is off: discounts need the internet.' : 'Discounts and PR giveaways need the internet.'}</small> : <button type="button" className="add-discount-button" disabled={!lines.length} onClick={() => setDiscountOpen(true)}><Percent />Discount or PR giveaway</button>}
        {isPr ? <div className="pr-no-payment"><Gift /><span>{parcel ? 'No payment. Items leave stock now, and the admin packs and sends the parcel.' : 'No payment. Items leave stock as a PR giveaway and do not count as sales.'}</span></div> : <><div className="payment-methods"><p>Payment method</p><button className={paymentMethod === 'cash' ? 'selected' : ''} onClick={() => setPaymentMethod('cash')}><Banknote />Cash</button><button className={paymentMethod === 'qr' ? 'selected' : ''} onClick={() => setPaymentMethod('qr')}><QrCode />QR</button><button className={isSplit ? 'selected' : ''} onClick={() => setPaymentMethod('split')}><Split />Split</button></div>
        {isSplit && <div className="split-amounts"><label><span>QR amount</span><input inputMode="decimal" placeholder="0" value={splitQrInput} onChange={event => setSplitQrInput(event.target.value.replace(/[^0-9.]/g, ''))} /></label><label><span>Cash amount</span><input inputMode="decimal" placeholder="0" value={splitQr > 0 && splitCash >= 0 ? String(splitCash) : ''} onChange={event => { const cash = Number(event.target.value.replace(/[^0-9.]/g, '')) || 0; setSplitQrInput(cash > 0 && cash < estimatedTotal ? String(Math.round((estimatedTotal - cash) * 100) / 100) : '') }} /></label><small className={splitQrInput && !splitValid ? 'invalid' : ''}>{!lines.length ? 'Add items first, then enter one amount; the other fills in.' : splitValid ? `QR ${money.format(splitQr)} + cash ${money.format(splitCash)} = ${money.format(estimatedTotal)}` : splitQrInput ? `Each part must be more than zero and together equal ${money.format(estimatedTotal)}.` : 'Enter one amount; the other fills in.'}</small></div>}
        {usesQr && <button type="button" className="qr-card" onClick={() => setQrOpen(true)}>{paymentQr.data ? <QrImage query={paymentQr} /> : <QrCode />}<span><strong>Show QR to customer</strong><small>{[paymentQr.data?.providerName, paymentQr.data?.accountName].filter(Boolean).join(' · ') || 'Tap to open full screen'}</small></span><b>{money.format(isSplit ? splitQr : estimatedTotal)}</b></button>}</>}
        <div className="till-total">{saleSavings > 0 && <><span>Normal price</span><strong>{money.format(subtotal + saleSavings)}</strong><span>Sale</span><strong>−{money.format(saleSavings)}</strong></>}<span>Merchandise subtotal</span><strong>{money.format(subtotal)}</strong>{discountAmount > 0 && <><span>Member discount · {discountPercent}%</span><strong>−{money.format(discountAmount)}</strong></>}{discountWithheld && <><span>Member discount removed</span><strong>{money.format(0)}</strong></>}{manual && manualAmount > 0 && <><span>{isPr ? 'PR giveaway · 100%' : manual.mode === 'percent' ? `Discount · ${manual.value}%` : 'Discount'}</span><strong>−{money.format(manualAmount)}</strong></>}<span>{isPr ? 'To pay' : 'Estimated total'}</span><strong>{money.format(estimatedTotal)}</strong></div>
        {unsure && <div className="offline-strip warn"><WifiOff /><span>The last try got no answer. The app checks whether it was saved before sending it again.</span></div>}
        <button ref={payButton} type="button" className={`complete-sale-button ${isPr ? 'pr' : ''} ${askCustomer ? 'ask' : ''}`} disabled={cannotPay && !askCustomer} onClick={askCustomer ? goToCustomer : confirmSale}>{complete.isPending ? 'Saving…' : checkingMember && lines.length ? 'Checking member…' : prOffline ? 'PR needs the internet' : needsCustomer && lines.length ? 'Select a customer' : tooLarge ? 'Discount is too large' : parcel ? 'Create PR parcel' : isPr ? 'Record PR giveaway' : offlineSale ? 'Save offline sale' : 'Complete sale'}<span>{askCustomer ? '↑' : '→'}</span></button>
        {askCustomer && canSkip && <button type="button" className="skip-at-pay" onClick={() => skipCustomer(true)}><UserRoundX />Sell without customer details</button>}
        <small>{offlineSale ? 'Prices are the ones last saved on this device.' : 'Member discounts are checked again by the server at payment.'}</small>
      </div>
    </aside></main>
    {/* On phones and small tablets the ticket sits below the catalogue; this bar jumps to it. */}
    {!ticketSeen && <button type="button" className={`ticket-jump ${itemCount ? 'has-items' : ''}`} onClick={() => tillPane.current?.scrollIntoView({ behavior: 'smooth' })}>
      <ShoppingCart /><span>{itemCount} {itemCount === 1 ? 'item' : 'items'}{isPr ? ` · PR for ${manual.recipient}` : customer ? ` · ${customer.fullName}` : unknown ? ' · unknown customer' : ' · no customer yet'}</span><strong>{money.format(estimatedTotal)}</strong>
    </button>}
    {picking && <AddItemSheet key={picking.variant.id} product={picking.product} variants={[...picking.product.variants].sort((a, b) => a.color.localeCompare(b.color) || sizeRank(a.size) - sizeRank(b.size))} picked={picking.variant} inTicket={inTicket} onClose={() => setPicking(null)} onAdd={(variant, qty) => { if (add(picking.product, variant, qty)) toast.success(`Added ${qty} × ${picking.product.name} · ${variant.size}`, { duration: 1800 }); setPicking(null) }} />}
    {qrOpen && !confirming && <PayQr query={paymentQr} amount={isSplit ? splitQr : estimatedTotal} note={isSplit ? `QR part of ${money.format(estimatedTotal)}` : undefined} onClose={() => setQrOpen(false)} />}
    {confirming && usesQr && !isPr && <PayQr query={paymentQr} amount={isSplit ? splitQr : estimatedTotal} note={isSplit ? `QR part of ${money.format(estimatedTotal)}` : `${itemCount} ${itemCount === 1 ? 'item' : 'items'}`} pending={complete.isPending} paidLabel={isSplit ? 'Both received' : 'Payment received'} onPaid={() => complete.mutate(confirming)} onClose={() => setConfirming(null)}>
      {isSplit && <dl className="sale-split"><dt>By QR</dt><dd>{money.format(splitQr)}</dd><dt>In cash</dt><dd>{money.format(splitCash)}</dd></dl>}
      {offlineSale && <small className="offline-hint"><WifiOff />Offline: check the payment on your own phone too. The sale is saved on this device.</small>}
    </PayQr>}
    {confirming && (isPr || !usesQr) && <div className="sale-confirm-backdrop" role="dialog" aria-modal="true">
      {isPr ? <section className="sale-confirm pr-confirm">
        <button className="sale-confirm-close" disabled={complete.isPending} onClick={() => setConfirming(null)}><X /></button>
        <p>{parcel ? 'PR PARCEL' : 'PR GIVEAWAY'}</p>
        <h2>{parcel ? 'SEND' : 'GIVE AWAY'} {itemCount} {itemCount === 1 ? 'ITEM' : 'ITEMS'}?</h2>
        <span>To <b>{manual.recipient}</b> · {manual.reason}</span>
        <strong>{money.format(subtotal)}<small> worth of stock · customer pays {money.format(0)}</small></strong>
        {parcel && <address className="pr-send-to"><Truck /><div><strong>{parcel.name} · {parcel.phone.replace('+977', '')}</strong><span>{parcel.address}</span><span>{areaLabel(parcel.branch)} · {parcel.deliveryType === 'Door2Branch' ? 'pick up at branch' : 'home delivery'}</span></div></address>}
        <em className="sale-qr-hint">{parcel ? 'Read the address back to them. The admin books the courier after packing, so a mistake can still be fixed.' : <>Stock goes down now and is recorded under your name as a PR giveaway.</>}</em>
        <div>
          <button className="admin-secondary" disabled={complete.isPending} onClick={() => setConfirming(null)}>Review ticket</button>
          <button className="admin-primary" disabled={complete.isPending} onClick={() => complete.mutate(confirming)}>{parcel ? <Truck /> : <Gift />}{parcel ? 'Create parcel' : 'Record giveaway'}</button>
        </div>
      </section> : <section className="sale-confirm">
        <button className="sale-confirm-close" aria-label="Close" disabled={complete.isPending} onClick={() => setConfirming(null)}><X /></button>
        <p>{offlineSale ? 'OFFLINE SALE' : 'CONFIRM SALE'}</p>
        <h2>Collect {money.format(estimatedTotal)} in cash</h2>
        <ul className="confirm-items">{lines.map(line => <li key={line.variant.id}><span>{line.qty} × {line.product.name} · {line.variant.size} / {line.variant.color}</span><b>{money.format(Number(line.variant.price) * line.qty)}</b></li>)}</ul>
        <span>{itemCount} {itemCount === 1 ? 'item' : 'items'}{customer ? ` · ${customer.fullName}` : unknown ? ` · ${walkInName.trim() || 'Unknown customer'}` : ''}{discountAmount > 0 ? ` · member ${discountPercent}% off` : ''}{discountWithheld ? ' · member discount removed' : ''}{manual?.kind === 'discount' ? ` · ${manual.mode === 'percent' ? `${manual.value}%` : money.format(manual.value)} off` : ''}</span>
        {offlineSale && <small className="offline-hint"><WifiOff />Saved on this device now, and sent when the internet is back.</small>}
        <footer>
          <button className="admin-secondary" disabled={complete.isPending} onClick={() => setConfirming(null)}>Review ticket</button>
          <button autoFocus className="admin-primary" disabled={complete.isPending} onClick={() => complete.mutate(confirming)}><Check />{complete.isPending ? 'Saving…' : offlineSale ? 'Cash received, save' : 'Confirm sale'}</button>
        </footer>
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
          <button type="button" className="admin-secondary" onClick={onClose}>Cancel</button>
          <button className="admin-primary" disabled={Boolean(problem)} title={problem}>{kind === 'pr' ? <Gift /> : <Check />}{problem || (kind === 'pr' ? courier ? 'Add to ticket' : 'Mark as PR' : 'Apply discount')}</button>
        </div>
      </form>
    </section>
  </div>
}

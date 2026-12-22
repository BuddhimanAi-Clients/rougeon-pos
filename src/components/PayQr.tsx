import { useEffect, useState, type ReactNode } from 'react'
import { ArrowLeft, Check, ImageOff } from 'lucide-react'
import type { PaymentQr } from '../types/pos'

const money = new Intl.NumberFormat('en-NP', { style: 'currency', currency: 'NPR', maximumFractionDigits: 0 })
type Query = { data?: PaymentQr | null; isPending: boolean; refetch: () => unknown }

/** The payment QR, or why there is none to show. */
export function QrImage({ query }: { query: Query }) {
  const [failed, setFailed] = useState('')
  const qr = query.data
  if (!qr) return <div className="pay-qr-state">{query.isPending ? 'Loading payment QR…' : <><ImageOff /><span>No payment QR to show. Use the printed counter QR, or ask an admin to add one under Payment QR.</span><button type="button" className="admin-secondary" onClick={() => query.refetch()}>Try again</button></>}</div>
  if (failed === qr.qrImageUrl) return <div className="pay-qr-state"><ImageOff /><span>The QR photo did not load. Use the printed counter QR.</span><button type="button" className="admin-secondary" onClick={() => setFailed('')}>Try again</button></div>
  return <img src={qr.qrImageUrl} alt={`Payment QR${qr.providerName ? ` for ${qr.providerName}` : ''}`} onError={() => setFailed(qr.qrImageUrl)} />
}

/** Fills the screen so the customer can scan it off the cashier's phone or the counter monitor. */
export function PayQr({ query, amount, note, children, pending, paidLabel, onPaid, onClose }: { query: Query; amount: number; note?: string; children?: ReactNode; pending?: boolean; paidLabel?: string; onPaid?: () => void; onClose: () => void }) {
  // The screen must not dim or lock while the customer is scanning it.
  useEffect(() => {
    let lock: WakeLockSentinel | undefined
    let closed = false
    const keepAwake = () => { if (document.visibilityState === 'visible') navigator.wakeLock?.request('screen').then((next) => { if (closed) void next.release(); else lock = next }).catch(() => undefined) }
    keepAwake()
    document.addEventListener('visibilitychange', keepAwake)
    return () => { closed = true; document.removeEventListener('visibilitychange', keepAwake); void lock?.release().catch(() => undefined) }
  }, [])
  const qr = query.data
  return <div className="pay-qr" role="dialog" aria-modal="true" aria-label="Payment QR">
    <section>
      <header><p>SCAN TO PAY</p><strong>{money.format(amount)}</strong>{note && <span>{note}</span>}</header>
      <figure><QrImage query={query} />{qr && (qr.providerName || qr.accountName || qr.accountIdentifier) && <figcaption>{[qr.providerName, qr.accountName, qr.accountIdentifier].filter(Boolean).join(' · ')}</figcaption>}</figure>
      {children}
      {onPaid && <em>Confirm only after the customer shows the successful payment.</em>}
      <footer><button type="button" className="admin-secondary" disabled={pending} onClick={onClose}><ArrowLeft />Back to ticket</button>{onPaid && <button type="button" className="admin-primary" disabled={pending} onClick={onPaid}><Check />{pending ? 'Saving…' : paidLabel ?? 'Payment received'}</button>}</footer>
    </section>
  </div>
}

import { useEffect, useState } from 'react'
import { Check, Minus, Plus, X } from 'lucide-react'
import type { CatalogProduct, CatalogVariant } from '../types/pos'
import { Img } from './Img'

const money = new Intl.NumberFormat('en-NP', { style: 'currency', currency: 'NPR', maximumFractionDigits: 0 })

/** Nothing goes on the ticket by a stray tap: check the item, size and quantity, then confirm. */
export function AddItemSheet({ product, variants, picked, inTicket, onAdd, onClose }: { product: CatalogProduct; variants: CatalogVariant[]; picked: CatalogVariant; inTicket: (variantId: string) => number; onAdd: (variant: CatalogVariant, qty: number) => void; onClose: () => void }) {
  const [variantId, setVariantId] = useState(picked.id)
  const [qty, setQty] = useState(1)
  const variant = variants.find((item) => item.id === variantId) ?? picked
  const already = inTicket(variant.id)
  const left = Math.max(0, (variant.stockQty ?? 0) - already)
  const count = Math.min(qty, Math.max(1, left))
  const colours = new Set(variants.map((item) => item.color)).size
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return <div className="sale-confirm-backdrop sheet" role="dialog" aria-modal="true" aria-label={`Add ${product.name}`} onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <form className="sale-confirm add-sheet" onSubmit={(event) => { event.preventDefault(); if (left > 0) onAdd(variant, count) }}>
      <button type="button" className="sale-confirm-close" aria-label="Close" onClick={onClose}><X /></button>
      <p>ADD TO TICKET</p>
      <div className="add-sheet-item">
        <div>{product.images[0] ? <Img size="small" src={product.images[0]} alt="" /> : <span>{product.name.slice(0, 1)}</span>}</div>
        <section><h2>{product.name}</h2><strong>{variant.size} / {variant.color}</strong><b>{money.format(Number(variant.price))}{variant.originalPrice && <s>{money.format(Number(variant.originalPrice))}</s>}</b><small>{left} left{already ? ` · ${already} already on the ticket` : ''}</small></section>
      </div>
      {variants.length > 1 && <div className="add-sheet-sizes" role="group" aria-label="Size">{variants.map((item) => {
        const free = (item.stockQty ?? 0) - inTicket(item.id)
        return <button type="button" key={item.id} aria-pressed={item.id === variant.id} disabled={free <= 0} onClick={() => { setVariantId(item.id); setQty(1) }}>{item.size}{colours > 1 && <small>{item.color}</small>}</button>
      })}</div>}
      <div className="add-sheet-qty"><span>Quantity</span><div><button type="button" aria-label="One less" disabled={count <= 1} onClick={() => setQty(count - 1)}><Minus /></button><output>{count}</output><button type="button" aria-label="One more" disabled={count >= left} onClick={() => setQty(count + 1)}><Plus /></button></div></div>
      <footer><button type="button" className="admin-secondary" onClick={onClose}>Cancel</button><button autoFocus className="admin-primary" disabled={left <= 0}><Check />{left <= 0 ? 'Out of stock' : `Add ${count} · ${money.format(Number(variant.price) * count)}`}</button></footer>
    </form>
  </div>
}

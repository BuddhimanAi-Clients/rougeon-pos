import { useQuery } from '@tanstack/react-query'
import { Hand, Home, RotateCcw, Store, Truck } from 'lucide-react'
import { apiRequest } from '../lib/api'
import { areaLabel, useDeliveryQuote } from '../lib/delivery'
import type { PrDelivery } from '../lib/pr-delivery'
import { DeliveryAreaSelect } from './DeliveryAreaSelect'

type Receiver = PrDelivery & { recipient: string }

const money = new Intl.NumberFormat('en-NP', { style: 'currency', currency: 'NPR', maximumFractionDigits: 0 })

/** Hand it over at the counter, or send it with the courier that website orders use. */
export function PrDeliveryFields({ recipient, courier, delivery, onCourier, onDelivery, onReceiver }: {
  recipient: string
  courier: boolean
  delivery: PrDelivery
  onCourier: (courier: boolean) => void
  onDelivery: (delivery: PrDelivery) => void
  onReceiver: (receiver: Receiver) => void
}) {
  const search = recipient.trim()
  const receivers = useQuery({
    queryKey: ['pr-receivers', search],
    enabled: courier,
    queryFn: async () => (await apiRequest<{ data: Receiver[] }>(`/api/v1/pos/sales/pr-receivers${search ? `?search=${encodeURIComponent(search)}` : ''}`)).data,
  })
  const quote = useDeliveryQuote(courier ? delivery.branch : '')
  const options = quote.data ?? []
  const chosen = options.find((option) => option.deliveryType === delivery.deliveryType) ?? options[0]
  const set = (change: Partial<PrDelivery>) => onDelivery({ ...delivery, ...change })
  const known = (receivers.data ?? []).filter((receiver) => receiver.phone !== delivery.phone).slice(0, 3)

  return <>
    <div className="pr-ways" role="radiogroup" aria-label="How does it reach them?">
      <button type="button" role="radio" aria-checked={!courier} onClick={() => onCourier(false)}><Hand /><strong>Hand over now</strong><small>They are here</small></button>
      <button type="button" role="radio" aria-checked={courier} onClick={() => onCourier(true)}><Truck /><strong>Send by courier</strong><small>Nepal Can Move</small></button>
    </div>
    {courier && <fieldset className="pr-courier">
      <legend>Where should it go?</legend>
      {known.length > 0 && <div className="pr-known"><span><RotateCcw />Sent before</span>{known.map((receiver) => <button type="button" key={receiver.phone} onClick={() => onReceiver(receiver)}><strong>{receiver.name}</strong><small>{areaLabel(receiver.branch)} · {receiver.phone.replace('+977', '')}</small></button>)}</div>}
      <div className="pr-pair">
        <label>Receiver’s name<input value={delivery.name} maxLength={120} autoComplete="off" onChange={(event) => set({ name: event.target.value })} placeholder="Full name" /></label>
        <label>Phone<input value={delivery.phone} maxLength={20} type="tel" inputMode="tel" autoComplete="off" onChange={(event) => set({ phone: event.target.value })} placeholder="98XXXXXXXX" /></label>
      </div>
      <label htmlFor="pr-area">Delivery area</label>
      <DeliveryAreaSelect id="pr-area" value={delivery.branch} onChange={(branch) => set({ branch, deliveryType: 'Door2Door' })} />
      <label>Full address<textarea rows={2} value={delivery.address} maxLength={500} onChange={(event) => set({ address: event.target.value })} placeholder="Street, house or landmark, ward" /></label>
      {options.length > 1 && <div className="pr-types" role="radiogroup" aria-label="Delivery type">{options.map((option) => <button type="button" role="radio" key={option.deliveryType} aria-checked={option === chosen} onClick={() => set({ deliveryType: option.deliveryType })}>{option.deliveryType === 'Door2Branch' ? <Store /> : <Home />}<span>{option.deliveryType === 'Door2Branch' ? 'Pick up at branch' : 'Home delivery'}</span><b>{money.format(Number(option.deliveryFee))}</b></button>)}</div>}
      <p className="pr-fee"><span>Receiver pays <b>{money.format(0)}</b></span><span>{chosen ? <>Store pays the courier <b>{money.format(Number(chosen.deliveryFee))}</b></> : quote.isError ? <button type="button" onClick={() => quote.refetch()}>Delivery fee did not load. Try again</button> : delivery.branch ? 'Checking the delivery fee…' : 'Store pays the courier'}</span></p>
    </fieldset>}
  </>
}

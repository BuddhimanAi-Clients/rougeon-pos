import { Check, MapPin, Truck } from 'lucide-react'
import { areaLabel } from '../lib/delivery'
import { parcelStatus } from '../lib/pr-delivery'
import type { SaleDelivery } from '../types/pos'

const STEPS = [['confirmed', 'To pack'], ['packed', 'Packed'], ['shipped', 'On the way'], ['delivered', 'Delivered']] as const

/** Where a PR parcel is and who it goes to, so the till can answer "has it been sent?". */
export function PrParcel({ delivery }: { delivery: SaleDelivery }) {
  const at = STEPS.findIndex(([status]) => status === delivery.status)
  return <section className="pr-parcel">
    <header><Truck /><div><p>PR PARCEL</p><strong>{delivery.orderNumber}</strong></div><em className={delivery.status}>{parcelStatus[delivery.status]}</em></header>
    {delivery.status === 'cancelled'
      ? <p className="pr-parcel-note">This parcel was cancelled or came back. Its items are in stock again.</p>
      : <ol>{STEPS.map(([status, label], index) => <li key={status} className={index < at ? 'done' : index === at ? 'now' : ''}><i>{index < at || delivery.status === 'delivered' ? <Check /> : index + 1}</i>{label}</li>)}</ol>}
    <address><MapPin /><div><strong>{delivery.name} · {delivery.phone?.replace('+977', '')}</strong><span>{delivery.address}</span><span>{areaLabel(delivery.branch)} · {delivery.deliveryType === 'Door2Branch' ? 'pick up at branch' : 'home delivery'}</span></div></address>
    {delivery.trackingId && <dl><div><dt>Nepal Can Move no.</dt><dd>{delivery.trackingId}</dd></div>{delivery.carrierStatus && <div><dt>Courier says</dt><dd>{delivery.carrierStatus}</dd></div>}</dl>}
  </section>
}

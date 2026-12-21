import { useQuery } from '@tanstack/react-query'
import { apiRequest } from './api'
import type { DeliveryType } from '../types/delivery'
import type { SaleDelivery } from '../types/pos'
import { isNepalMobile } from './delivery'

export type PrDelivery = { name: string; phone: string; address: string; branch: string; deliveryType: DeliveryType }

export type PrReceiver = PrDelivery & { recipient: string }

/** People PR was sent to before. A server without PR parcels does not have this list. */
export function usePrReceivers(search: string, enabled: boolean) {
  return useQuery({
    queryKey: ['pr-receivers', search],
    enabled,
    retry: false,
    queryFn: async () => (await apiRequest<{ data: PrReceiver[] }>(`/api/v1/pos/sales/pr-receivers${search ? `?search=${encodeURIComponent(search)}` : ''}`)).data,
  })
}

export const EMPTY_DELIVERY: PrDelivery = { name: '', phone: '', address: '', branch: '', deliveryType: 'Door2Door' }

/** The first thing still missing, worded for the button, or nothing when it can be sent. */
export function deliveryProblem(delivery: PrDelivery) {
  if (delivery.name.trim().length < 2) return 'Enter the receiver’s name'
  if (!isNepalMobile(delivery.phone)) return 'Enter a valid mobile number'
  if (!delivery.branch) return 'Choose the delivery area'
  if (delivery.address.trim().length < 5) return 'Enter the full address'
  return ''
}

export const parcelStatus: Record<SaleDelivery['status'], string> = { pending: 'To pack', confirmed: 'To pack', packed: 'Packed', shipped: 'On the way', delivered: 'Delivered', cancelled: 'Cancelled' }

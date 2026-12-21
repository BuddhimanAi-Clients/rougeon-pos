import { useQuery } from '@tanstack/react-query'
import { apiRequest } from './api'
import type { DeliveryBranch, DeliveryType } from '../types/delivery'

const HOUR = 60 * 60 * 1000

/** The areas Nepal Can Move delivers to. They rarely change, so the list is kept for the visit. */
export function useDeliveryBranches() {
  return useQuery({
    queryKey: ['delivery-branches'],
    staleTime: HOUR,
    queryFn: async () => (await apiRequest<{ data: DeliveryBranch[] }>('/api/v1/shipping/branches')).data,
  })
}

/** What the courier charges for an area: home delivery first, then branch pickup where it is offered. */
export function useDeliveryQuote(branch: string) {
  return useQuery({
    queryKey: ['delivery-quote', branch],
    enabled: Boolean(branch),
    staleTime: HOUR / 2,
    retry: 1,
    queryFn: async () => (await apiRequest<{ data: { options: Array<{ deliveryType: DeliveryType; deliveryFee: string }> } }>(`/api/v1/shipping/quote?branch=${encodeURIComponent(branch)}`)).data.options,
  })
}

/** "ITAHARI" as "Itahari". */
export function areaLabel(name: string | null | undefined) {
  return (name ?? '').toLowerCase().replace(/(^|[\s\-(/])([a-z])/g, (_match, lead: string, letter: string) => lead + letter.toUpperCase())
}

export function isNepalMobile(phone: string) {
  return /^(\+?977)?9\d{9}$/.test(phone.replace(/[\s().-]/g, ''))
}

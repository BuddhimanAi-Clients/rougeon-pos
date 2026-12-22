import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, X } from 'lucide-react'
import { toast } from 'sonner'
import { ApiError, apiRequest } from '../lib/api'
import { customersQuery } from '../lib/catalog'
import { nepalPhone } from '../lib/customers'
import type { CustomerInput, PosCustomer, Sale } from '../types/pos'
import { CustomerForm } from './CustomerForm'

const money = new Intl.NumberFormat('en-NP', { style: 'currency', currency: 'NPR', maximumFractionDigits: 0 })
type Way = 'find' | 'new' | 'note'
const find = async (term: string) => (await apiRequest<{ data: PosCustomer[] }>(`/api/v1/pos/customers?limit=6&sort=name_asc&search=${encodeURIComponent(term)}`)).data

/** For an admin: someone who was in a hurry came back with their details. */
export function AddCustomerDialog({ sale, onClose }: { sale: Sale; onClose: () => void }) {
  const client = useQueryClient()
  const [way, setWay] = useState<Way>('find')
  const [search, setSearch] = useState(sale.walkInPhone?.replace('+977', '') ?? '')
  const [chosen, setChosen] = useState<PosCustomer | null>(null)
  const [name, setName] = useState(sale.walkInName ?? '')
  const [phone, setPhone] = useState(sale.walkInPhone?.replace('+977', '') ?? '')
  const term = search.trim()
  const matches = useQuery({ queryKey: ['pos-customers', term], enabled: term.length >= 2, queryFn: () => find(term) })

  const save = useMutation({
    mutationFn: async (input: { customer: PosCustomer } | { create: CustomerInput } | { walkInName: string; walkInPhone: string }) => {
      const patch = (body: unknown) => apiRequest<{ data: { customer: { fullName: string } | null; newTier: string | null } }>(`/api/v1/pos/sales/${sale.id}/customer`, { method: 'PATCH', body: JSON.stringify(body) })
      if ('walkInName' in input) return (await patch(input)).data
      const customer = 'customer' in input ? input.customer : (await apiRequest<{ data: PosCustomer }>('/api/v1/pos/customers', { method: 'POST', body: JSON.stringify(input.create) })).data
      return (await patch({ customerProfileId: customer.id })).data
    },
    onSuccess: ({ customer, newTier }) => {
      void client.invalidateQueries({ queryKey: ['pos-sale', sale.id] })
      void client.invalidateQueries({ queryKey: ['pos-sales'] })
      void client.invalidateQueries({ queryKey: ['receipt', sale.id] })
      void client.invalidateQueries({ queryKey: customersQuery.queryKey })
      toast.success(customer ? `${customer.fullName} added to this sale${newTier ? `, and is now ${newTier}` : ''}` : 'Details saved')
      onClose()
    },
    onError: async (error: Error, input) => {
      // Registered already: show that customer to pick instead of a dead end.
      if (error instanceof ApiError && error.code === 'CUSTOMER_ALREADY_EXISTS' && 'create' in input) {
        const known = (await find(nepalPhone(input.create.phone) ?? input.create.phone).catch(() => []))[0] ?? (await find(input.create.email).catch(() => []))[0]
        if (known) { setSearch(known.normalizedPhone.replace('+977', '')); setChosen(known); setWay('find'); toast.info(`${known.fullName} is already a customer. Check and add them.`); return }
      }
      toast.error(error.message)
    },
  })
  const noteWrong = phone.trim() !== '' && !nepalPhone(phone)

  return <div className="sale-confirm-backdrop" role="dialog" aria-modal="true" aria-label="Add customer details" onKeyDown={event => { if (event.key === 'Escape') onClose() }}>
    <section className="sale-confirm customer-create add-customer">
      <button type="button" className="sale-confirm-close" aria-label="Close" onClick={onClose}><X /></button>
      <p>UNKNOWN CUSTOMER</p><h2>Add their details</h2>
      <div className="add-customer-ways" role="tablist">
        {([['find', 'Find'], ['new', 'New'], ['note', 'Name only']] as const).map(([id, label]) => <button type="button" role="tab" key={id} aria-selected={way === id} onClick={() => setWay(id)}>{label}</button>)}
      </div>
      {way === 'find' && <div className="add-customer-find">
        <input autoFocus type="search" value={search} onChange={event => { setSearch(event.target.value); setChosen(null) }} placeholder="Search phone, email or name" aria-label="Search customers" />
        {(chosen ? [chosen] : matches.data ?? []).map(item => <button type="button" className={`customer-match ${chosen?.id === item.id ? 'chosen' : ''}`} key={item.id} aria-pressed={chosen?.id === item.id} onClick={() => setChosen(chosen?.id === item.id ? null : item)}><strong>{item.fullName}</strong><span>{item.normalizedPhone?.replace('+977', '')}{chosen?.id === item.id && <Check />}</span></button>)}
        {!chosen && term.length >= 2 && matches.data?.length === 0 && <button type="button" className="customer-match none" onClick={() => setWay('new')}><strong>No match</strong><span>Add as a new customer</span></button>}
        <button type="button" className="admin-primary" disabled={!chosen || save.isPending} onClick={() => chosen && save.mutate({ customer: chosen })}>{save.isPending ? 'Saving…' : chosen ? `Add ${chosen.fullName}` : 'Choose a customer'}</button>
      </div>}
      {way === 'new' && <CustomerForm pending={save.isPending} submitLabel="Create & add to sale" name={name} phone={phone || (/^[\d\s+-]+$/.test(term) ? term : '')} onSubmit={create => save.mutate({ create })} />}
      {way === 'note' && <form onSubmit={event => { event.preventDefault(); if (!noteWrong) save.mutate({ walkInName: name.trim(), walkInPhone: phone.trim() }) }}>
        <label>Name<input value={name} maxLength={120} onChange={event => setName(event.target.value)} /></label>
        <label className="wide">Phone (optional)<input type="tel" inputMode="tel" value={phone} maxLength={32} aria-invalid={noteWrong} onChange={event => setPhone(event.target.value)} placeholder="98XXXXXXXX" /></label>
        <button className="admin-primary" disabled={save.isPending || noteWrong || (!name.trim() && !phone.trim())}>{save.isPending ? 'Saving…' : noteWrong ? 'Check the phone number' : 'Save name'}</button>
      </form>}
      <small className="add-customer-note">{way === 'note' ? 'Only noted on this sale. No membership, and you can add the full details later.' : `The amount paid stays the same. ${money.format(Number(sale.total))} counts towards their ${new Date(sale.createdAt).getFullYear()} membership. This cannot be changed to another customer afterwards.`}</small>
    </section>
  </div>
}

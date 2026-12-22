import { useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Search, Users } from 'lucide-react'
import { apiRequest } from '../lib/api'

type Customer = { id: string; fullName: string; normalizedPhone: string; normalizedEmail: string; tierName: string | null; discountPercent: string; eligibleNetSpend: string }
const money = new Intl.NumberFormat('en-NP', { style: 'currency', currency: 'NPR', maximumFractionDigits: 0 })

export function PosCustomersPage() {
  const [search, setSearch] = useState('')
  const term = search.trim()
  const customers = useQuery({ queryKey: ['pos-directory', term], placeholderData: keepPreviousData, queryFn: () => apiRequest<{ data: Customer[] }>(`/api/v1/pos/customers?limit=50&sort=name_asc${term ? `&search=${encodeURIComponent(term)}` : ''}`) })
  return <main className="admin-page"><header className="admin-page-head"><div><p>CUSTOMER RELATIONSHIPS</p><h1>CUSTOMERS</h1><span>Profiles, member status, and spend in the current membership year.</span></div></header>
    <div className="admin-toolbar"><form onSubmit={(event) => event.preventDefault()}><Search /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, phone, or email" aria-label="Search customers" /><button>Search</button></form></div>
    <section className="admin-data-table pos-customer-table"><div className="admin-table-head"><span>Customer</span><span>Membership</span><span>Year spend</span></div>
      {customers.isPending ? <div className="admin-loading">Loading customer profiles…</div>
        : customers.data?.data.length ? customers.data.data.map((customer) => <article key={customer.id}><span><strong>{customer.fullName}</strong><small>{customer.normalizedPhone} · {customer.normalizedEmail}</small></span><span>{customer.tierName ? <em className="admin-status active">{customer.tierName} · {customer.discountPercent}%</em> : <em className="admin-status neutral">Not activated</em>}</span><strong data-label="Spent this year">{money.format(Number(customer.eligibleNetSpend))}</strong></article>)
        : <div className="admin-empty compact"><Users /><h2>No customers found</h2><p>Try a broader search.</p></div>}
    </section>
  </main>
}

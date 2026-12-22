import { useQuery } from '@tanstack/react-query'
import { Cake } from 'lucide-react'
import { apiRequest } from '../lib/api'

type Customer = { id: string; fullName: string; normalizedPhone: string; preferredCalendar: 'AD' | 'BS'; birthDate: string; bsBirthMonth: number | null; bsBirthDay: number | null; tierName?: string | null }

function birthdayDate(customer: Customer) {
  if (customer.preferredCalendar === 'BS' && customer.bsBirthMonth && customer.bsBirthDay) return `BS ${String(customer.bsBirthMonth).padStart(2, '0')}/${String(customer.bsBirthDay).padStart(2, '0')}`
  return `${new Intl.DateTimeFormat('en-NP', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(customer.birthDate))} (AD)`
}

export function PosBirthdaysPage() {
  const birthdays = useQuery({ queryKey: ['pos-birthdays'], queryFn: () => apiRequest<{ data: Customer[] }>('/api/v1/pos/customers/birthdays?mode=upcoming&limit=100') })
  return <main className="admin-page"><header className="admin-page-head"><div><p>CUSTOMER MOMENTS</p><h1>BIRTHDAYS</h1><span>Upcoming calendar-aware birthdays for customer outreach.</span></div></header>
    <section className="admin-panel"><header><div><p>UPCOMING</p><h2>Celebrating soon</h2></div><strong>{birthdays.data?.data.length ?? 0}</strong></header>
      <div className="birthday-list">{birthdays.data?.data.length ? birthdays.data.data.map((customer) => <article key={customer.id}><Cake /><span><strong>{customer.fullName}</strong><small>{customer.normalizedPhone} · {birthdayDate(customer)}</small></span><em>{customer.tierName ?? 'No tier'}</em></article>) : <div className="admin-empty-inline">{birthdays.isPending ? 'Loading birthdays…' : 'No upcoming birthdays.'}</div>}</div>
    </section>
  </main>
}

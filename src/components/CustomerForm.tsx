import { useState } from 'react'
import { toast } from 'sonner'
import type { CustomerInput } from '../types/pos'
import { Select } from './Select'

/** The details of a new customer. */
export function CustomerForm({ pending, submitLabel, name = '', phone = '', onSubmit }: { pending: boolean; submitLabel: string; name?: string; phone?: string; onSubmit: (input: CustomerInput) => void }) {
  const [dobCalendar, setDobCalendar] = useState<'AD' | 'BS'>('AD')
  return <form onSubmit={event => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const date = String(form.get('dob')).split('-').map(Number)
    const text = (field: string) => String(form.get(field) ?? '').trim()
    if (date[1]! > 12 || date[2]! > 32) { toast.error('Check the date of birth'); return }
    onSubmit({ fullName: text('fullName'), phone: text('phone'), email: text('email'), dobCalendar, dob: { year: date[0]!, month: date[1]!, day: date[2]! } })
  }}>
    <label>Full name<input name="fullName" defaultValue={name} required /></label>
    <label>Phone<input name="phone" type="tel" inputMode="tel" autoComplete="off" placeholder="98XXXXXXXX" defaultValue={phone} required /></label>
    <label>Email<input name="email" type="email" inputMode="email" autoComplete="off" required /></label>
    <label>Birthday calendar<Select value={dobCalendar} onChange={event => setDobCalendar(event.target.value as 'AD' | 'BS')}><option value="AD">AD (English)</option><option value="BS">BS (Nepali)</option></Select></label>
    {dobCalendar === 'AD'
      ? <label>Date of birth<input key="ad" name="dob" type="date" max={new Date().toISOString().slice(0, 10)} required /></label>
      : <label>Date of birth (BS, YYYY-MM-DD)<input key="bs" name="dob" pattern="\d{4}-\d{1,2}-\d{1,2}" placeholder="2057-05-15" required /></label>}
    <button className="admin-primary" disabled={pending}>{pending ? 'Saving…' : submitLabel}</button>
  </form>
}

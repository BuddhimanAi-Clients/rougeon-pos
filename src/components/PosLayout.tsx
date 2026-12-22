import { useCallback, useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Cake, ChartNoAxesCombined, ChevronRight, Cloud, CloudOff, History, LogOut, Menu, PanelLeftClose, PanelLeftOpen, RefreshCw, ShieldAlert, ShoppingCart, Users, X } from 'lucide-react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { authClient } from '../lib/auth-client'
import { customersQuery, forgetCustomers, serverQuery, useCatalog, usePaymentQr, warmPhotos } from '../lib/catalog'
import { useMiniMenu } from '../lib/mini-menu'
import { useCustomerQueue } from '../lib/customers'
import { belongsTo, describeSync, syncQueue, useSaleQueue } from '../lib/sale-queue'
import type { UserRole } from '../types/pos'
import { usePwa } from '../lib/pwa'

const nav = [
  { to: '/sale', label: 'New sale', icon: ShoppingCart },
  { to: '/dashboard', label: 'Dashboard', icon: ChartNoAxesCombined },
  { to: '/customers', label: 'Customers', icon: Users },
  { to: '/birthdays', label: 'Birthdays', icon: Cake },
  { to: '/history', label: 'History', icon: History },
  { to: '/sync', label: 'Sync status', icon: RefreshCw },
]

export function RequireStaff() {
  const { data: session, isPending } = authClient.useSession()
  if (isPending) return <div className="admin-gate">Checking terminal access…</div>
  if (!session) { window.location.replace('/login'); return null }
  const role = (session.user as { role?: UserRole }).role
  if (role !== 'cashier' && role !== 'admin') return <div className="admin-gate"><ShieldAlert /><h1>STAFF ACCESS ONLY.</h1><p>This account cannot operate the POS terminal.</p><button onClick={() => authClient.signOut().then(() => window.location.replace('/login'))}>Use another account</button></div>
  return <PosLayout user={session.user} />
}

function PosLayout({ user }: { user: { id: string; name: string; email: string } }) {
  const client = useQueryClient()
  // Offline when the device has no connection or the server does not answer.
  const { offline } = usePwa()
  const [menu, setMenu] = useState(false)
  const { mini, toggle: toggleMini } = useMiniMenu()
  const { pathname } = useLocation()
  const title = nav.find((item) => pathname.startsWith(item.to))?.label ?? (pathname.startsWith('/receipt') ? 'Receipt' : 'Counter')
  const waiting = useSaleQueue()
  const newCustomers = useCustomerQueue().filter((customer) => !customer.serverId)
  const sendable = waiting.filter((sale) => belongsTo(sale, user.id) && !sale.lastError).length + newCustomers.filter((customer) => !customer.lastError).length
  const unsent = waiting.length + newCustomers.length

  // Kept ready from any screen, so the till can go offline at any moment.
  const catalog = useCatalog().data
  const qr = usePaymentQr().data
  useQuery(customersQuery)
  useQuery(serverQuery)
  useEffect(() => {
    const warm = () => { void warmPhotos([...(qr ? [qr.qrImageUrl] : []), ...(catalog ?? []).flatMap((product) => product.images.slice(0, 1))]) }
    warm()
    // On the very first visit the service worker takes over a moment after the page has loaded.
    navigator.serviceWorker?.addEventListener('controllerchange', warm)
    return () => navigator.serviceWorker?.removeEventListener('controllerchange', warm)
  }, [catalog, qr, offline])

  const sendWaiting = useCallback(async () => {
    try {
      const outcome = await syncQueue(client, user.id)
      if (outcome.failed || outcome.review || outcome.repriced) toast.warning(describeSync(outcome), { id: 'offline-sync', duration: 12_000 })
      else if (outcome.synced) toast.success(describeSync(outcome), { id: 'offline-sync' })
    } catch { /* Nothing is lost: the sales stay on this device and the next try sends them. */ }
  }, [client, user.id])
  // Offline sales send themselves: when the connection returns, when the app comes back to the front, and every minute.
  useEffect(() => {
    if (offline || !sendable) return
    void sendWaiting()
    const onVisible = () => { if (document.visibilityState === 'visible') void sendWaiting() }
    const timer = window.setInterval(() => void sendWaiting(), 60_000)
    document.addEventListener('visibilitychange', onVisible)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible) }
  }, [offline, sendable, sendWaiting])

  async function signOut() {
    // Signing back in needs the server, so signing out offline would close the till.
    if (offline) { toast.error('You are offline. Sign out when the internet is back, or you could not sign in again.'); return }
    if (sendable) await sendWaiting()
    const result = await authClient.signOut().catch(() => ({ error: true }))
    if (result.error) toast.error('Could not sign out. Check the connection and try again.')
    else { await forgetCustomers().catch(() => undefined); window.location.replace('/login') }
  }

  return <div className={`admin-shell ${mini ? 'menu-mini' : ''}`}>
    <aside className={`admin-sidebar ${menu ? 'open' : ''}`}>
      <header><Link to="/sale" onClick={() => setMenu(false)}><i className="brand-star" aria-hidden="true" />ROGUEON<span>POS</span></Link><button aria-label="Close menu" onClick={() => setMenu(false)}><X /></button></header>
      <nav>{nav.map(({ to, label, icon: Icon }) => <NavLink to={to} key={to} aria-label={label} title={mini ? label : undefined} onClick={() => setMenu(false)}><Icon /><span>{label}</span><ChevronRight /></NavLink>)}</nav>
      <footer><div><span>{user.name?.slice(0, 1).toUpperCase()}</span><p>{user.name}<small>{user.email}</small></p></div><button aria-label="Sign out" onClick={() => { void signOut() }}><LogOut /></button></footer>
    </aside>
    {menu && <button className="admin-backdrop" aria-label="Close menu" onClick={() => setMenu(false)} />}
    <section className="admin-workspace">
      <header className="admin-topbar">
        <button className="admin-menu" aria-label="Open menu" onClick={() => setMenu(true)}><Menu /></button>
        <button type="button" className="menu-size" aria-expanded={!mini} aria-label={mini ? 'Show the full menu' : 'Minimise the menu'} title={mini ? 'Show the full menu' : 'Minimise the menu'} onClick={toggleMini}>{mini ? <PanelLeftOpen /> : <PanelLeftClose />}</button>
        <div><span>ROGUEON / COUNTER</span><strong>{title}</strong></div>
        <Link to="/sync" className={`connection-link ${offline ? 'offline' : 'online'}`} aria-label={`${offline ? 'Offline' : 'Online'}${unsent ? `, ${unsent} waiting to send` : ''}`}>{offline ? 'Offline' : 'Online'}{unsent > 0 && <b>{unsent}</b>}{offline ? <CloudOff /> : <Cloud />}</Link>
      </header>
      <Outlet />
    </section>
  </div>
}

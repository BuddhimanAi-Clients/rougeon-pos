import { useEffect } from 'react'
import { RefreshCw, WifiOff } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { applyUpdate, notePageChange, usePwa } from '../lib/pwa'
import { dateTime } from '../lib/time'

function age(iso: string) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return dateTime(iso)
}

/** Offline (read-only) banner and the "new version" prompt of the installed app. */
export function PwaStatus() {
  const { offline, savedAt, updateReady, missing } = usePwa()
  const { pathname } = useLocation()
  useEffect(() => { notePageChange() }, [pathname])
  return <>
    {offline && pathname !== '/sale' && pathname !== '/sync' && pathname !== '/success' && <div className={`pwa-offline${missing ? ' missing' : ''}`} role="status"><WifiOff /><span><strong>Offline.</strong> {missing ? 'This screen was not opened on this device before going offline, so some of it has nothing saved to show. ' : `Showing what this device saved${savedAt ? `, last updated ${age(savedAt)}` : ''}. `}New sale still works.</span></div>}
    {updateReady && !offline && <div className="pwa-update" role="status"><span>A new version is ready.</span><button type="button" onClick={applyUpdate}><RefreshCw />Reload</button></div>}
  </>
}

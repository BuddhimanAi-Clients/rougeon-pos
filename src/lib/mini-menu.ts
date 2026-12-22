import { useState } from 'react'

const KEY = 'rogueon-menu'
const saved = () => { try { return localStorage.getItem(KEY) === 'mini' } catch { return false } }

/** The left menu shown as icons only on computers. Remembered on this device. */
export function useMiniMenu() {
  const [mini, setMini] = useState(saved)
  const toggle = () => {
    setMini(!mini)
    try { localStorage.setItem(KEY, mini ? 'full' : 'mini') } catch { /* Private window: it still works until the page is closed. */ }
  }
  return { mini, toggle }
}

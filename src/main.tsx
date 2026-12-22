import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
import { Toaster } from 'sonner'
import App from './App'
import './fonts.css'
import './admin-ui.css'
import './index.css'
import { PwaStatus } from './components/PwaStatus'
import { registerPwa } from './lib/pwa'
import { restoreSaved } from './lib/catalog'

const queryClient = new QueryClient({ defaultOptions: {
  // always: the browser's own online flag can be wrong, so it never holds a query back. Offline, the service worker
  // answers from saved data.
  // Mutations fail at once offline (read-only) instead of waiting to replay later.
  mutations: { networkMode: 'always' },
  queries: { networkMode: 'always', retry: 1, refetchOnWindowFocus: false, staleTime: 15_000 } } })
// Show the saved catalogue at once; the live one replaces it as soon as it arrives.
void restoreSaved(queryClient)
createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={queryClient}><BrowserRouter><App /><PwaStatus /><Toaster position="top-center" richColors /></BrowserRouter></QueryClientProvider></StrictMode>)

registerPwa(() => { void queryClient.invalidateQueries() })

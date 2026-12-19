import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
import { Toaster } from 'sonner'
import App from './App'
import './index.css'
import { PwaStatus } from './components/PwaStatus'
import { registerPwa } from './lib/pwa'

const queryClient = new QueryClient({ defaultOptions: {
  // offlineFirst: offline, queries still ask the service worker, which answers from saved data.
  // Mutations fail at once offline (read-only) instead of waiting to replay later.
  mutations: { networkMode: 'always' },
  queries: { networkMode: 'offlineFirst', retry: 1, refetchOnWindowFocus: false, staleTime: 15_000 } } })
createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={queryClient}><BrowserRouter><App /><PwaStatus /><Toaster position="top-center" richColors /></BrowserRouter></QueryClientProvider></StrictMode>)

registerPwa(() => { void queryClient.invalidateQueries() })

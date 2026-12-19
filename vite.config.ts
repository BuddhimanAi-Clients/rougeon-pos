import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { rogueonPwa } from './pwa.vite.ts'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  return {
    plugins: [react(), rogueonPwa({ app: 'pos', apiUrl: env.VITE_API_URL ?? 'http://localhost:3000' })],
  }
})

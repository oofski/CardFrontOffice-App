import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * In development the web app runs on :5173 and forwards /api and /health to
 * the API on :3000, so the browser sees ONE origin, exactly as in staging and
 * production (where the API serves the built app). Cookies, the CSRF header
 * and Better Auth's origin check behave the same in all three.
 */
const api = process.env.API_ORIGIN ?? 'http://localhost:3000'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: api, changeOrigin: false },
      '/health': { target: api }
    }
  },
  preview: { port: 5173, strictPort: true },
  build: { outDir: 'dist', sourcemap: true, chunkSizeWarningLimit: 900 }
})

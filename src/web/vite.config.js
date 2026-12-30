import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { join } from 'node:path'

export default defineConfig({
  envDir: '../..',
  build: {
    outDir: '../../dist', emptyOutDir: true,
    rollupOptions: { input: ['index.html', 'capture.html'].map(name => join(import.meta.dirname, name)) },
  },
  experimental: {
    renderBuiltUrl(name, { hostId }) {
      if (hostId === 'capture.html') return './' + name
    },
  },
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.SIB_WEB_PORT || 18429),
    fs: {
      allow: ['.', '../shared', '../../node_modules'],
      deny: ['**/.data/**', '**/.git/**', '**/.env*', '**/*.{crt,pem}'],
    },
    // Keep the browser-facing Host for the API's same-origin check.
    proxy: { '^/(team/)?api(/|$)': { target: 'http://127.0.0.1:18423', changeOrigin: false } },
  },
})

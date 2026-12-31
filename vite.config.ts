import path from 'node:path'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // Ship updates without asking. The alternative ('prompt') needs UI to
      // offer the reload, which there is nowhere to put yet.
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon-180x180.png'],
      manifest: {
        name: 'Finance Tracker',
        short_name: 'Finance',
        description:
          'Track where your money sits and what it is for, across every wallet.',
        // Matches the light background (--background) so the Android status
        // bar and the splash screen don't flash a different colour on launch.
        theme_color: '#f5f5f2',
        background_color: '#f5f5f2',
        display: 'standalone',
        scope: '/',
        start_url: '/',
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'maskable-icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // iOS fetches its launch screen itself when the app is added to the
        // home screen; precaching all 38 would download them on every device.
        globIgnores: ['splash/**'],
        cleanupOutdatedCaches: true,
        /*
         * No runtimeCaching for Supabase: this worker only keeps the app
         * itself. The data's offline copy is per account, in IndexedDB
         * (`lib/offline`), so signing out can remove it.
         */
      },
      // A service worker in dev is a classic source of "why isn't my change
      // showing". Test the PWA against `npm run build && npm run preview`.
      devOptions: { enabled: false },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      // The rules, shared with the `api` Edge Function that runs them online.
      '@engine': path.resolve(import.meta.dirname, './supabase/functions/api/engine'),
    },
  },
  server: { port: 8101 },
  preview: { port: 8201 },
})

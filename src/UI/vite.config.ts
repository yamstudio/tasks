import { svelte } from '@sveltejs/vite-plugin-svelte';
import { svelteTesting } from '@testing-library/svelte/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';
import { navigateFallbackDenylist } from './src/lib/navigateDenylist';

// In development the API runs on its launch-settings port; the browser only ever talks to the Vite origin.
const api = process.env.TASKS_API_URL ?? 'http://localhost:5247';

const port = Number(process.env.TASKS_UI_PORT ?? 5273);

export default defineConfig({
  plugins: [
    svelte(),
    svelteTesting(),
    // The service worker precaches the app shell and the WebAssembly core, so the app opens with no network. It never
    // touches /api (the sync engine owns that traffic) or /.auth (the host's sign-in). Not built under Vitest.
    ...(process.env.VITEST
      ? []
      : [
          VitePWA({
            registerType: 'prompt', // a new version waits until the person taps "Reload", so an update never swaps code mid-edit
            injectRegister: false,
            manifest: false, // public/manifest.webmanifest is the manifest
            workbox: {
              globPatterns: ['**/*.{js,mjs,css,html,svg,png,ico,webmanifest,wasm,json}'],
              navigateFallback: 'index.html',
              navigateFallbackDenylist,
              maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
              cleanupOutdatedCaches: true,
            },
          }),
        ]),
  ],
  server: { port, strictPort: true, proxy: { '/api': api } },
  preview: { port, strictPort: true, proxy: { '/api': api } },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts'],
    setupFiles: ['./src/test-setup.ts'],
    // The WebAssembly core's published JavaScript lives outside the project; let Node import it as it is.
    server: { deps: { external: [/\/Wasm\/bin\//] } },
  },
});

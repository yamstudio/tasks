import { svelte } from '@sveltejs/vite-plugin-svelte';
import { svelteTesting } from '@testing-library/svelte/vite';
import { defineConfig } from 'vitest/config';

// In development the API runs on its launch-settings port; the browser only ever talks to the Vite origin.
const api = process.env.TASKS_API_URL ?? 'http://localhost:5247';

const port = Number(process.env.TASKS_UI_PORT ?? 5273);

export default defineConfig({
  plugins: [svelte(), svelteTesting()],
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

import { defineConfig, devices } from '@playwright/test';

// End-to-end tests run the real API against a scratch database (`tasks_e2e`, recreated empty each run), never the
// dev database. They use their own ports, so a dev server pointed at real data can never be picked up by mistake.
const API_PORT = 5290;
const UI_PORT = 5274;

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL: `http://localhost:${UI_PORT}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, grepInvert: /@phone/ },
    { name: 'phone', use: { ...devices['Pixel 7'] }, grep: /@phone/ },
  ],
  webServer: [
    {
      command: `../../scripts/dev-api.zsh -d tasks_e2e -r -p ${API_PORT}`,
      url: `http://localhost:${API_PORT}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
    {
      // The production build, served as shipped: a dev server can reload the page mid-test (late dependency
      // optimization, HMR), which erases typed text and makes tests flaky.
      // `wasm:copy` fails with a clear message if the core has not been published (scripts/publish-wasm.zsh).
      command: 'npm run wasm:copy && npm run build && npm run preview',
      env: { TASKS_UI_PORT: String(UI_PORT), TASKS_API_URL: `http://localhost:${API_PORT}` },
      url: `http://localhost:${UI_PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});

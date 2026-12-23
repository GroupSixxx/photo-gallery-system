import { defineConfig, devices } from '@playwright/test';

/**
 * Full-stack browser E2E config (owned by Meaza; tests live in `client/e2e/`).
 *
 * The stack is expected to be running already (e.g. `docker compose up -d`),
 * with the SPA available through the Nginx edge (default http://127.0.0.1:8080).
 */
export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts/,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8080',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});

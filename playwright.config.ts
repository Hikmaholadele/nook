import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests against a production build and a real Postgres, so they cover
 * what development mode leaves out: the service worker, secure cookies and
 * the migration script.
 *
 * The database has its own variable on purpose. The tests create accounts, so
 * they must never pick up the DATABASE_URL of a real deployment.
 */
const PORT = 3100;
const databaseUrl = process.env.E2E_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/nook_e2e";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // No retries: a test that only passes the second time is a bug to look at.
  retries: 0,
  workers: 2,
  reporter: process.env.CI ? [["github"], ["list"], ["html", { open: "never" }]] : [["list"]],
  expect: { timeout: 10_000 },
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: devices["Desktop Chrome"] }],
  webServer: {
    command: `npm run db:migrate && npm run build && npm start -- --port ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    timeout: 240_000,
    env: {
      DATABASE_URL: databaseUrl,
      AUTH_SECRET: "end-to-end-tests-only-not-a-real-secret",
    },
  },
});

import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 45_000,
  // Every test starts its own copy of the desktop app, so run them one at a time.
  workers: 1,
  reporter: 'list',
  use: { trace: 'off', actionTimeout: 8_000 }
})

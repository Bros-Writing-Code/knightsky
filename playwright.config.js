// @ts-check
import { defineConfig, devices } from '@playwright/test';

const PORT = 5173;
// 127.0.0.1, not localhost: auth.js only uses the ATProto loopback client on a loopback host.
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: 'e2e',
  // A stray test.only should fail CI instead of silently skipping the rest.
  forbidOnly: Boolean(process.env.CI),
  // One retry in CI absorbs a slow runner; locally a failure should show up straight away.
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
  },
  // Chromium only, to keep CI fast. Chessground handles cross-browser input itself.
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npm run dev -- --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
  },
});

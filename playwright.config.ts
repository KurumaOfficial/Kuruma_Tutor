import { defineConfig } from '@playwright/test';

const url = process.env.KT_TEST_URL ?? 'http://127.0.0.1:18082';
export default defineConfig({
  testDir: './qa',
  testMatch: '**/*.spec.ts',
  workers: 1,
  timeout: 35000,
  outputDir: './test-results',
  use: {
    baseURL: url, browserName: 'chromium', reducedMotion: 'reduce',
    launchOptions: { executablePath: process.env.KT_TEST_CHROME },
    screenshot: 'only-on-failure',
  },
  webServer: process.env.KT_TEST_URL ? undefined : {
    command: 'go run ./cmd/kuruma',
    url: url + '/api/v1/ready', timeout: 120000,
    env: {
      APP_ENV: 'benchmark', STORE_DRIVER: 'memory', DEMO_MODE: '1', CUSTOM_PROJECTS_ENABLED: '1',
      BENCHMARK_NOW: '2027-03-26T12:00:00Z', PORT: '18082', APP_ORIGIN: url,
      ADMIN_PASSWORD: 'isolated-e2e-password', ADMIN_PASSWORD_HASH: '',
      SESSION_SECRET: 'isolated-e2e-session', TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '', SMTP_ADDR: '', RESEND_API_KEY: '', RESEND_FROM: '',
    },
  },
});

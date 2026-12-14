import { defineConfig } from '@playwright/test';

const url = process.env.KT_TEST_URL ?? 'http://127.0.0.1:18082';
const quizURL = process.env.KT_TEST_URL ?? 'http://127.0.0.1:18083';
function testServer(origin: string, direct = false) {
  return {
    command: 'go run ./cmd/kuruma',
    url: origin + '/api/v1/ready', timeout: 120000,
    env: {
      APP_ENV: 'benchmark', STORE_DRIVER: 'memory', DEMO_MODE: '1', CUSTOM_PROJECTS_ENABLED: '1',
      BENCHMARK_NOW: '2027-03-26T12:00:00Z', PORT: new URL(origin).port, APP_ORIGIN: origin,
      ADMIN_PASSWORD: 'isolated-e2e-password', ADMIN_PASSWORD_HASH: '',
      SESSION_SECRET: 'isolated-e2e-session', TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '', SMTP_ADDR: '', RESEND_API_KEY: '', RESEND_FROM: '',
      DEEPSEEK_API_KEY: '', DEEPSEEK_API_KEY_FILE: '', QUIZ_DIRECT_ENABLED: direct ? '1' : '0',
    },
  };
}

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
  // Exercise both the default owner-only deployment and direct access.
  projects: [
    { name: 'site', testIgnore: '**/quiz.spec.ts' },
    { name: 'quiz', testMatch: '**/quiz.spec.ts', use: { baseURL: quizURL } },
  ],
  webServer: process.env.KT_TEST_URL ? undefined : [testServer(url), testServer(quizURL, true)],
});

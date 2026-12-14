import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const password = randomBytes(15).toString('base64url');
const origin = 'http://127.0.0.1:18084';
const env = {
  ...process.env, APP_ENV: 'development', STORE_DRIVER: 'memory', DEMO_MODE: '0', BENCHMARK_NOW: '',
  APP_ORIGIN: origin, BIND_HOST: '127.0.0.1', PORT: '18084', TRUST_LOCAL_PROXY: '0',
  ADMIN_PASSWORD: password, ADMIN_PASSWORD_HASH: '', SESSION_SECRET: randomBytes(32).toString('base64url'),
  BOOKING_SECRET: '', TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '', SMTP_ADDR: '', RESEND_API_KEY: '', RESEND_FROM: '',
};
if (!env.DEEPSEEK_API_KEY && !env.DEEPSEEK_API_KEY_FILE) {
  console.error('Set DEEPSEEK_API_KEY_FILE in .env.local before starting the quiz preview.');
  process.exit(1);
}
console.log(`Open ${origin}/admin?lang=ru#tests\nTemporary local password  ${password}`);
const result = spawnSync('go', ['run', './cmd/kuruma'], { env, stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

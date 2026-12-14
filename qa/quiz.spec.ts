import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';

async function login(page: Page) {
  await page.goto('/admin?lang=ru#tests');
  await page.locator('#password').fill(process.env.KT_TEST_PASSWORD ?? 'isolated-e2e-password');
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('heading', { name: 'Тесты «На Урок»' })).toBeVisible();
  await expect(page).toHaveURL(/\/admin#tests$/);
}

test('private quiz tab respects demo mode and keeps unsaved schedule edits', async ({ page }) => {
  await login(page);
  await expect(page.getByRole('button', { name: 'Пройти тест с ИИ' })).toBeDisabled();
  await expect(page.getByRole('status')).toContainText('В деморежиме');
  await page.getByRole('navigation').getByRole('link', { name: 'Занятия', exact: true }).click();
  const hours = page.locator('#weekly-1');
  await hours.fill('18:45');
  await page.getByRole('link', { name: 'ИИ-тесты' }).click();
  await page.locator('#quiz-name').fill('Тест Ученик');
  await page.goBack();
  await expect(hours).toHaveValue('18:45');
  await page.goForward();
  await expect(page.locator('#quiz-name')).toHaveValue('Тест Ученик');
  await page.setViewportSize({ width: 320, height: 820 });
  for (const [lang, label] of [['English', 'AI quizzes'], ['Norsk bokmål', 'KI-tester'], ['Українська', 'ШІ-тести']] as const) {
    await page.locator('.language-trigger').click();
    await page.getByRole('menuitemradio', { name: lang }).click();
    await expect(page.getByRole('link', { name: label })).toHaveAttribute('aria-current', 'page');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  }
});

test('quiz validates, starts once, recovers, stops and clears without provider requests from the page', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (req) => { if (/deepseek\.com|naurok\.com\.ua/.test(req.url())) requests.push(req.url()); });
  await page.route('**/api/v1/admin/session', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), demo: false, quizEnabled: true } });
  });
  let state = 'idle';
  const inputs: unknown[] = [];
  await page.route('**/api/v1/admin/quiz', async (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().headers()['x-csrf-token']).toBeTruthy();
      inputs.push(route.request().postDataJSON());
      state = 'running';
    }
    await route.fulfill({ json: state === 'idle' ? { state } : { state, id: 'sample', action: 'reading', step: 2, note: '' } });
  });
  await page.route('**/api/v1/admin/quiz/sample/frame?*', async (route) => {
    await route.fulfill({ path: 'web/src/media/tutoring-online.webp', contentType: 'image/webp' });
  });
  await page.route('**/api/v1/admin/quiz/sample', async (route) => {
    expect(route.request().method()).toBe('DELETE');
    expect(route.request().headers()['x-csrf-token']).toBeTruthy();
    state = state === 'running' ? 'stopped' : 'idle';
    await route.fulfill({ status: 204 });
  });
  await page.emulateMedia({ colorScheme: 'light' });
  await login(page);
  const start = page.getByRole('button', { name: 'Пройти тест с ИИ' });
  const link = page.locator('#quiz-link');
  const name = page.locator('#quiz-name');
  await link.fill('https://example.org/test/join?gamecode=1234567');
  await start.click();
  await expect(link).toBeFocused();
  await expect(page.getByRole('alert')).toContainText('полную ссылку');
  const url = 'https://naurok.com.ua/test/join?gamecode=1234567';
  await link.fill(url);
  await name.fill('Тест');
  await start.click();
  await expect(name).toBeFocused();
  expect(inputs).toEqual([]);
  await name.fill('Тест   Ученик');
  if (process.env.KT_SCREENSHOTS_DIR) {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.mouse.move(0, 0);
    await page.screenshot({ path: join(process.env.KT_SCREENSHOTS_DIR, 'quiz.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.screenshot({ path: join(process.env.KT_SCREENSHOTS_DIR, 'quiz-mobile.png'), fullPage: true });
  }
  await start.click();
  await expect(page.getByRole('img', { name: 'Экран теста' })).toBeVisible();
  await page.reload();
  const stop = page.getByRole('button', { name: 'Остановить' });
  await expect(stop).toBeEnabled();
  await expect(page.getByText('Шаг 2 / 96')).toBeVisible();
  await stop.click();
  await expect(page.getByText('Выполнение остановлено')).toBeVisible();
  await page.getByRole('button', { name: 'Очистить' }).click();
  await expect(page.getByText('Ожидает запуска')).toBeVisible();
  expect(inputs).toEqual([{ url, name: 'Тест Ученик', lang: 'ru' }]);
  expect(requests).toEqual([]);
});

test('quiz shows a provider error and recovers after a lost start response', async ({ page }) => {
  let started = false;
  await page.route('**/api/v1/admin/session', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), demo: false, quizEnabled: true } });
  });
  await page.route('**/api/v1/admin/quiz', async (route) => {
    if (route.request().method() === 'POST') {
      started = true;
      return route.abort('failed');
    }
    return route.fulfill({ json: started ? { state: 'access', id: 'demo', step: 0 } : { state: 'idle' } });
  });
  await login(page);
  await page.locator('#quiz-link').fill('https://naurok.com.ua/test/join?gamecode=1234567');
  await page.locator('#quiz-name').fill('Лис Олена');
  await page.getByRole('button', { name: 'Пройти тест с ИИ' }).click();
  await expect(page.getByText('Проверьте ключ, баланс и лимиты DeepSeek.')).toBeVisible();
  await page.getByRole('button', { name: 'Выйти' }).click();
  await expect(page.getByRole('heading', { name: 'Вход владельца' })).toBeVisible();
});

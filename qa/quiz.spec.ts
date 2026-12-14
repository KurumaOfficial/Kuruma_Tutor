import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';

const base = '**/api/v1/quiz/run';
const example = 'https://naurok.com.ua/test/join?gamecode=1234567';

async function openQuiz(page: Page) {
  const response = await page.goto('/tests?lang=ru');
  expect(response?.status()).toBe(200);
  expect(response?.headers()['x-robots-tag']).toContain('noindex');
  expect(response?.headers()['cache-control']).toBe('no-store');
  await expect(page.getByRole('heading', { name: 'Тесты «На Урок»' })).toBeVisible();
  await expect(page).toHaveURL(/\/tests$/);
  await expect(page.locator('input')).toHaveCount(2);
}

async function enableFixture(page: Page) {
  await page.route('**/api/v1/quiz/session', async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    await route.fulfill({ response, json: { ...await response.json(), demo: false, quizEnabled: true } });
  });
}

test('direct route needs no password, is absent from navigation and supports all languages', async ({ page }) => {
  const adminRequests: string[] = [];
  page.on('request', (req) => { if (new URL(req.url()).pathname.includes('/admin')) adminRequests.push(req.url()); });
  await openQuiz(page);
  await expect(page.getByRole('button', { name: 'Пройти тест с ИИ' })).toBeDisabled();
  await expect(page.getByRole('status')).toContainText('В деморежиме');
  await page.setViewportSize({ width: 320, height: 820 });
  for (const [lang, label] of [['English', 'На Урок quizzes'], ['Norsk bokmål', 'Tester på На Урок'], ['Українська', 'Тести «На Урок»']] as const) {
    await page.locator('.language-trigger').click();
    await page.getByRole('menuitemradio', { name: lang }).click();
    await expect(page.getByRole('heading', { name: label })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  }
  expect(adminRequests).toEqual([]);
  await page.goto('/');
  await expect(page.locator('.quick-day').first()).toBeVisible();
  await expect(page.locator('a[href*="tests"]')).toHaveCount(0);
  await page.goto('/admin?lang=ru#tests');
  await page.locator('#password').fill(process.env.KT_TEST_PASSWORD ?? 'isolated-e2e-password');
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.locator('#weekly-1')).toBeVisible();
  await expect(page.locator('a[href*="tests"], #quiz-link')).toHaveCount(0);
});

test('quiz validates, starts once, recovers, stops and clears without provider requests from the page', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (req) => { if (/deepseek\.com|naurok\.com\.ua/.test(req.url())) requests.push(req.url()); });
  await enableFixture(page);
  let state = 'idle';
  const inputs: unknown[] = [];
  await page.route(base, async (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().headers()['x-csrf-token']).toBeTruthy();
      inputs.push(route.request().postDataJSON());
      state = 'running';
    }
    await route.fulfill({ json: state === 'idle' ? { state } : { state, id: 'sample', action: 'reading', step: 2, note: '' } });
  });
  await page.route(base + '/sample/frame?*', async (route) => {
    await route.fulfill({ path: 'web/src/media/tutoring-online.webp', contentType: 'image/webp' });
  });
  await page.route(base + '/sample', async (route) => {
    expect(route.request().method()).toBe('DELETE');
    expect(route.request().headers()['x-csrf-token']).toBeTruthy();
    state = state === 'running' ? 'stopped' : 'idle';
    await route.fulfill({ status: 204 });
  });
  await page.emulateMedia({ colorScheme: 'light' });
  await openQuiz(page);
  const start = page.getByRole('button', { name: 'Пройти тест с ИИ' });
  const link = page.locator('#quiz-link');
  const name = page.locator('#quiz-name');
  await link.fill('https://example.org/test/join?gamecode=1234567');
  await start.click();
  await expect(link).toBeFocused();
  await expect(page.getByRole('alert')).toContainText('полную ссылку');
  await link.fill(example);
  await name.fill('1');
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
  await expect(start).toBeEnabled();
  await expect(name).toHaveValue('');
  expect(inputs).toEqual([{ url:example, name: 'Тест Ученик', lang: 'ru' }]);
  expect(requests).toEqual([]);
});

test('quiz shows a provider error and recovers after a lost start response', async ({ page }) => {
  let started = false;
  await enableFixture(page);
  await page.route(base, async (route) => {
    if (route.request().method() === 'POST') {
      started = true;
      return route.abort('failed');
    }
    return route.fulfill({ json: started ? { state: 'access', id: 'demo', step: 0 } : { state: 'idle' } });
  });
  await openQuiz(page);
  await page.locator('#quiz-link').fill(example);
  await page.locator('#quiz-name').fill('Лис Олена');
  await page.getByRole('button', { name: 'Пройти тест с ИИ' }).click();
  await expect(page.getByText('Проверьте ключ, баланс и лимиты DeepSeek.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Пройти тест с ИИ' })).toHaveCount(0);
});

test('finished quiz replaces the last preview with the grade, metrics and downloadable final image', async ({ page, browser }) => {
  await enableFixture(page);
  const fixture = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await fixture.setContent(`<style>body{background:#f1f4f7;color:#263747;font:26px system-ui;text-align:center}article{background:white;margin:120px auto;padding:52px;border-radius:25px;width:670px}h1{font-size:46px}small{color:#526274}strong{color:#147354;font-size:70px}div{display:flex;justify-content:space-around;border-top:1px solid #dbe5e9;margin-top:44px;padding-top:34px}</style>
    <article><small>МАКЕТ · DEMO</small><h1>Тест завершено</h1><strong>10 / 12</strong><p>80% · 8 / 10</p><div><span>Правильних<br>8</span><span>Неправильних<br>2</span><span>Пропущено<br>0</span></div></article>`);
  const final = await fixture.screenshot({ type: 'jpeg' });
  await fixture.close();
  let state = 'idle';
  let starts = 0;
  const score = { grade:10, maxGrade:12, correct:8, incorrect:2, skipped:0, total:10, points:8, maxPoints:10, percent:80 };
  await page.route(base, async (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({ name:'Олена', url:example, lang:'ru' });
      state = 'running'; starts++;
    }
    return route.fulfill({ json: state === 'idle' ? { state } : { state, id:'sample', step:12, action:state === 'done' ? 'done' : 'reading', elapsedSeconds:72, result:state === 'done' ? score : undefined } });
  });
  await page.route(base + '/sample/frame?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (!params.has('final')) return route.fulfill({ path:'web/src/media/tutoring-online.webp', contentType:'image/webp' });
    return route.fulfill({ body:final, contentType:'image/jpeg', headers:params.has('download') ? { 'Content-Disposition':'attachment; filename="kuruma-result.jpg"' } : {} });
  });
  await page.route(base + '/sample', (route) => { state = 'idle'; return route.fulfill({ status:204 }); });
  await openQuiz(page);
  await page.getByLabel('Ссылка на тест').fill(example);
  await page.getByLabel('Имя участника').fill('Олена');
  await page.getByRole('button', { name:'Пройти тест с ИИ' }).click();
  await expect(page.getByRole('img', { name:'Экран теста' })).toBeVisible();
  state = 'done';
  const screenshot = page.getByRole('img', { name:'Итоговый экран' });
  await expect(screenshot).toHaveAttribute('src', /final=1/);
  await expect.poll(() => screenshot.evaluate((img:HTMLImageElement) => img.naturalWidth)).toBe(1280);
  const stats = page.getByRole('region', { name:'Статистика' });
  await expect(stats.locator('dd')).toHaveText(['10 / 12', '8 / 10', '80%', '10', '8', '2', '0', '1:12']);
  const download = page.waitForEvent('download');
  await page.getByRole('link', {name:'Скачать снимок'}).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('kuruma-result.jpg');
  const stream = await file.createReadStream();
  const parts: Buffer[] = [];
  for await (const part of stream) parts.push(part);
  expect(Buffer.concat(parts).equals(final)).toBe(true);
  await page.reload();
  await expect(stats).toContainText('10 / 12');
  expect(starts).toBe(1);
  for (const width of [1280,390,320]) {
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({colorScheme:width === 1280 ? 'light' : 'dark'});
    await expect(screenshot).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    if (process.env.KT_SCREENSHOTS_DIR) await page.screenshot({path:join(process.env.KT_SCREENSHOTS_DIR, `result-${width}.png`),fullPage:true});
  }
  await page.getByRole('button', {name:'Новый тест'}).click();
  await expect(page.getByLabel('Имя участника')).toHaveValue('');
  await expect(stats).toHaveCount(0);
});

test('a hidden grade keeps the final screenshot and only the measured duration', async ({page}) => {
  await enableFixture(page);
  await page.route(base, (route) => route.fulfill({json:{state:'done',id:'hidden',step:18,elapsedSeconds:80}}));
  await page.route(base+'/hidden/frame?*',(route)=>route.fulfill({path:'web/src/media/tutoring-online.webp',contentType:'image/webp'}));
  await page.goto('/tests/?lang=ru');
  await expect(page.getByRole('img',{name:'Итоговый экран'})).toBeVisible();
  await expect(page.locator('.quiz-stats dd')).toHaveText(['1:20']);
  await expect(page.getByText(/Оценку прочитать не удалось/)).toBeVisible();
});

test('unavailable session cookies show a retry message without a reload loop', async ({ page }) => {
  let sessions = 0;
  await page.route('**/api/v1/quiz/session', (route) => {
    sessions++;
    return route.fulfill({json:{quizEnabled:true,demo:false,csrfToken:'test-only'}});
  });
  await page.route(base, (route) => route.fulfill({status:401,json:{error:{code:'unauthorized'}}}));
  await openQuiz(page);
  await expect(page.getByRole('alert')).toContainText('cookie');
  await expect(page.getByRole('button', { name:'Пройти тест с ИИ' })).toBeDisabled();
  expect(sessions).toBe(1);
});

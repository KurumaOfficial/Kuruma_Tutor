import { test, expect, type Page } from '@playwright/test';
import { join } from 'node:path';

const password = process.env.KT_TEST_PASSWORD ?? 'isolated-e2e-password';
const screenshotDir = process.env.KT_SCREENSHOTS_DIR;
async function chooseLanguage(page: Page, name: string) {
  await page.locator('.language-trigger').click();
  await page.getByRole('menuitemradio', { name, exact: true }).click();
}
async function openBooking(page: Page, time = '17:30') {
  await page.goto('/');
  await chooseLanguage(page, 'Русский');
  await page.locator('#quick-date-2027-03-26').click();
  await expect(page.getByRole('button', { name: 'Записаться · 16:00' })).toBeEnabled();
  await page.locator('button.slot', { hasText: new RegExp('^' + time + '$') }).click();
  await page.getByRole('button', { name: 'Записаться · ' + time }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
}
async function enterBooking(page: Page, name: string) {
  await page.getByLabel('Ваше имя *').fill(name);
  await page.getByLabel('Номер телефона *').fill('+47 400 12 345');
}
async function login(page: Page) {
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Вход владельца' })).toBeVisible();
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('heading', { name: 'Управление занятиями' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Недельное расписание' })).toBeVisible();
}
for (const [width, height] of [[1440, 900], [768, 1024], [390, 844], [320, 740]]) {
  test('responsive calendar and no private requests at ' + width + ' px', async ({ page }) => {
    const problems: string[] = [];
    const privateRequests: string[] = [];
    page.on('pageerror', (error) => problems.push(error.message));
    page.on('console', (entry) => { if (entry.type() === 'error') problems.push(entry.text() + ' · ' + entry.location().url); });
    page.on('request', (request) => { if (new URL(request.url()).pathname.includes('admin')) privateRequests.push(request.url()); });
    await page.setViewportSize({ width, height });
    await page.goto('/');
    const header = page.getByRole('banner');
    const logo = header.locator('.brand-logo');
    await expect(logo).toHaveAttribute('src', /^\/brand\/kuruma-logo(?:-dark)?\.svg$/);
    await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await expect(header.locator('.brand-sub')).toHaveCount(0);
    await expect(header.getByRole('link', { name: 'Записатися' })).toHaveCount(0);
    const introductions = page.getByRole('main').locator(':scope > section');
    await expect(introductions.nth(0).getByRole('heading', { level: 1 })).toHaveText('Розробка на замовлення');
    const lessons = introductions.nth(1);
    await expect(lessons.getByRole('heading', { level: 2 })).toHaveText('Уроки програмування з нуля');
    await expect(lessons.getByText('250 kr')).toBeVisible();
    await expect(lessons.locator('.lesson-fact-number')).toHaveText(['1', '2', '3']);
    const gradients = await introductions.evaluateAll((sections) =>
      sections.slice(0, 2).map((section) => getComputedStyle(section).backgroundImage));
    expect(gradients.every((gradient) => gradient.includes('linear-gradient'))).toBe(true);
    expect(gradients[0]).not.toBe(gradients[1]);
    await expect(page.locator('.booking-intro')).toHaveCount(0);
    const quickDays = page.getByRole('region', { name: 'Найближчі вільні дні' });
    await expect(quickDays.getByText('Знайдіть зручний час для заняття', { exact: true })).toBeVisible();
    await expect(page.locator('.quick-day')).toHaveCount(6);
    await expect(page.locator('#full-calendar')).toBeHidden();
    await page.getByRole('button', { name: 'Показати календар на 6 місяців' }).click();
    await expect(page.locator('button[data-date="2027-03-26"]')).toBeEnabled();
    await expect(page.locator('.cell')).toHaveCount(182);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(privateRequests).toEqual([]);
    expect(problems).toEqual([]);
    if (screenshotDir && (width === 1440 || width === 390)) {
      await page.screenshot({ path: join(screenshotDir, 'kuruma-' + width + '.png'), fullPage: true });
    }
    await chooseLanguage(page, 'Русский');
    await expect(page.getByRole('region', { name: 'Ближайшие свободные дни' }).getByText('Найдите удобное время для занятия', { exact: true })).toBeVisible();
    const day = page.locator('button[data-date="2027-03-26"]');
    await day.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('button[data-date="2027-03-27"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#chosen-date')).toHaveText('27 марта');
    if (width <= 800) {
      await expect(page.getByRole('dialog', { name: 'Выбор времени' })).toBeVisible();
      if (screenshotDir && width === 390) {
        await page.screenshot({ path: join(screenshotDir, 'kuruma-mobile-time.png') });
      }
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    for (let i = 0; i < 7; i++) await page.getByRole('button', { name: 'Следующие 4 недели' }).click();
    await expect(page.getByRole('button', { name: 'Следующие 4 недели' })).toBeDisabled();
    await expect(page.locator('.quick-day').first()).toHaveAttribute('id', 'quick-date-2027-03-26');
    await page.getByRole('button', { name: 'Предыдущие 4 недели' }).click();
    await expect(page.getByRole('button', { name: 'Следующие 4 недели' })).toBeEnabled();
  });
}

test('live booking, focus, calendar export, protected admin, weekly, blocking, CSV and cancel', async ({ page, browser }) => {
  await openBooking(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Записаться · 17:30' })).toBeFocused();
  await page.getByRole('button', { name: 'Записаться · 17:30' }).click();
  await expect(page.getByLabel('Ваше имя *')).toBeFocused();
  await expect(page.getByLabel('Тема занятия (необязательно)')).toHaveCount(0);
  const ticket = page.getByRole('dialog').locator('.field:has(#student-note) + .ticket');
  await expect(ticket).toContainText('60 минут');
  await expect(ticket.locator('+ .price-summary')).toContainText('250 kr');
  const email = page.getByLabel('Электронная почта (необязательно)');
  await expect(email).toBeVisible();
  expect(await email.evaluate((input: HTMLInputElement) => input.required)).toBe(false);
  await page.getByLabel('Номер телефона *').focus();
  await page.keyboard.press('Tab');
  await expect(email).toBeFocused();
  await enterBooking(page, 'Ученик QA');
  await email.fill('student@example.test');
  const dateCard = page.locator('#quick-date-2027-03-26');
  await expect(dateCard).toHaveAttribute('data-status', 'free');
  const initialTimeFill = await dateCard.locator('.quick-time').first().evaluate((time) => getComputedStyle(time).backgroundColor);
  const posted = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/api/v1/bookings'));
  await page.getByRole('button', { name: 'Подтвердить запись' }).click();
  expect((await posted).postDataJSON().lang).toBe('ru');
  await expect(page.getByRole('heading', { name: 'Запись создана' })).toBeFocused();
  const calendar = page.getByRole('link', { name: 'Добавить в календарь (.ics)' });
  const exportResponse = await page.request.get((await calendar.getAttribute('href'))!);
  expect(exportResponse.headers()['content-type']).toContain('text/calendar');
  expect(await exportResponse.text()).toContain('DTSTART:20270326T163000Z');
  await page.getByRole('button', { name: 'Вернуться к расписанию' }).click();
  await expect(page.locator('button.slot', { hasText: '17:30' })).toBeDisabled();
  await expect(dateCard).not.toContainText('17:30');
  await expect(dateCard).toHaveAttribute('data-status', 'partial');
  expect(await dateCard.locator('.quick-time').first().evaluate((time) => getComputedStyle(time).backgroundColor)).not.toBe(initialTimeFill);
  await login(page);
  const privateSource = await page.locator('script[type=module]').getAttribute('src');
  expect(privateSource).toMatch(/^\/admin\/assets\/files\//);
  const anon = await browser.newContext({ baseURL: new URL(page.url()).origin });
  expect((await anon.request.get(privateSource!)).status()).toBe(404);
  const anonHtml = await (await anon.request.get('/admin')).text();
  expect(anonHtml).not.toContain(privateSource);
  expect((await anon.request.get('/api/v1/admin/bookings')).status()).toBe(401);
  await anon.close();

  await page.getByRole('searchbox').fill('40012345');
  await expect(page.getByText('Ученик QA')).toBeVisible();
  await expect(page.getByText('+4740012345')).toBeVisible();
  await expect(page.getByText('Онлайн', { exact: true })).toBeVisible();
  await expect(page.locator('.record-language')).toHaveText('Язык заявки Русский');
  for (const width of [390, 320, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'kuruma-admin.png'), fullPage: true });
  const csv = await page.request.get('/api/v1/admin/bookings.csv?include=contact');
  expect(await csv.text()).toContain('Ученик QA');
  expect(await csv.text()).toContain("'+4740012345,online");
  await page.getByRole('button', { name: 'Отменить запись Ученик QA' }).click();
  await page.getByRole('button', { name: 'Подтвердить отмену' }).click();
  await expect(page.getByText('Запись отменена.')).toBeVisible();

  await page.locator('#block-date').fill('2027-03-27');
  await page.getByLabel('Причина (необязательно)').fill('Выходной QA');
  await page.getByRole('button', { name: 'Закрыть выбранный день' }).click();
  await expect(page.getByText('Выходной QA')).toBeVisible();
  await page.getByRole('button', { name: /Открыть дату 27 марта/ }).click();
  await expect(page.getByText('Выходной QA')).toHaveCount(0);

  const friday = page.getByLabel('Пятница', { exact: true }).and(page.locator('input'));
  await friday.fill('25:00');
  await page.getByRole('button', { name: 'Сохранить график' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await friday.fill('20:30, 17:30, 17:30');
  await page.getByRole('button', { name: 'Сохранить график' }).click();
  await expect(friday).toHaveValue('17:30, 20:30');
  await page.getByRole('button', { name: 'Сбросить демо' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Сбросить демо' }).click();
  await expect(page.getByLabel('Пятница', { exact: true }).and(page.locator('input'))).toHaveValue('16:00, 17:30, 19:00');
  await page.getByRole('button', { name: 'Выйти' }).click();
  await expect(page.getByRole('heading', { name: 'Вход владельца' })).toBeVisible();
  expect((await page.request.get(privateSource!)).status()).toBe(404);
});

for (const item of [
  {
    lang: 'en', name: 'English', date: '2027-03-29', dateLabel: '29 March',
    heading: 'Programming for beginners', book: 'Book', modal: 'New booking',
    email: 'Email address (optional)', confirm: 'Confirm booking', created: 'Booking confirmed',
    calendar: 'Add to calendar (.ics)', summary: 'Private lesson', login: 'Tutor sign-in', signIn: 'Sign in',
    dashboard: 'Manage lessons', calendarHeading: 'Availability calendar',
  },
  {
    lang: 'nb', name: 'Norsk bokmål', date: '2027-03-30', dateLabel: '30. mars',
    heading: 'Programmering for nybegynnere', book: 'Bestill', modal: 'Ny bestilling',
    email: 'E-postadresse (valgfritt)', confirm: 'Bekreft bestillingen', created: 'Bestillingen er bekreftet',
    calendar: 'Legg til i kalenderen (.ics)', summary: 'Privattime', login: 'Innlogging for lærer', signIn: 'Logg inn',
    dashboard: 'Administrer undervisningen', calendarHeading: 'Kalender med ledige tider',
  },
  {
    lang: 'uk', name: 'Українська', date: '2027-03-31', dateLabel: '31 березня',
    heading: 'Уроки програмування з нуля', book: 'Записатися', modal: 'Новий запис',
    email: 'Електронна пошта (необов’язково)', confirm: 'Підтвердити запис', created: 'Запис створено',
    calendar: 'Додати до календаря (.ics)', summary: 'Індивідуальне заняття', login: 'Вхід власника', signIn: 'Увійти',
    dashboard: 'Керування заняттями', calendarHeading: 'Календар вільного часу',
  },
] as const) {
  test('booking, calendar export and admin in ' + item.name, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 820 });
    await page.goto('/');
    await chooseLanguage(page, item.name);
    await expect(page.locator('html')).toHaveAttribute('lang', item.lang);
    await page.reload();
    await expect(page.getByRole('heading', { name: item.heading })).toBeVisible();
    const toggle = page.locator('.calendar-toggle');
    await toggle.click();
    await expect(page.getByRole('heading', { name: item.calendarHeading })).toBeVisible();
    await toggle.click();
    const day = page.locator('#quick-date-' + item.date);
    await expect(day).toContainText(item.dateLabel);
    await day.click();
    await page.getByRole('button', { name: item.book + ' · 16:00' }).click();
    const dialog = page.getByRole('dialog', { name: item.modal });
    await dialog.locator('#student-name').fill(item.name + ' Student QA');
    await dialog.locator('#student-phone').fill('+4740012345');
    await dialog.getByLabel(item.email).fill('student@example.test');
    const posted = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/api/v1/bookings'));
    await dialog.getByRole('button', { name: item.confirm }).click();
    expect((await posted).postDataJSON().lang).toBe(item.lang);
    await expect(page.getByRole('heading', { name: item.created })).toBeVisible();
    const calendar = await page.getByRole('link', { name: item.calendar }).getAttribute('href');
    const ics = await page.request.get(calendar!);
    expect(await ics.text()).toContain('SUMMARY:' + item.summary + ' · KURUMA Tutor');
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: item.login })).toBeVisible();
    await page.locator('#password').fill(password);
    await page.getByRole('button', { name: item.signIn }).click();
    await expect(page.getByRole('heading', { name: item.dashboard })).toBeVisible();
    const record = page.getByRole('article').filter({ hasText: item.name + ' Student QA' });
    const source = record.locator('.record-language b');
    await expect(source).toHaveText(item.name);
    await expect(source).toHaveAttribute('lang', item.lang);
    const otherLanguage = item.lang === 'en' ? 'uk' : 'en';
    await chooseLanguage(page, otherLanguage === 'uk' ? 'Українська' : 'English');
    await expect(page.locator('html')).toHaveAttribute('lang', otherLanguage);
    await expect(source).toHaveText(item.name);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  });
}

test('admin marks older bookings without a language as unspecified', async ({ page }) => {
  const created = await page.request.post('/api/v1/bookings', {
    headers: { 'Idempotency-Key': 'legacy-language-ui-audit' },
    data: { date: '2027-03-31', time: '17:30', name: 'Legacy booking QA', phone: '+4740012345', mode: 'online' },
  });
  expect(created.status()).toBe(201);
  await page.goto('/?lang=ru');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await login(page);
  const record = page.getByRole('article').filter({ hasText: 'Legacy booking QA' });
  await expect(record.locator('.record-language')).toHaveText('Язык заявки Не указан');
});

test('lesson description and theme follow locale, Oslo time and manual preference', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.clock.install({ time: new Date('2027-03-26T21:59:00Z') });
  const fontResponse = page.waitForResponse((response) => /\/e-Ukraine-Regular-[^/]+\.woff2$/.test(response.url()));
  await page.goto('/?lang=uk');
  expect((await fontResponse).headers()['content-type']).toBe('font/woff2');
  const html = page.locator('html');
  const logo = page.locator('.brand-logo');
  const about = page.getByRole('region', { name: 'Уроки програмування з нуля' });
  const headingFont = await about.getByRole('heading').evaluate(async (heading) => {
    const faces = await document.fonts.load('400 30px "e-Ukraine"', heading.textContent ?? '');
    return { loaded: faces.some((face) => face.status === 'loaded'), family: getComputedStyle(heading).fontFamily };
  });
  expect(headingFont.loaded).toBe(true);
  expect(headingFont.family).toContain('e-Ukraine');
  await expect(about.getByText('Від 9 років')).toBeVisible();
  await expect(about.getByText('Бажано мати свій, але почати можна й без нього.')).toBeVisible();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await expect(logo).toHaveAttribute('src', '/brand/kuruma-logo.svg');
  await page.clock.fastForward(61_000);
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(logo).toHaveAttribute('src', '/brand/kuruma-logo-dark.svg');
  await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
  const darkLogo = await page.request.get('/brand/kuruma-logo-dark.svg');
  expect(await darkLogo.text()).toContain('fill="#eff3fc"');
  if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'kuruma-dark.png'), fullPage: true });
  const theme = page.getByRole('button', { name: 'Тема оформлення' });
  const option = (name: string) => page.getByRole('menuitemradio', { name });
  await theme.click();
  await option('Світла').click();
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await expect(logo).toHaveAttribute('src', '/brand/kuruma-logo.svg');
  await theme.click();
  await expect(option('Світла')).toHaveAttribute('aria-checked', 'true');
  await option('Автоматично').click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.clock.setFixedTime(new Date('2027-03-27T06:00:00Z'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).toHaveAttribute('data-theme', 'light');
  await theme.click();
  await option('Темна').click();
  await chooseLanguage(page, 'Русский');
  await expect(page.getByRole('region', { name: 'Уроки программирования с нуля' })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 740 });
  const heading = page.getByRole('heading', { name: 'Уроки программирования с нуля' });
  expect(await heading.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(await heading.evaluate((element) => element.clientWidth));
  const wordLines = await heading.evaluate((element) => {
    const word = 'программирования';
    const text = element.firstChild!;
    const start = text.textContent!.indexOf(word);
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, start + word.length);
    return range.getClientRects().length;
  });
  expect(wordLines).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'kuruma-dark-mobile.png'), fullPage: true });
  await login(page);
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(logo).toHaveAttribute('src', '/brand/kuruma-logo-dark.svg');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('theme menu supports arrow keys, escape, tab and click outside', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.clock.setFixedTime(new Date('2027-03-26T12:00:00Z'));
  await page.goto('/');
  const theme = page.getByRole('button', { name: 'Тема оформлення' });
  const menu = page.getByRole('menu', { name: 'Тема оформлення' });
  const auto = menu.getByRole('menuitemradio', { name: 'Автоматично' });
  const dark = menu.getByRole('menuitemradio', { name: 'Темна' });
  await theme.focus();
  await page.keyboard.press('ArrowDown');
  await expect(auto).toBeFocused();
  await expect(auto).toHaveAttribute('aria-checked', 'true');
  if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'kuruma-theme-menu-light.png') });
  await page.keyboard.press('ArrowUp');
  await expect(dark).toBeFocused();
  await page.keyboard.press('Home');
  await expect(auto).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(menu).toBeHidden();
  await expect(theme).toBeFocused();

  await page.setViewportSize({ width: 320, height: 740 });
  await theme.click();
  await expect(dark).toBeFocused();
  await expect(dark).toHaveAttribute('aria-checked', 'true');
  const bounds = (await menu.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
  if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'kuruma-theme-menu-dark-mobile.png') });
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(theme).toBeFocused();
  await theme.click();
  await page.keyboard.press('Tab');
  await expect(menu).toBeHidden();
  await expect(page.locator('.language-trigger')).toBeFocused();
  await theme.click();
  await page.getByText('Від 9 років').click();
  await expect(menu).toBeHidden();
});

test('calendar fetches the extended range on demand and keeps a later selection', async ({ page }) => {
  const ranges: number[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname !== '/api/v1/availability') return;
    const dates = url.searchParams;
    ranges.push((Date.parse(dates.get('to')!) - Date.parse(dates.get('from')!)) / 86400000 + 1);
  });
  await page.goto('/?lang=en');
  await expect(page.locator('.quick-day')).toHaveCount(6);
  expect(ranges.length).toBeGreaterThan(0);
  expect(Math.max(...ranges)).toBeLessThanOrEqual(51);
  await page.locator('.calendar-toggle').click();
  const later = page.locator('#date-2027-08-02');
  await expect(later).toBeEnabled();
  expect(ranges).toContain(182);
  await later.click();
  await page.locator('.calendar-toggle').click();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('#chosen-date')).toHaveText('2 August');
  await expect(page.getByRole('button', { name: '16:00', exact: true })).toBeEnabled();
});

test('booking validates Unicode name and note lengths before sending', async ({ page }) => {
  await openBooking(page);
  let sent = 0;
  await page.route('**/api/v1/bookings', (route) => { sent++; return route.fulfill({ status: 409, json: { error: { code: 'slot_conflict' } } }); });
  const submit = page.getByRole('button', { name: 'Подтвердить запись' });
  await enterBooking(page, 'Ю'.repeat(81));
  await submit.click();
  await expect(page.getByRole('alert')).toContainText('80');
  await expect(page.locator('#student-name')).toBeFocused();
  await page.locator('#student-name').fill('Ю'.repeat(80));
  await page.locator('#student-note').fill('і'.repeat(601));
  await submit.click();
  await expect(page.getByRole('alert')).toContainText('600');
  await expect(page.locator('#student-note')).toBeFocused();
  expect(sent).toBe(0);
  await page.locator('#student-note').fill('🎓'.repeat(600));
  await submit.click();
  await expect.poll(() => sent).toBe(1);
});

test('booking network retry reuses the request key and handles a stale slot', async ({ page, request }) => {
  await openBooking(page, '19:00');
  await enterBooking(page, 'QA Network');
  const keys: string[] = [];
  const routePattern = '**/api/v1/bookings';
  await page.route(routePattern, async (route) => {
    keys.push(route.request().headers()['idempotency-key']!);
    if (keys.length === 1) await route.abort('failed');
    else await route.continue();
  });
  await page.getByRole('button', { name: 'Подтвердить запись' }).click();
  await expect(page.getByRole('alert')).toContainText('Не удалось связаться');
  const made = await request.post('/api/v1/bookings', {
    headers: { 'Idempotency-Key': 'e2e-independent-booking' },
    data: { date: '2027-03-26', time: '19:00', name: 'Другая запись', email: 'other-qa@example.com' },
  });
  expect(made.status()).toBe(201);
  await page.getByRole('button', { name: 'Подтвердить запись' }).click();
  await expect(page.getByRole('alert')).toContainText('время больше недоступно');
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
});

test('lesson cards load artwork and show the matching contact or map panel', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.route('https://www.google.com/maps?**', (route) => route.fulfill({ body: 'Local map placeholder' }));
  await openBooking(page, '17:30');
  const art = page.locator('.mode-art');
  await expect(art).toHaveCount(2);
  await expect.poll(() => art.evaluateAll((images) => images.every((img) => (img as HTMLImageElement).naturalWidth > 0))).toBe(true);
  const contacts = page.getByRole('region', { name: 'Связь для онлайн-занятия' });
  await expect(contacts.getByRole('link', { name: /Telegram.*@Kuruma31/ })).toHaveAttribute('href', 'https://t.me/Kuruma31');
  await expect(contacts.getByText('Kuruma_official')).toBeVisible();
  await contacts.getByRole('button', { name: 'Скопировать имя Discord' }).click();
  await expect(contacts.getByRole('status')).toHaveText('Имя Discord скопировано.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Kuruma_official');
  await expect(page.locator('iframe')).toHaveCount(0);
  await page.getByText('Встреча на месте').click();
  await expect(contacts).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Открыть в Google Maps' })).toHaveAttribute('href', 'https://maps.app.goo.gl/Uo837bdpJbj539wZ8');
  await expect(page.locator('iframe')).toHaveAttribute('src', /59\.981369%2C12\.120114/);
  await page.getByText('Видеосвязь').click();
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect(contacts).toBeVisible();
  await expect(page.getByText('250 kr')).toHaveCount(2);
});

test('Telegram bubble opens the private chat link and stays clear of booking dialogs', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?lang=ru');
  const trigger = page.getByRole('button', { name: 'Есть вопрос?' });
  const panel = page.getByRole('region', { name: 'Есть вопрос?' });
  const link = panel.getByRole('link', { name: /Написать в Telegram.*@Kuruma31/ });
  await expect(trigger).toBeVisible();
  await expect(panel).toBeHidden();
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(panel).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();

  await context.route('https://t.me/Kuruma31', (route) => route.fulfill({ body: 'Telegram destination' }));
  await trigger.click();
  const target = context.waitForEvent('page');
  await link.click();
  const telegram = await target;
  await expect(telegram).toHaveURL('https://t.me/Kuruma31');
  await telegram.close();
  await panel.getByRole('button', { name: 'Закрыть' }).click();
  await expect(panel).toBeHidden();

  await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await trigger.click();
  await expect(panel).toBeInViewport({ ratio: 1 });
  await page.getByRole('heading', { name: 'Уроки программирования с нуля' }).click();
  await expect(panel).toBeHidden();
  await page.locator('#quick-date-2027-03-26').click();
  await expect(page.locator('.time-sheet')).toBeVisible();
  await expect(trigger).toHaveCount(0);
  await page.getByRole('button', { name: 'Записаться · 16:00' }).click();
  await expect(page.getByRole('dialog', { name: 'Новая запись' })).toBeVisible();
  await expect(trigger).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeVisible();
});

test('custom development leads the homepage and shows services and direct contacts in all languages', async ({ page }) => {
  await page.setViewportSize({ width:320,height:740 });
  await page.goto('/');
  const header = page.getByRole('banner');
  await expect(header.getByRole('link')).toHaveCount(1);
  for (const [language, title, services, estimate, price, time, contact] of [
    ['Українська', 'Розробка на замовлення', ['Сайти та вебзастосунки', 'Telegram-боти', 'Автоматизація та інтеграції'], 'вартість і терміни', 'Від 500 kr', 'Від 1 тижня', 'Написати в Telegram'],
    ['Русский', 'Разработка на заказ', ['Сайты и веб-приложения', 'Telegram-боты', 'Автоматизация и интеграции'], 'стоимость и сроки', 'От 500 kr', 'От 1 недели', 'Написать в Telegram'],
    ['English', 'Custom development', ['Websites and web apps', 'Telegram bots', 'Automation and integrations'], 'cost and timeline', 'From 500 kr', 'From 1 week', 'Message on Telegram'],
    ['Norsk bokmål', 'Skreddersydd utvikling', ['Nettsider og nettapper', 'Telegram-boter', 'Automatisering og integrasjoner'], 'pris og leveringstid', 'Fra 500 kr', 'Fra 1 uke', 'Send melding på Telegram'],
  ] as const) {
    await chooseLanguage(page, language);
    const projects = page.getByRole('region', { name: title, exact: true });
    await expect(projects.getByRole('heading', { name: title, level: 1 })).toBeInViewport();
    await expect(projects.getByRole('listitem')).toHaveText([...services]);
    await expect(projects).toContainText(estimate);
    await expect(projects.locator('.project-terms span')).toHaveText([price, time]);
    await expect(projects.getByRole('link', { name: contact, exact: true })).toHaveAttribute('href', 'https://t.me/Kuruma31');
    await expect(projects.getByRole('link', { name: 'GitHub', exact: true })).toHaveAttribute('href', 'https://github.com/KurumaOfficial');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBe(0);
  }
});

test('a disabled projects block leaves lessons and booking on the homepage', async ({ page }) => {
  await page.route('**/?custom-projects=1', async (route) => {
    const response = await route.fetch();
    const html = (await response.text()).replace(/(<meta name="custom-projects" content=")[^"]+/, '$1false');
    await route.fulfill({ response, body: html });
  });
  await page.goto('/?custom-projects=1');
  const first = page.getByRole('main').locator(':scope > section').first();
  await expect(first.getByRole('heading', { name: 'Уроки програмування з нуля', level: 1 })).toBeVisible();
  await expect(page.locator('#web-projects')).toHaveCount(0);
  await expect(page).toHaveTitle('KURUMA — Уроки програмування з нуля');
  await expect(page.locator('.quick-day').first()).toBeVisible();
});

test('winter preview adds decoration without recoloring cards', async ({ page }) => {
  await page.goto('/');
  const picker = page.getByLabel('Тест оформлення');
  const decoration = page.locator('.lesson-intro .winter-decor');
  const snowman = page.locator('#web-projects .project-snowman');
  const snow = page.locator('.winter-snow');
  const hat = page.getByRole('banner').locator('.brand-winter-hat');
  const card = page.locator('.quick-day').first();
  const color = () => card.evaluate((element) => getComputedStyle(element).backgroundColor);
  await expect(picker).toBeVisible();
  await expect(decoration).toHaveCount(0);
  await expect(snowman).toHaveCount(0);
  await expect(snow).toHaveCount(0);
  await expect(hat).toHaveCount(0);
  const original = await color();
  await picker.selectOption('winter');
  await expect(decoration).toHaveCount(1);
  await expect(snowman).toBeVisible();
  await expect(snowman).toHaveAttribute('src', /winter-snowman-[\w-]+\.svg$|^data:image\/svg\+xml/);
  await expect.poll(() => snowman.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator('#web-projects .winter-decor')).toHaveAttribute('aria-hidden', 'true');
  await expect(snowman).toHaveCSS('pointer-events', 'none');
  await expect(snow).toBeHidden();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(snow).toBeVisible();
  await expect(snow).toHaveCSS('pointer-events', 'none');
  expect(await snow.evaluate((element) => getComputedStyle(element, '::before').animationName)).toBe('winter-snow-fall');
  const snowPosition = () => snow.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    return { top: bounds.top, bottom: bounds.bottom, scroll: window.scrollY };
  });
  const initialSnow = await snowPosition();
  const footer = await page.getByRole('contentinfo').boundingBox();
  expect(initialSnow.bottom).toBeGreaterThanOrEqual(footer!.y + footer!.height - 1);
  await page.evaluate(() => window.scrollBy({ top: 280, behavior: 'instant' }));
  const scrolledSnow = await snowPosition();
  expect(scrolledSnow.scroll).toBeGreaterThan(initialSnow.scroll);
  expect(scrolledSnow.top - initialSnow.top).toBeCloseTo(initialSnow.scroll - scrolledSnow.scroll);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(hat).toBeVisible();
  const bulbs = decoration.locator('.winter-light');
  await expect(bulbs).toHaveCount(9);
  expect(await bulbs.evaluateAll((items) =>
    items.slice(0, 3).map((item) => getComputedStyle(item).backgroundColor)
  )).toEqual(['rgb(234, 200, 120)', 'rgb(154, 205, 192)', 'rgb(213, 182, 228)']);
  expect(await color()).toBe(original);
  await page.setViewportSize({ width:320,height:740 });
  const snowmanBounds = (await snowman.boundingBox())!;
  const actionsBounds = (await page.locator('#web-projects .project-links').boundingBox())!;
  expect(snowmanBounds.y + snowmanBounds.height).toBeLessThan(actionsBounds.y);
  expect(snowmanBounds.x + snowmanBounds.width).toBeLessThan(320);
  const garlandBounds = (await decoration.locator('.winter-garland').boundingBox())!;
  const lessons = page.locator('.lesson-intro');
  const lessonBounds = (await lessons.boundingBox())!;
  const lessonTitleBounds = (await lessons.getByRole('heading').boundingBox())!;
  expect(garlandBounds.width).toBeGreaterThan(lessonBounds.width * 0.7);
  expect(garlandBounds.y + garlandBounds.height).toBeLessThan(lessonTitleBounds.y);
  await expect(bulbs.first()).toHaveCSS('width', '6px');
  await expect(bulbs.first()).toHaveCSS('height', '9px');
  const hatBounds = (await hat.boundingBox())!;
  expect(hatBounds.x).toBeGreaterThanOrEqual(0);
  expect(hatBounds.y).toBeGreaterThanOrEqual(0);
  expect(hatBounds.x + hatBounds.width).toBeLessThan(320);
  await picker.selectOption('off');
  await expect(decoration).toHaveCount(0);
  await expect(snowman).toHaveCount(0);
  await expect(snow).toHaveCount(0);
  await expect(hat).toHaveCount(0);
  await picker.selectOption('auto');
  await expect(decoration).toHaveCount(0);
});

test('winter decoration follows December through February in Oslo', async ({ page }) => {
  let clock = '';
  await page.route('**/api/v1/health', (route) => route.fulfill({ json: { now: clock, environment: 'production' } }));
  await page.route('**/api/v1/availability?*', (route) => route.fulfill({ json: { days: [] } }));
  for (const [day, visible] of [
    ['2026-10-31T12:00:00Z', false],
    ['2026-11-30T22:30:00Z', false],
    ['2026-11-30T23:30:00Z', true],
    ['2027-01-01T12:00:00Z', true],
    ['2027-02-28T22:30:00Z', true],
    ['2027-02-28T23:30:00Z', false],
  ] as const) {
    clock = day;
    const availability = page.waitForResponse((response) => response.url().includes('/api/v1/availability'));
    await page.goto('/');
    await availability;
    await expect(page.locator('.lesson-intro .winter-decor')).toHaveCount(visible ? 1 : 0);
    await expect(page.locator('.project-snowman')).toHaveCount(visible ? 1 : 0);
    await expect(page.locator('.winter-snow')).toHaveCount(visible ? 1 : 0);
    await expect(page.getByRole('banner').locator('.brand-winter-hat')).toHaveCount(visible ? 1 : 0);
    await expect(page.getByLabel('Тест оформлення')).toHaveCount(0);
  }
});

test('calendar labels align with the grid at a month boundary', async ({ page }) => {
  await page.route('**/api/v1/health', (route) => route.fulfill({
    json: { now: '2026-12-05T11:00:00Z', environment: 'benchmark' },
  }));
  await page.route('**/api/v1/availability?*', (route) => route.fulfill({ json: { days: [] } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Показати календар на 6 місяців' }).click();
  const calendar = page.locator('.heatmap-layout');
  await expect(calendar.locator('.month-row span').first()).toHaveText('груд');
  await expect(calendar.locator('[data-date="2026-11-30"]')).toHaveText('30');
  const december = calendar.locator('[data-date="2026-12-01"]');
  await expect(december).toHaveText('1');
  await expect(december).toHaveAttribute('aria-label', /1 грудня 2026/);
  await page.evaluate(() => document.fonts.ready);

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const layout = await calendar.evaluate((element) => {
      const cells = element.querySelectorAll('.cell');
      const verticalCenter = (item: Element) => {
        const rect = item.getBoundingClientRect();
        return rect.top + rect.height / 2;
      };
      const offsets = Array.from(element.querySelectorAll('.days-axis span')).flatMap((label, index) =>
        label.textContent ? [Math.abs(verticalCenter(label) - verticalCenter(cells[index]!))] : []);
      const labelBounds = Array.from(element.querySelectorAll('.month-row span')).map((label) => {
        const range = document.createRange();
        range.selectNodeContents(label);
        return range.getBoundingClientRect();
      });
      return {
        offsets,
        monthGaps: labelBounds.slice(1).map((bounds, i) => bounds.left - labelBounds[i]!.right),
        widths: ['.month-row', '.heatmap'].map((selector) => element.querySelector(selector)!.getBoundingClientRect().width),
        cell: cells[0]!.getBoundingClientRect().width,
      };
    });
    expect(Math.max(...layout.offsets)).toBeLessThan(1);
    expect(Math.min(...layout.monthGaps)).toBeGreaterThan(4);
    expect(layout.widths[0]).toBe(layout.widths[1]);
    expect(layout.cell).toBeGreaterThanOrEqual(20);
    const spill = await page.locator('.calendar-wrap').evaluate((element) => element.scrollWidth - element.clientWidth);
    if (width === 1440) expect(spill).toBeLessThanOrEqual(1);
    else expect(spill).toBeGreaterThan(0);
  }
  const weekdayAxis = calendar.locator('.days-axis');
  const initialLeft = (await weekdayAxis.boundingBox())!.x;
  await page.locator('.calendar-wrap').evaluate((element) => { element.scrollLeft = 150; });
  expect(Math.abs((await weekdayAxis.boundingBox())!.x - initialLeft)).toBeLessThan(3);
});

for (const width of [1440, 390]) {
  test('selected date is centered and steps one day at a time at ' + width + ' px', async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await page.locator('#quick-date-2027-03-26').click();
    const row = page.locator('.selected-date');
    await expect(row).toBeVisible();
    const frame = (await row.boundingBox())!;
    const copy = (await row.locator('.selected-date-copy').boundingBox())!;
    expect(Math.abs(frame.x + frame.width / 2 - copy.x - copy.width / 2)).toBeLessThan(1);
    const previous = page.getByRole('button', { name: 'Попередній день' });
    const next = page.getByRole('button', { name: 'Наступний день' });
    await expect(previous).toBeDisabled();
    await next.click();
    await expect(page.locator('#chosen-date')).toHaveText('27 березня');
    await expect(page.getByRole('button', { name: '11:00', exact: true })).toBeEnabled();
    await next.click();
    await expect(page.locator('#chosen-date')).toHaveText('28 березня');
    await expect(page.getByText('На цю дату немає занять.')).toBeVisible();
    await previous.click();
    await expect(page.locator('#chosen-date')).toHaveText('27 березня');
    await expect(page.getByRole('button', { name: 'Оберіть час' })).toBeDisabled();
  });
}

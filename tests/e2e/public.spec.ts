import { expect, test } from '@playwright/test';
import { HELD_CASE, HELD_PERSON } from './shared.ts';

test('the theme follows the system, can be set, and is applied before the page paints', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  const theme = () => page.locator('html').getAttribute('data-theme');
  expect(await theme()).toBe('dark');
  await page
    .getByRole('radio', { name: /light/i })
    .or(page.getByRole('button', { name: /light/i }))
    .first()
    .click();
  expect(await theme()).toBe('light');
  await page.goto('/about', { waitUntil: 'commit' });
  await page.waitForFunction(() => document.body !== null);
  expect(await theme()).toBe('light');
});

test('officials can be filtered with and without scripts', async ({ page, browser, baseURL }) => {
  await page.goto('/officials');
  const count = page.locator('main table tbody tr');
  const all = await count.count();
  await page.locator('[data-filters] [name=q]').fill('halimbawa');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/q=halimbawa/i);
  await expect.poll(() => count.count()).toBeLessThan(all);
  const plain = await (await browser.newContext({ javaScriptEnabled: false, ...(baseURL ? { baseURL } : {}) })).newPage();
  await plain.goto('/officials?q=halimbawa');
  await expect(plain.locator('main')).toContainText('Halimbawa');
  await plain.goto('/');
  await expect(plain.locator('h1')).toBeVisible();
  await plain.context().close();
});

test('quick search opens from the keyboard and leads to a record', async ({ page }) => {
  await page.goto('/about');
  await page.keyboard.press('/');
  const box = page.locator('dialog[data-search] input');
  await expect(box).toBeFocused();
  await box.fill('andres');
  await expect(page.locator('dialog[data-search]')).toContainText('Andres Halimbawa');
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[data-search]')).not.toBeVisible();
});

test('the phone menu opens, holds focus and closes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const menu = page.getByRole('button', { name: /menu/i });
  await menu.click();
  await expect(page.getByRole('link', { name: 'Officials', exact: true }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
});

test('every chart and map has a table and its limits', async ({ page }) => {
  for (const path of ['/overview', '/contracts', '/finances']) {
    await page.goto(path);
    const figures = page.locator('figure[id]');
    expect(await figures.count(), path).toBeGreaterThan(0);
    for (const f of await figures.all()) {
      await expect(f, `${path} #${await f.getAttribute('id')}`).toContainText(/Source/);
      expect(await f.locator('table').count()).toBeGreaterThan(0);
    }
  }
});

test('a charged person’s page keeps the presumption of innocence in view', async ({ page }) => {
  await page.goto('/cases/halimbawa-test-bridge');
  await expect(page.locator('main')).toContainText(/presumed innocent|not a finding of guilt/i);
  await expect(page.locator('main')).toContainText(/Source/);
});

test('a reader can ask for a correction and follow it', async ({ page }) => {
  await page.goto('/corrections');
  await page.getByLabel(/wrong or out of date/).check();
  await page.getByLabel(/What should change/).fill('The date in this entry should be March 3, not March 4.');
  await page.getByRole('button', { name: 'Send request' }).click();
  const code = /[A-Z0-9]{4}-[A-Z0-9]{4}(?:-[A-Z0-9]{4})?/.exec(await page.locator('main').innerText())?.[0];
  expect(code).toBeTruthy();
  await page.goto('/corrections/track');
  await page.getByLabel(/code/i).fill(code!);
  await page.locator('main').getByRole('button').click();
  await expect(page.locator('main')).toContainText(/received|waiting/i);
});

test('records in review are not mentioned anywhere in public', async ({ request }) => {
  expect((await request.get(`/cases/${HELD_CASE}`)).status()).toBe(404);
  expect((await request.get(`/api/v1/cases/${HELD_CASE}`)).status()).toBe(404);
  expect((await request.get(`/officials/${HELD_PERSON}`)).status()).toBe(404);
  for (const path of [
    '/sitemap.xml',
    '/cases',
    '/citizenship',
    '/api/v1/cases?per=100',
    '/api/v1/citizenship?per=100',
    '/api/v1/officials?per=100',
    '/documents',
    '/documents?page=2',
    '/documents?page=3',
    '/api/v1/documents?per=100',
    '/api/v1/search?q=nakatago',
    '/search?q=nakatago',
    '/api/v1/connections?focus=person:diego-dela-prueba',
  ]) {
    const body = await (await request.get(path)).text();
    expect(body.includes(HELD_CASE) || body.includes(HELD_PERSON), path).toBe(false);
  }
});

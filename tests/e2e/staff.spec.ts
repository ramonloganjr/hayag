import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { HELD_CASE, signIn } from './shared.ts';

const attest: Record<string, RegExp> = { verifier: /I opened each cited source/, legal: /respects the presumption of innocence/, editor: /Publish it/ };

test('a case goes from the queue to the public page through three people', async ({ browser, baseURL }) => {
  const open = async () => (await browser.newContext(baseURL ? { baseURL } : {})).newPage();
  const reader = await open();
  expect((await reader.goto(`/cases/${HELD_CASE}`))?.status()).toBe(404);
  for (const who of ['verifier', 'legal', 'editor'] as const) {
    const page = await open();
    await signIn(page, who);
    await page.goto('/admin/review?type=case');
    await page
      .locator('main')
      .getByRole('link', { name: /Held test case/i })
      .first()
      .click();
    await page.getByLabel(attest[who]!).check();
    await page
      .locator('main')
      .getByRole('button', { name: /sign|publish|approve/i })
      .first()
      .click();
    await expect(page.locator('main')).toContainText(who === 'editor' ? /published/i : /sign/i);
    await page.context().close();
  }
  expect((await reader.goto(`/cases/${HELD_CASE}`))?.status()).toBe(200);
  await reader.context().close();
});

test('staff can switch the preview of unpublished records on and off', async ({ page }) => {
  await signIn(page, 'editor');
  await page.goto('/officials');
  await page.getByRole('button', { name: 'Show unpublished records' }).click();
  await expect(page.locator('body')).toContainText('You are seeing unpublished records');
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
  await page.getByRole('button', { name: 'Stop showing unpublished records' }).click();
  await expect(page.getByRole('button', { name: 'Show unpublished records' })).toBeVisible();
});

test('staff pages are accessible and fit a phone', async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, 'admin');
  for (const path of [
    '/admin',
    '/admin/review',
    '/admin/requests',
    '/admin/records?type=person',
    '/admin/records/case/new',
    '/admin/documents',
    '/admin/datasets',
    '/admin/sources',
    '/admin/jobs',
    '/admin/matches',
    '/admin/changes',
    '/admin/users',
    '/admin/audit',
    '/workspace',
    '/workspace/account',
  ]) {
    await page.setViewportSize({ width: 390, height: 844 });
    expect((await page.goto(path))?.status(), path).toBe(200);
    expect
      .soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${path} on a phone`)
      .toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 1280, height: 900 });
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
    expect
      .soft(
        violations.map((v) => `${v.id} ${v.nodes[0]?.target}`),
        path,
      )
      .toEqual([]);
  }
});

test('an administrator adds officials from an uploaded list, and an analyst can only prepare it', async ({ page, browser, baseURL }) => {
  await signIn(page, 'admin');
  await page.goto('/admin/datasets/new');
  await page.getByLabel('Title').fill('Invented mayors for a test');
  await page.getByLabel('What it holds').fill('Names made up for the automated tests.');
  await page.getByLabel('Publisher').selectOption({ index: 1 });
  await page.getByLabel('What it covers').fill('Nobody real.');
  await page.getByLabel('Limits').fill('All of it is invented.');
  await page.getByLabel('License').fill('Not stated');
  await page.getByRole('button', { name: 'Save and add the file' }).click();
  await page.getByLabel('Add a new version from a file').setInputFiles({
    name: 'mayors.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Name,Municipality,Province,Party\n"IMBENTO, LITA",TESTBAYAN,QUEZON,ABC\nVACANT,TESTLUNGSOD,QUEZON,\n'),
  });
  await page.getByRole('button', { name: 'Upload' }).click();
  await page.getByRole('link', { name: 'Add officials from it' }).click();
  // The columns are matched by their names. Only the office has to be chosen.
  await page.getByLabel('Office', { exact: true }).selectOption('mayor');
  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(page.locator('main')).toContainText('Lita Imbento');
  await expect(page.locator('main')).toContainText('Testbayan, Quezon');
  await expect(page.locator('main')).toContainText('The seat may be vacant');
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
  const preview = page.url();

  const other = await (await browser.newContext(baseURL ? { baseURL } : {})).newPage();
  await signIn(other, 'analyst');
  await other.goto(preview);
  await expect(other.locator('main')).toContainText('A research administrator has to add these');
  await expect(other.getByRole('button', { name: /^Add 1/ })).toHaveCount(0);
  await other.context().close();

  await page.getByRole('button', { name: 'Add 1 mayor entry' }).click();
  await expect(page.locator('main')).toContainText('Tick the box above the button first.');
  await page.getByLabel(/I compared this list/).check();
  await page.getByRole('button', { name: 'Add 1 mayor entry' }).click();
  await expect(page.locator('body')).toContainText('Added 1 term of office and 1 new person. 1 row was held back.');

  await page.goto('/officials/lita-imbento');
  await expect(page.locator('h1')).toHaveText('Lita Imbento');
  await expect(page.locator('main')).toContainText('Mayor, Testbayan, Quezon');
  await expect(page.locator('main')).toContainText('Imported, not yet checked');
});

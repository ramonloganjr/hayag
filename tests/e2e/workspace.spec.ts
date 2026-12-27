import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const password = 'amber-river-stone-41';

test('a researcher can sign up, collect sources, export them and leave', async ({ page }) => {
  const email = `reader-${Date.now()}@example.test`;
  await page.goto('/signup');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.locator('main')).toContainText('Enter your name.');
  await page.getByRole('textbox', { name: 'Name' }).fill('Test Reader');
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/workspace$/);

  await page.getByRole('textbox', { name: 'Name' }).fill('Flood control sources');
  await page.getByRole('button', { name: 'Create collection' }).click();
  await expect(page.locator('h1')).toContainText('Flood control sources');
  const collection = page.url();

  await page.goto('/cases/halimbawa-test-bridge');
  await page.getByRole('link', { name: /^Save/ }).first().click();
  await page.locator('main').getByRole('button', { name: /save/i }).first().click();
  await page.goto(collection);
  await expect(page.locator('main')).toContainText(/Halimbawa|test bridge/i);
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);

  const id = new URL(collection).pathname;
  for (const format of ['txt', 'bib', 'ris']) {
    const r = await page.request.get(`${id}/export?format=${format}`);
    expect(r.status(), format).toBe(200);
    expect((await r.text()).length, format).toBeGreaterThan(50);
  }
  await page.goto(`${id}/report`);
  await expect(page.locator('h1')).toContainText('Flood control sources');

  await page.goto('/workspace/account');
  await page.getByLabel('Current password').fill(password);
  await page.getByLabel('New password').fill('copper-window-field-77');
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.locator('main')).toContainText(/password (is|was) changed|changed your password|new password/i);

  await page.locator('header, body').first().getByRole('button', { name: 'Sign out' }).first().click();
  await page.goto(collection);
  await expect(page).toHaveURL(/\/signin\?next=/);
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill('copper-window-field-77');
  await page.locator('main').getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(collection);

  await page.goto('/workspace/account');
  page.on('dialog', (d) => void d.accept());
  await page.getByLabel('Your password').fill('copper-window-field-77');
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page).not.toHaveURL(/workspace/);
  await page.goto(collection);
  await expect(page).toHaveURL(/\/signin/);
});

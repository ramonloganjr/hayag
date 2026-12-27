import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/** Every public page: loads cleanly, fits every screen, and passes the automated WCAG 2.2 AA checks in both themes. */
const PAGES = [
  '/',
  '/overview',
  '/officials',
  '/officials/andres-halimbawa',
  '/officials/carla-halimbawa',
  '/citizenship',
  '/finances',
  '/contracts',
  '/contracts/TEST-001',
  '/contractors',
  '/cases',
  '/cases/halimbawa-test-bridge',
  '/documents',
  '/connections',
  '/connections?focus=person%3Aandres-halimbawa',
  '/datasets',
  '/datasets/dpwh-contracts',
  '/search',
  '/search?q=halimbawa',
  '/sources',
  '/corrections',
  '/corrections/track',
  '/developers',
  '/methodology',
  '/about',
  '/guides/dual-citizenship',
  '/guides/case-stages',
  '/guides/reading-salns',
  '/policies/privacy',
  '/policies/publication',
  '/policies/retention',
  '/policies/accessibility',
  '/signin',
  '/signup',
  '/no-such-page',
];
const WIDTHS = [320, 390, 768, 1024, 1440, 1920];

for (const path of PAGES) {
  test(`${path} loads, fits and is accessible`, async ({ page }) => {
    test.setTimeout(60_000);
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => m.type() === 'error' && !/404 \(Not Found\)/.test(m.text()) && problems.push(m.text()));
    const response = await page.goto(path, { waitUntil: 'networkidle' });
    expect(response?.status()).toBe(path === '/no-such-page' ? 404 : 200);
    await expect(page.locator('h1')).toHaveCount(1);

    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(60);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect.soft(over, `wider than the screen at ${width}px`).toBeLessThanOrEqual(0);
    }
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
      await page.waitForTimeout(100);
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
        expect
          .soft(
            violations.map(
              (v) =>
                `${v.id}: ${v.nodes
                  .slice(0, 3)
                  .map((n) => n.target.join(' '))
                  .join(' | ')}`,
            ),
            `${colorScheme}, ${width}px`,
          )
          .toEqual([]);
      }
    }
    expect(problems).toEqual([]);
  });
}

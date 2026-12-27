import { expect, test } from '@playwright/test';

/** Budgets, not benchmarks: they fail when a change makes pages heavy, on any computer. */
const BUDGET = [
  { path: '/', script: 130, total: 420 },
  { path: '/officials', script: 90, total: 300 },
  { path: '/cases/halimbawa-test-bridge', script: 90, total: 300 },
  { path: '/guides/dual-citizenship', script: 60, total: 250 },
];

for (const { path, script, total } of BUDGET) {
  test(`${path} stays light and does not jump`, async ({ page }) => {
    const size = { script: 0, total: 0 };
    page.on('requestfinished', (r) => {
      void r.sizes().then((s) => {
        size.total += s.responseBodySize;
        if (r.resourceType() === 'script') size.script += s.responseBodySize;
      });
    });
    await page.addInitScript(() => {
      const w = window as unknown as { shift: number };
      w.shift = 0;
      new PerformanceObserver((l) => {
        for (const e of l.getEntries() as (PerformanceEntry & {
          value: number;
          hadRecentInput: boolean;
        })[])
          if (!e.hadRecentInput) w.shift += e.value;
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await page.goto(path, { waitUntil: 'networkidle' });
    expect(size.script / 1024, 'script KB').toBeLessThan(script);
    expect(size.total / 1024, 'total KB').toBeLessThan(total);
    expect(await page.evaluate(() => (window as unknown as { shift: number }).shift)).toBeLessThan(0.05);
  });
}

for (const path of ['/', '/overview', '/cases/halimbawa-test-bridge', '/officials/andres-halimbawa'])
  test(`${path} is complete once its motion has run`, async ({ browser, baseURL }) => {
    const page = await (
      await browser.newContext({
        reducedMotion: 'no-preference',
        ...(baseURL ? { baseURL } : {}),
      })
    ).newPage();
    await page.goto(path, { waitUntil: 'networkidle' });
    const height = await page.evaluate(() => document.body.scrollHeight);
    for (let y = 0; y < height; y += 500) {
      await page.mouse.wheel(0, 500);
      await page.waitForTimeout(120);
    }
    await page.waitForTimeout(1200);
    const hidden = await page.evaluate(() =>
      [...document.querySelectorAll('main :is(h1, h2, h3, p, form, table, li, [data-line], [data-bar], [data-count])')]
        .filter((e) => {
          const s = getComputedStyle(e);
          return s.display !== 'none' && (s.opacity !== '1' || s.visibility === 'hidden' || !['none', 'matrix(1, 0, 0, 1, 0, 0)'].includes(s.transform));
        })
        .map((e) => e.textContent?.slice(0, 60)),
    );
    expect(hidden).toEqual([]);
    await page.context().close();
  });

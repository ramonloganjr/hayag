import { expect, test, type APIRequestContext } from '@playwright/test';
import { PASSWORD } from './shared.ts';

const post = (request: APIRequestContext, path: string, form: Record<string, string>, origin?: string) =>
  request.post(path, { form, maxRedirects: 0, headers: origin === undefined ? {} : { origin } });

test('pages send protective headers', async ({ request }) => {
  const h = (await request.get('/officials')).headers();
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(h['content-security-policy']).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
  expect(h).toMatchObject({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' });
  expect(h['referrer-policy']).toBeTruthy();
});

test('private areas are closed, uncached and kept out of search engines', async ({ request }) => {
  for (const path of ['/admin', '/admin/users', '/admin/audit/export', '/workspace', '/workspace/account']) {
    const r = await request.get(path, { maxRedirects: 0 });
    expect(r.status(), path).toBe(302);
    expect(r.headers()['location'], path).toContain('/signin');
    expect(r.headers()['cache-control'], path).toContain('no-store');
    expect(r.headers()['x-robots-tag'], path).toContain('noindex');
  }
  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toMatch(/Disallow: \/admin/);
  expect(robots).toMatch(/Disallow: \/workspace/);
});

test('each role reaches only its own pages', async ({ playwright, baseURL }) => {
  const rules: [string, string, number][] = [
    ['contributor', '/admin', 403],
    ['analyst', '/admin/users', 403],
    ['analyst', '/admin/audit', 403],
    ['legal', '/admin/sources', 403],
    ['verifier', '/admin/records/person/new', 403],
    ['verifier', '/admin/jobs', 403],
    ['editor', '/admin/users', 403],
    ['research', '/admin/users', 403],
    ['editor', '/admin/audit/export', 403],
    ['legal', '/admin/requests', 200],
    ['verifier', '/admin/review', 200],
    ['admin', '/admin/users', 200],
  ];
  const sessions = new Map<string, APIRequestContext>();
  for (const [who, path, status] of rules) {
    let api = sessions.get(who);
    if (!api) {
      api = await playwright.request.newContext(baseURL ? { baseURL } : {});
      expect((await post(api, '/signin', { email: `${who}@hayag.test`, password: PASSWORD }, baseURL)).status()).toBe(303);
      sessions.set(who, api);
    }
    expect((await api.get(path, { maxRedirects: 0 })).status(), `${who} ${path}`).toBe(status);
  }
  const admin = sessions.get('admin')!;
  expect(
    (
      await post(admin, '/admin/users', { action: 'create', name: 'X', email: 'x@x.test', role: 'editor', password: PASSWORD }, 'https://elsewhere.example')
    ).status(),
  ).toBe(403);
  expect(
    (
      await post(sessions.get('editor')!, '/admin/users', { action: 'create', name: 'X', email: 'x@x.test', role: 'super_admin', password: PASSWORD }, baseURL)
    ).status(),
  ).toBe(403);
  const cookies = (await admin.storageState()).cookies.find((c) => c.name === 'hayag_session');
  expect(cookies).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
  for (const api of sessions.values()) await api.dispose();
});

test('typed text is shown as text, and links back stay on this site', async ({ page, request, baseURL }) => {
  let ran = false;
  page.on('dialog', (d) => {
    ran = true;
    void d.dismiss();
  });
  await page.goto(`/search?q=${encodeURIComponent('"><img src=x onerror=alert(1)><script>alert(2)</script>')}`);
  await expect(page.locator('h1')).toBeVisible();
  expect(ran).toBe(false);
  expect(await page.locator('img[src="x"]').count()).toBe(0);
  for (const next of ['https://evil.example/', '//evil.example', '/\\evil.example', 'javascript:alert(1)']) {
    const r = await post(request, `/signin?next=${encodeURIComponent(next)}`, { email: 'contributor@hayag.test', password: PASSWORD, next }, baseURL);
    expect(r.headers()['location'], next).toMatch(/^\/(?![/\\])/);
    await request.storageState().then(() => post(request, '/session/end', {}, baseURL));
  }
});

test('large and malformed requests are refused', async ({ request, baseURL }) => {
  expect((await post(request, '/corrections', { kind: 'correction', message: 'x'.repeat(1_200_000) }, baseURL)).status()).toBe(413);
  for (const path of [
    "/officials?q=' OR 1=1 --",
    '/officials?page=-4',
    '/officials?page=999999',
    '/cases/%00',
    '/documents/..%2f..%2fetc%2fpasswd',
    '/history/citizenship/not-an-id',
  ])
    expect((await request.get(path)).status(), path).toBeLessThan(500);
});

import { expect, test } from '@playwright/test';

test('every documented address answers as described', async ({ request }) => {
  const spec = (await (await request.get('/api/v1/openapi.json')).json()) as {
    openapi: string;
    paths: Record<string, { get: { parameters?: { name: string; in: string; required?: boolean; example?: string }[] } }>;
  };
  expect(spec.openapi).toMatch(/^3\./);
  expect(Object.keys(spec.paths).length).toBeGreaterThan(15);
  for (const [path, { get }] of Object.entries(spec.paths).filter(([p]) => !p.includes('{'))) {
    const query = (get.parameters ?? [])
      .filter((p) => p.in === 'query' && p.required)
      .map((p) => `${p.name}=${p.name === 'q' ? 'halimbawa' : p.name === 'by' ? 'year' : p.name === 'focus' ? 'person:andres-halimbawa' : 'x'}`);
    const r = await request.get(`${path.startsWith('/api') ? '' : '/api/v1'}${path}${query.length ? `?${query.join('&')}` : ''}`);
    expect(r.status(), path).toBe(200);
    expect(r.headers()['content-type'], path).toContain('json');
  }
});

test('mistakes get a clear answer instead of wrong data', async ({ request }) => {
  for (const [path, status] of [
    ['/api/v1/officials?ofice=mayor', 400],
    ['/api/v1/officials?per=5000', 400],
    ['/api/v1/contracts?workType=Spaceships', 400],
    ['/api/v1/officials/nobody-here', 404],
    ['/api/v1/nothing', 404],
  ] as const) {
    const r = await request.get(path);
    expect(r.status(), path).toBe(status);
    expect(r.headers()['content-type'], path).toContain('application/problem+json');
    expect(((await r.json()) as { title: string }).title).toBeTruthy();
  }
});

test('records carry their sources, and lists can be read as CSV', async ({ request }) => {
  const { data } = (await (await request.get('/api/v1/cases/halimbawa-test-bridge')).json()) as { data: Record<string, unknown> };
  expect(JSON.stringify(data)).toMatch(/"stage"/);
  expect(JSON.stringify(data)).toMatch(/https?:\/\//);
  const csv = await request.get('/api/v1/contracts?format=csv&per=5');
  expect(csv.headers()['content-type']).toContain('text/csv');
  expect((await csv.text()).trim().split('\n')).toHaveLength(6);
});

test('the API cannot be written to', async ({ request }) => {
  for (const method of ['post', 'put', 'delete'] as const) expect((await request[method]('/api/v1/officials')).status()).toBeGreaterThanOrEqual(400);
});

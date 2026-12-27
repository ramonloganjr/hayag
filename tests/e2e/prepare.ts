import rebuild from '../integration/global-setup.ts';

/**
 * Fills the test database for the browser tests, with no downloads: the invented
 * people and cases in tests/fixtures/research, and invented contracts. Most
 * findings are approved so that the pages have content. A few stay in the queue
 * so the tests can check that they are not shown.
 */
await rebuild();

const { eq, sql } = await import('drizzle-orm');
const { closeDb, db, t } = await import('../../src/db/client.ts');
const { SYSTEM } = await import('../../src/server/audit.ts');
const { createUser } = await import('../../src/server/auth.ts');
const curated = await import('../../src/server/ingest/curated.ts');
const { processVersion, receive } = await import('../../src/server/ingest/datasets.ts');
const { addVersion, registerDocument } = await import('../../src/server/ingest/documents.ts');
const { decide, progress } = await import('../../src/server/review.ts');
const { HELD_CASE, HELD_PERSON, PASSWORD, STAFF } = await import('./shared.ts');

await curated.loadReference();
for (const [role, name] of Object.entries(STAFF))
  await createUser({ email: `${name}@hayag.test`, name: `Test ${name}`, role: role as keyof typeof STAFF, password: PASSWORD }, SYSTEM);

const sources = new Map((await db.select().from(t.sources)).map((s) => [s.slug, s.id]));
for (const { source, ...d } of await curated.readCurated('documents'))
  await registerDocument({ ...d, sourceId: sources.get(source)! }, SYSTEM, { publish: curated.publishesOnImport(d.kind) });

// On the real site most people come from the rosters. Here a short name is enough to link to.
const known = new Set((await curated.readCurated('people')).map((p) => p.slug));
const named = JSON.stringify(await Promise.all((['cases', 'citizenship', 'disclosures', 'relationships'] as const).map((f) => curated.readCurated(f))));
const slugs = new Set([...named.matchAll(/"person":"([a-z0-9-]+)"|"person:([a-z0-9-]+)"/g)].map((m) => (m[1] ?? m[2])!));
const offices = await db.select().from(t.offices);
let i = 0;
for (const slug of slugs) {
  if (known.has(slug)) continue;
  const fullName = slug
    .split('-')
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(' ');
  const [p] = await db
    .insert(t.people)
    .values({ slug, fullName, sortName: fullName, state: 'published', verification: 'unverified_import' })
    .returning({ id: t.people.id });
  const office = offices[i++ % offices.length]!;
  await db
    .insert(t.terms)
    .values({ personId: p!.id, officeId: office.id, startedOn: '2025-06-30', isCurrent: true, state: 'published', verification: 'unverified_import' });
}
await curated.loadFindings(SYSTEM);
const [law] = await db.select().from(t.documents).where(eq(t.documents.kind, 'statute')).limit(1);
await addVersion(
  law!.id,
  {
    bytes: new TextEncoder().encode('<html><body><h1>Test copy</h1><p>Words used only by the automated tests.</p></body></html>'),
    contentType: 'text/html',
    from: 'test',
  },
  SYSTEM,
);

const [admin] = await db.select().from(t.users).where(eq(t.users.role, 'super_admin'));
const held = await db.execute<{ id: string }>(sql`
  select id from cases where slug = ${HELD_CASE}
  union select c.id from citizenship_records c join people p on p.id = c.person_id where p.slug = ${HELD_PERSON}`);
const keep = new Set(held.map((r) => r.id));
for (const item of await db.select().from(t.reviewItems).where(eq(t.reviewItems.state, 'open'))) {
  if (keep.has(item.recordId)) continue;
  const { remaining } = await progress(item.id);
  // Some findings point to the held case. They stay in the queue with it.
  await decide(item.id, admin!, { decision: 'pass', steps: remaining, note: '' }).catch(() => {});
}

const regions = ['Region V', 'Region III', 'National Capital Region', 'Region VII'];
const rows = Array.from({ length: 80 }, (_, i) => ({
  contractId: `TEST-${String(i + 1).padStart(3, '0')}`,
  description: `Invented test contract ${i + 1}`,
  category: ['Roads', 'Flood Control and Drainage', 'Bridges'][i % 3],
  status: i % 4 ? 'Completed' : 'On-Going',
  budget: i % 9 ? 1_000_000 * (i + 1) : null,
  contractor: `TEST BUILDER ${i % 7} (9000${i % 7})`,
  infraYear: 2018 + (i % 8),
  region: regions[i % 4],
  province: 'Test Province',
  latitude: 13.1 + (i % 10) / 10,
  longitude: 123.4,
}));
const [set] = await db
  .insert(t.datasets)
  .values({
    slug: 'dpwh-contracts',
    title: 'Test contracts',
    description: 'Invented rows for the automated tests.',
    sourceId: sources.get('bettergov') ?? [...sources.values()][0]!,
    license: 'Test data',
    population: '80 invented contracts',
    limitations: 'None of these contracts exist.',
    target: 'contracts',
    isPublic: true,
  })
  .returning({ id: t.datasets.id });
const { versionId } = await receive(
  set!.id,
  { bytes: new TextEncoder().encode(rows.map((r) => JSON.stringify(r)).join('\n')), name: 'test.jsonl', from: 'test' },
  SYSTEM,
);
await processVersion(versionId, SYSTEM);

const [n] = await db.execute<Record<string, number>>(sql`select
  (select count(*) from people where state = 'published')::int people, (select count(*) from cases where state = 'published')::int cases,
  (select count(*) from citizenship_records where state = 'published')::int citizenship, (select count(*) from review_items where state = 'open')::int waiting`);
console.log('Test site is ready:', n);
await closeDb();

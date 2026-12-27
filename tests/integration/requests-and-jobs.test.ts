import { eq, sql } from 'drizzle-orm';
import type { APIContext } from 'astro';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { db, t } from '../../src/db/client.ts';
import { endpoint, json } from '../../src/server/api.ts';
import type { SessionUser } from '../../src/server/auth.ts';
import { loadReference } from '../../src/server/ingest/curated.ts';
import { enqueue, runNext, tick } from '../../src/server/ingest/jobs.ts';
import { setSchedule } from '../../src/server/manage.ts';
import { hit } from '../../src/server/ratelimit.ts';
import { handle, markDisputed, submit, track } from '../../src/server/submissions.ts';
import { PUBLIC } from '../../src/server/viewer.ts';
import { document, openItem, save, statusOf, unique, user } from './helpers.ts';

let legal: SessionUser, verifier: SessionUser, admin: SessionUser;
beforeAll(async () => {
  [legal, verifier, admin] = await Promise.all([user('legal_reviewer'), user('data_verifier'), user('research_admin')]);
});
const byCode = async (code: string) => (await db.select().from(t.submissions).where(eq(t.submissions.trackingCode, code)))[0]!;

describe('corrections and disputes', () => {
  it('can be sent without an account, and the sender sees the answer but not who gave it', async () => {
    const code = await submit({ kind: 'correction', message: 'The date is wrong.', contactEmail: 'sender@example.test' }, PUBLIC);
    const { id } = await byCode(code);
    expect(await statusOf(handle(id, verifier, { state: 'accepted', response: 'We fixed the date.' }))).toBe(403);
    expect(await statusOf(handle(id, legal, { state: 'declined', response: '' }))).toBe(422);
    await handle(id, legal, { state: 'accepted', response: 'We fixed the date.' });
    const seen = await track(code);
    expect(seen).toMatchObject({ state: 'accepted', response: 'We fixed the date.' });
    expect(JSON.stringify(seen)).not.toMatch(/sender@|legal_reviewer/);
    expect(await track('WRONG-CODE')).toBeNull();
  });
  it('mark the public record as disputed and send it back for review', async () => {
    const doc = await document('Disputed words.');
    const code = await submit({ kind: 'dispute', recordType: 'document', recordId: doc.id, message: 'This is not right.' }, PUBLIC);
    await markDisputed((await byCode(code)).id, legal);
    const [row] = await db.select().from(t.documents).where(eq(t.documents.id, doc.id));
    expect(row?.state).toBe('disputed');
    expect(await openItem('document', doc.id)).toBeDefined();
  });
  it('never confirm that an unpublished record exists', async () => {
    const hidden = await save('organization', null, await user('editor'), { name: unique('Hidden'), kind: 'company' });
    expect(await statusOf(submit({ kind: 'dispute', recordType: 'organization', recordId: hidden.id, message: 'What is this?' }, PUBLIC))).toBe(422);
  });
});

describe('personal details', () => {
  it('are deleted a year after we answer, and the request itself stays', async () => {
    const code = await submit({ kind: 'correction', message: 'Old request.', contactName: 'Old Sender', contactEmail: 'old@example.test' }, PUBLIC);
    const { id } = await byCode(code);
    await handle(id, legal, { state: 'declined', response: 'We kept the record because it is right.' });
    await db
      .update(t.submissions)
      .set({ handledAt: new Date(Date.now() - 400 * 86_400_000) })
      .where(eq(t.submissions.id, id));
    await enqueue('privacy.cleanup');
    while (await runNext('test'));
    expect(await byCode(code)).toMatchObject({ contactName: null, contactEmail: null, message: 'Old request.' });
  });
  it('cleanup cannot be switched off', async () => {
    const [s] = await db
      .insert(t.schedules)
      .values({ kind: 'privacy.cleanup', label: 'Clean', everyHours: 24, nextRunAt: new Date(Date.now() + 9e8) })
      .returning();
    expect(await statusOf(setSchedule(s!.id, { everyHours: 24, isEnabled: false }, admin))).toBe(409);
  });
});

describe('background jobs', () => {
  it('queue once when due, even with two workers', async () => {
    await db.insert(t.schedules).values({ kind: 'quotes.recheck', label: 'Quotes', everyHours: 24, nextRunAt: new Date(Date.now() - 1000) });
    // Set in SQL, the time has microseconds, which a JavaScript date cannot hold.
    await db
      .update(t.schedules)
      .set({ nextRunAt: sql`now() - interval '1.234567 seconds'` })
      .where(eq(t.schedules.kind, 'quotes.recheck'));
    await Promise.all([tick(), tick()]);
    const rows = await db
      .select()
      .from(t.jobs)
      .where(sql`kind = 'quotes.recheck' and state = 'queued'`);
    expect(rows).toHaveLength(1);
  });
  it('run once each when workers compete, and record the result', async () => {
    const results = await Promise.all([runNext('one'), runNext('two'), runNext('three')]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const [job] = await db.select().from(t.jobs).where(eq(t.jobs.kind, 'quotes.recheck'));
    expect(job).toMatchObject({ state: 'succeeded', attempts: 1 });
  });
  it('keep a failure visible', async () => {
    const [job] = await db.insert(t.jobs).values({ kind: 'no.such.job', payload: {} }).returning();
    await runNext('test');
    const [after] = await db.select().from(t.jobs).where(eq(t.jobs.id, job!.id));
    expect(after).toMatchObject({ state: 'failed', lastError: expect.stringContaining('Unknown job') as string });
  });
});

it('limits repeated requests and says when to come back', async () => {
  const key = unique('limit');
  for (let i = 0; i < 3; i++) await hit(key, 3, 600);
  await expect(hit(key, 3, 600)).rejects.toThrow(/Try again in \d+ minute/);
});

it('tells API users when they may ask again', async () => {
  const read = endpoint(z.object({}), async () => json({ ok: true }));
  const ctx = { locals: { ip: unique('ip') }, url: new URL('https://example.test/api/v1/sources') } as unknown as APIContext;
  const statuses = new Set<number>();
  let last: Response;
  do {
    last = (await read(ctx)) as Response;
    statuses.add(last.status);
  } while (last.status === 200);
  expect([...statuses]).toEqual([200, 429]);
  expect(Number(last.headers.get('retry-after'))).toBeGreaterThan(0);
  expect(Number(last.headers.get('retry-after'))).toBeLessThanOrEqual(60);
});

it('loads reference data twice without duplicates', async () => {
  await loadReference();
  const count = async () => (await db.select({ n: sql<number>`count(*)::int` }).from(t.offices))[0]!.n;
  const before = await count();
  await loadReference();
  expect(await count()).toBe(before);
});

import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { db, t } from '../../src/db/client.ts';
import { getFile } from '../../src/lib/storage.ts';
import { SYSTEM } from '../../src/server/audit.ts';
import type { SessionUser } from '../../src/server/auth.ts';
import { compareVersions, processVersion, receive, stepsOf, versionsOf } from '../../src/server/ingest/datasets.ts';
import { saveDataset, setDatasetPublic } from '../../src/server/manage.ts';
import { contractsVersion, listContracts, statsBy, statsTotal } from '../../src/server/queries/contracts.ts';
import { datasetBySlug, datasetRows } from '../../src/server/queries/datasets.ts';
import { source, statusOf, unique, user } from './helpers.ts';

const bytes = (s: string) => new TextEncoder().encode(s);
const load = async (datasetId: string, name: string, body: string) => {
  const r = await receive(datasetId, { bytes: bytes(body), name, from: 'upload' }, SYSTEM);
  if (r.isNew) await processVersion(r.versionId, SYSTEM);
  return r;
};
let admin: SessionUser, analyst: SessionUser;
const dataset = async () =>
  saveDataset(
    null,
    {
      title: unique('Dataset'),
      description: 'Test',
      sourceId: await source('agency'),
      url: null,
      license: 'Not stated',
      population: 'Some',
      limitations: 'All',
    },
    admin,
  );

beforeAll(async () => {
  [admin, analyst] = await Promise.all([user('super_admin'), user('research_analyst')]);
});

describe('dataset versions', () => {
  it('keep every original, compare row by row, and count a repeated file once', async () => {
    const id = await dataset();
    const one = 'name,amount\nAna,5\nBen,N/A\nBen,N/A\n';
    const a = await load(id, 'a.csv', one);
    expect((await load(id, 'renamed.csv', one)).isNew).toBe(false);
    const b = await load(id, 'b.csv', 'name,amount\nAna,5\nCarla,9\n');
    const versions = await versionsOf(id);
    expect(versions.map((v) => v.version)).toEqual([2, 1]);
    expect((await getFile(versions[1]!.storageKey)).toString()).toBe(one);
    expect(versions[1]).toMatchObject({ state: 'loaded', rowCount: 3 });
    expect(versions[1]!.quality?.some((q) => q.code === 'duplicate_rows')).toBe(true);
    expect((await stepsOf(a.versionId)).length).toBeGreaterThan(1);
    expect(await compareVersions(a.versionId, b.versionId)).toMatchObject({ added: 1, removed: 1, same: 1 });
    const rows = await datasetRows(b.versionId, { q: 'carla' });
    expect(rows.total).toBe(1);
  });
  it('record a failed read instead of hiding it', async () => {
    const id = await dataset();
    await expect(load(id, 'broken.jsonl', '{"a":1}\n{broken\n')).rejects.toThrow(/Line 2/);
    expect((await versionsOf(id))[0]).toMatchObject({ state: 'failed', error: expect.stringContaining('Line 2') as string });
  });
  it('refuse to have their original replaced in the database', async () => {
    const id = await dataset();
    const { versionId } = await load(id, 'a.csv', 'x\n1\n');
    await expect(
      db
        .update(t.datasetVersions)
        .set({ sha256: 'f'.repeat(64) })
        .where(eq(t.datasetVersions.id, versionId)),
    ).rejects.toThrow();
  });
  it('stay with staff until an administrator confirms there is no private data', async () => {
    const id = await dataset();
    await load(id, 'a.csv', 'x\n1\n');
    const [d] = await db.select().from(t.datasets).where(eq(t.datasets.id, id));
    expect(await datasetBySlug(d!.slug)).toBeNull();
    expect(await statusOf(setDatasetPublic(id, true, true, analyst))).toBe(403);
    expect(await statusOf(setDatasetPublic(id, true, false, admin))).toBe(422);
    await setDatasetPublic(id, true, true, admin);
    expect(await datasetBySlug(d!.slug)).not.toBeNull();
  });
});

describe('public works contracts', () => {
  it('leave contracts without a budget out of peso totals but keep and count them', async () => {
    const [d] = await db
      .insert(t.datasets)
      .values({
        slug: 'dpwh-contracts',
        title: 'Contracts',
        description: 'Test',
        sourceId: await source('agency'),
        license: 'Test',
        population: 'Test',
        limitations: 'Test',
        target: 'contracts',
        isPublic: true,
      })
      .returning({ id: t.datasets.id });
    const row = (id: string, budget: string) =>
      JSON.stringify({
        contractId: id,
        description: `Road ${id}`,
        category: 'Roads',
        status: 'Completed',
        budget,
        contractor: 'BUILDER, INC. (12345)',
        infraYear: '2024',
        region: 'Region V',
        province: 'Albay',
      });
    await load(d!.id, 'c.jsonl', [row('A1', '1000.50'), row('A2', ''), row('A3', '2000')].join('\n'));
    const { id } = (await contractsVersion())!.version;
    expect(await listContracts(id, {})).toMatchObject({ total: 3 });
    expect(await statsTotal(id)).toMatchObject({ contracts: 3, withBudget: 2, budget: 3000.5 });
    expect(await statsBy(id, 'regionCode')).toEqual([expect.objectContaining({ key: '05', contracts: 3 })]);
  });
});

import { and, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { db, t } from '../../src/db/client.ts';
import { SYSTEM } from '../../src/server/audit.ts';
import { actorOf, type SessionUser } from '../../src/server/auth.ts';
import { loadReference } from '../../src/server/ingest/curated.ts';
import { processVersion, receive, stepsOf } from '../../src/server/ingest/datasets.ts';
import { enqueue, runNext } from '../../src/server/ingest/jobs.ts';
import { addOfficials, planOfficials, type Mapping } from '../../src/server/ingest/officials.ts';
import { saveDataset } from '../../src/server/manage.ts';
import { source, statusOf, unique, user } from './helpers.ts';

/* Every name and most places here are invented. */
let admin: SessionUser;
let sourceId: string;
beforeAll(async () => {
  await loadReference();
  admin = await user('super_admin');
  sourceId = await source('agency');
});

async function list(csv: string) {
  const about = { description: 'Invented names for a test', url: null, license: 'Not stated', population: 'Nobody', limitations: 'All of it' };
  const id = await saveDataset(null, { title: unique('List'), sourceId, ...about }, admin);
  const { versionId } = await receive(id, { bytes: new TextEncoder().encode(csv), name: 'list.csv', from: 'test' }, SYSTEM);
  await processVersion(versionId, SYSTEM);
  return versionId;
}
const MAYORS: Mapping = { office: 'mayor', name: 'NAME', place: 'TOWN', province: 'PROVINCE', party: 'PARTY', startedOn: '2025-06-30' };
const HEAD = 'NAME,TOWN,PROVINCE,PARTY\n';
const held = (p: Awaited<ReturnType<typeof planOfficials>>) => p.held.map((h) => `${h.row}: ${h.reason}`);
const mayorOf = (place: string) =>
  db
    .select({ name: t.people.fullName, current: t.terms.isCurrent, verification: t.terms.verification, id: t.terms.id })
    .from(t.terms)
    .innerJoin(t.people, eq(t.people.id, t.terms.personId))
    .innerJoin(t.jurisdictions, eq(t.jurisdictions.id, t.terms.jurisdictionId))
    .where(eq(t.jurisdictions.slug, place))
    .orderBy(t.people.fullName);

describe('officials from an uploaded list', () => {
  it('are added with their place, source row, history and an unchecked label', async () => {
    const v = await list(`${HEAD}"TESTADO, ANA B.",TESTVILLE,QUEZON,ABC\n"SUBOK, BEN JR.",CITY OF TESTON,Metro Manila,\n`);
    const plan = await planOfficials(v, MAYORS);
    expect(plan.held).toEqual([]);
    expect(plan.ready.map((r) => [r.name, r.place?.name, r.place?.level, r.place?.region])).toEqual([
      ['Ana B. Testado', 'Testville, Quezon', 'municipality', '04'],
      ['Ben Subok Jr.', 'Teston', 'city', '13'],
    ]);
    expect(await addOfficials(v, MAYORS, SYSTEM)).toMatchObject({ people: 2, terms: 2, heldBack: 0 });

    const [ana] = await mayorOf('testville-quezon');
    expect(ana).toMatchObject({ name: 'Ana B. Testado', current: true, verification: 'unverified_import' });
    const [cite] = await db
      .select()
      .from(t.citations)
      .where(and(eq(t.citations.recordType, 'term'), eq(t.citations.recordId, ana!.id)));
    expect(cite!.locator).toBe('Row 1');
    const [version] = await db.select().from(t.recordVersions).where(eq(t.recordVersions.recordId, ana!.id));
    expect(version!.snapshot).toMatchObject({ party: 'ABC', citations: [{ locator: 'Row 1' }] });
    expect((await stepsOf(v)).at(-1)).toMatchObject({ name: 'Add officials to the directory', rowsIn: 2, rowsOut: 2 });
  });

  it('are not added twice', async () => {
    const v = await list(`${HEAD}Una Lista,Onceville,Quezon,\nUna Lista,Onceville,Quezon,\n`);
    expect(await addOfficials(v, MAYORS, SYSTEM)).toMatchObject({ terms: 1, repeated: 1 });
    expect(await planOfficials(v, MAYORS)).toMatchObject({ ready: [], onFile: 1 });
    expect(await statusOf(addOfficials(v, MAYORS, SYSTEM))).toBe(422);
  });

  it('are held back with a reason when a row is incomplete or in conflict', async () => {
    const v = await list(
      `${HEAD}VACANT,Emptyville,Quezon,\nNo Place,,Quezon,\nNo Province,San Jose,,\nOdd Province,Townville,Atlantis,\nFirst Claim,Splitville,Quezon,\nSecond Claim,Splitville,Quezon,\nGood Row,Fineville,Quezon,\n`,
    );
    const plan = await planOfficials(v, MAYORS);
    expect(held(plan)).toEqual([
      '1: No name is given. The seat may be vacant.',
      '2: No place is given.',
      '3: Many towns share a name, so the province is needed.',
      '4: We do not know the province “Atlantis”.',
      '5: The list names 2 people for this seat: First Claim and Second Claim.',
      '6: The list names 2 people for this seat: First Claim and Second Claim.',
    ]);
    expect(plan.ready.map((r) => r.name)).toEqual(['Good Row']);
  });

  it('replace an earlier holder only when asked, and never one a reviewer confirmed', async () => {
    await addOfficials(await list(`${HEAD}Old Holder,Changeville,Quezon,\nSure Holder,Sureville,Quezon,\n`), MAYORS, SYSTEM);
    await db
      .update(t.terms)
      .set({ verification: 'human_verified' })
      .where(eq(t.terms.id, (await mayorOf('sureville-quezon'))[0]!.id));

    const v = await list(`${HEAD}New Holder,Changeville,Quezon,\nOther Holder,Sureville,Quezon,\n`);
    const asIs = await planOfficials(v, MAYORS);
    expect(asIs.ready).toEqual([]);
    expect(held(asIs)[0]).toBe('1: Old Holder is on file for this seat.');

    expect(await addOfficials(v, { ...MAYORS, replace: 'yes' }, SYSTEM)).toMatchObject({ terms: 1, ended: 1, heldBack: 1 });
    expect((await mayorOf('changeville-quezon')).map((m) => [m.name, m.current])).toEqual([
      ['New Holder', true],
      ['Old Holder', false],
    ]);
    expect((await mayorOf('sureville-quezon')).map((m) => [m.name, m.current])).toEqual([['Sure Holder', true]]);
  });

  it('with a name already on file elsewhere become a question, not a merge', async () => {
    await addOfficials(await list(`${HEAD}Same Name,Northville,Quezon,\n`), MAYORS, SYSTEM);
    expect(await addOfficials(await list(`${HEAD}Same Name,Southville,Batangas,\n`), MAYORS, SYSTEM)).toMatchObject({ people: 1, possibleMatches: 1 });
    const [n] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(t.people)
      .where(eq(t.people.fullName, 'Same Name'));
    expect(n!.n).toBe(2);
  });

  it('of barangays need the town, and the same barangay name in two towns stays apart', async () => {
    const v = await list('name,brgy,town,province\nAna Uno,Poblacion,Alphaville,Quezon\nBen Dos,Poblacion,Betaville,Quezon\nCora Tres,Poblacion,,Quezon\n');
    const m: Mapping = { office: 'barangay_chair', name: 'name', place: 'brgy', within: 'town', province: 'province' };
    const plan = await planOfficials(v, m);
    expect(plan.ready.map((r) => r.place!.slug)).toEqual(['poblacion-alphaville-quezon', 'poblacion-betaville-quezon']);
    expect(plan.held).toHaveLength(1);
    expect(await statusOf(planOfficials(v, { ...m, within: undefined }))).toBe(422);
  });

  it('are recorded under the person who asked, also when a long list is added in the background', async () => {
    const v = await list(`${HEAD}Later Added,Laterville,Quezon,\n`);
    await enqueue('officials.import', { versionId: v, mapping: MAYORS }, actorOf(admin));
    while (await runNext('test'));
    const [term] = await mayorOf('laterville-quezon');
    expect(term).toMatchObject({ name: 'Later Added', current: true });
    const [version] = await db.select().from(t.recordVersions).where(eq(t.recordVersions.recordId, term!.id));
    expect(version!.changedBy).toBe(admin.id);
    const [log] = await db
      .select()
      .from(t.auditLog)
      .where(and(eq(t.auditLog.action, 'roster.imported'), sql`detail->>'versionId' = ${v}`));
    expect(log!.actorId).toBe(admin.id);
  });

  it('cannot be taken from a contracts file', async () => {
    const v = await list('name\nX Y\n');
    await db
      .update(t.datasets)
      .set({ target: 'contracts' })
      .where(sql`id = (select dataset_id from dataset_versions where id = ${v})`);
    expect(await statusOf(addOfficials(v, { office: 'senator', name: 'name' }, SYSTEM))).toBe(422);
  });
});

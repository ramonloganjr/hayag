import { eq, inArray } from 'drizzle-orm';
import { db, t } from '../../db/client.ts';
import { CITIZENSHIP_FINDING, type RecordState, type RecordType } from '../../domain/vocab.ts';
import { formatDate } from '../../lib/format.ts';
import { inSentence } from '../../lib/text.ts';
import { statesFor, type Viewer } from '../viewer.ts';

export type RecordRef = { type: RecordType; id: string };
export type RecordLabel = { label: string; href: string | null; state: RecordState };
export const refKey = (r: RecordRef) => `${r.type}:${r.id}`;

/**
 * Names and addresses for a mixed list of records. With a viewer, records that
 * person may not see are left out. Pass `null` only on staff screens.
 */
export async function labelsFor(refs: RecordRef[], viewer: Viewer | null): Promise<Map<string, RecordLabel>> {
  const out = new Map<string, RecordLabel>();
  const ids = (type: RecordType) => [...new Set(refs.filter((r) => r.type === type).map((r) => r.id))];
  const put = (type: RecordType, id: string, v: RecordLabel) => out.set(refKey({ type, id }), v);
  const run = async (type: RecordType, fn: (x: string[]) => Promise<void>) => {
    const x = ids(type);
    if (x.length) await fn(x);
  };
  await Promise.all([
    run('person', async (x) => {
      for (const r of await db.select().from(t.people).where(inArray(t.people.id, x)))
        put('person', r.id, { label: r.fullName, href: `/officials/${r.slug}`, state: r.state });
    }),
    run('organization', async (x) => {
      for (const r of await db.select().from(t.organizations).where(inArray(t.organizations.id, x)))
        put('organization', r.id, { label: r.name, href: `/connections?focus=organization:${r.slug}`, state: r.state });
    }),
    run('term', async (x) => {
      for (const r of await db
        .select({ term: t.terms, name: t.people.fullName, slug: t.people.slug, office: t.offices.title })
        .from(t.terms)
        .innerJoin(t.people, eq(t.people.id, t.terms.personId))
        .innerJoin(t.offices, eq(t.offices.id, t.terms.officeId))
        .where(inArray(t.terms.id, x)))
        put('term', r.term.id, { label: `${r.name}, ${r.office.toLowerCase()}`, href: `/officials/${r.slug}#offices`, state: r.term.state });
    }),
    run('citizenship', async (x) => {
      for (const r of await db
        .select({ c: t.citizenshipRecords, name: t.people.fullName, slug: t.people.slug })
        .from(t.citizenshipRecords)
        .innerJoin(t.people, eq(t.people.id, t.citizenshipRecords.personId))
        .where(inArray(t.citizenshipRecords.id, x)))
        put('citizenship', r.c.id, {
          label: `${r.name}: ${inSentence(CITIZENSHIP_FINDING[r.c.finding].label)}`,
          href: `/officials/${r.slug}#citizenship`,
          state: r.c.state,
        });
    }),
    run('disclosure', async (x) => {
      for (const r of await db
        .select({ d: t.disclosures, name: t.people.fullName, slug: t.people.slug })
        .from(t.disclosures)
        .innerJoin(t.people, eq(t.people.id, t.disclosures.personId))
        .where(inArray(t.disclosures.id, x)))
        put('disclosure', r.d.id, { label: `${r.name}, disclosure as of ${formatDate(r.d.asOf)}`, href: `/officials/${r.slug}#finances`, state: r.d.state });
    }),
    run('case', async (x) => {
      for (const r of await db.select().from(t.cases).where(inArray(t.cases.id, x)))
        put('case', r.id, { label: r.title, href: `/cases/${r.slug}`, state: r.state });
    }),
    run('case_event', async (x) => {
      for (const r of await db
        .select({ e: t.caseEvents, slug: t.cases.slug })
        .from(t.caseEvents)
        .innerJoin(t.cases, eq(t.cases.id, t.caseEvents.caseId))
        .where(inArray(t.caseEvents.id, x)))
        put('case_event', r.e.id, { label: r.e.title, href: `/cases/${r.slug}`, state: r.e.state });
    }),
    run('relationship', async (x) => {
      for (const r of await db.select().from(t.relationships).where(inArray(t.relationships.id, x)))
        put('relationship', r.id, { label: r.statement, href: `/relationships/${r.id}`, state: r.state });
    }),
    run('document', async (x) => {
      for (const r of await db.select().from(t.documents).where(inArray(t.documents.id, x)))
        put('document', r.id, { label: r.title, href: `/documents/${r.slug}`, state: r.state });
    }),
    run('dataset', async (x) => {
      for (const r of await db.select().from(t.datasets).where(inArray(t.datasets.id, x)))
        put('dataset', r.id, { label: r.title, href: `/datasets/${r.slug}`, state: r.isPublic ? 'published' : 'draft' });
    }),
  ]);
  if (viewer) {
    const ok = new Set(statesFor(viewer));
    for (const [k, v] of out) if (!ok.has(v.state)) out.delete(k);
  }
  return out;
}

export async function labelFor(ref: RecordRef, viewer: Viewer | null) {
  return (await labelsFor([ref], viewer)).get(refKey(ref)) ?? null;
}

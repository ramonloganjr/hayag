import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db, t } from '../../db/client.ts';
import { PUBLIC, visible, type Viewer } from '../viewer.ts';
import { contractsVersion, statsTotal } from './contracts.ts';
import { awaitingReview } from './findings.ts';
import { labelsFor, refKey } from './labels.ts';

/**
 * One line of the coverage ledger: what we hold, out of how many there are.
 * `total` is null when no sourced total exists, and the page says so.
 */
export type Measure = {
  key: string;
  label: string;
  have: number;
  total: number | null;
  of: string;
  note: string;
  href: string;
  asOf: Date | null;
};

const one = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;

export async function coverage(viewer: Viewer = PUBLIC) {
  const sitting = await db
    .select({ code: t.offices.code, plural: t.offices.plural, seats: t.offices.seats, sort: t.offices.sort, n: sql<number>`count(${t.terms.id})::int` })
    .from(t.offices)
    .leftJoin(t.terms, and(eq(t.terms.officeId, t.offices.id), eq(t.terms.isCurrent, true), visible(t.terms.state, viewer)))
    .groupBy(t.offices.id)
    .orderBy(t.offices.sort);
  const [rosterAt] = await db
    .select({ at: sql<string | null>`max(${t.documents.retrievedAt})` })
    .from(t.documents)
    .where(eq(t.documents.kind, 'roster'));
  return { sitting, rosterAt: rosterAt?.at ? new Date(rosterAt.at) : null };
}

export async function overview(viewer: Viewer = PUBLIC) {
  const [people, documents, documentsHeld, readable, quotes, citizenship, disclosures, cases, relationships, sources, waiting, version, disclosedSenators] =
    await Promise.all([
      one(
        db
          .select({ n: sql<number>`count(*)::int` })
          .from(t.people)
          .where(visible(t.people.state, viewer)),
      ),
      one(
        db
          .select({ n: sql<number>`count(*)::int` })
          .from(t.documents)
          .where(visible(t.documents.state, viewer)),
      ),
      one(
        db
          .select({ n: sql<number>`count(*)::int` })
          .from(t.documents)
          .where(eq(t.documents.state, 'pending_review')),
      ),
      one(
        db
          .select({ n: sql<number>`count(*)::int` })
          .from(t.documents)
          .where(
            and(
              visible(t.documents.state, viewer),
              inArray(t.documents.rights, ['public_domain', 'open_license']),
              sql`${t.documents.kind} not in ('roster','dataset')`,
            ),
          ),
      ),
      one(
        db
          .select({ n: sql<number>`count(*)::int` })
          .from(t.citations)
          .where(eq(t.citations.quoteFound, true)),
      ),
      one(
        db
          .select({ n: sql<number>`count(distinct ${t.citizenshipRecords.personId})::int` })
          .from(t.citizenshipRecords)
          .where(visible(t.citizenshipRecords.state, viewer)),
      ),
      one(
        db
          .select({ n: sql<number>`count(*)::int` })
          .from(t.disclosures)
          .where(visible(t.disclosures.state, viewer)),
      ),
      one(
        db
          .select({ n: sql<number>`count(*)::int` })
          .from(t.cases)
          .where(visible(t.cases.state, viewer)),
      ),
      one(
        db
          .select({ n: sql<number>`count(*)::int` })
          .from(t.relationships)
          .where(visible(t.relationships.state, viewer)),
      ),
      db
        .select({ status: t.sources.accessStatus, n: sql<number>`count(*)::int`, at: sql<string | null>`max(${t.sources.lastCheckedAt})` })
        .from(t.sources)
        .groupBy(t.sources.accessStatus),
      awaitingReview(),
      contractsVersion(),
      one(
        db
          .select({ n: sql<number>`count(distinct ${t.disclosures.personId})::int` })
          .from(t.disclosures)
          .innerJoin(t.terms, and(eq(t.terms.personId, t.disclosures.personId), eq(t.terms.isCurrent, true)))
          .innerJoin(t.offices, and(eq(t.offices.id, t.terms.officeId), eq(t.offices.code, 'senator')))
          .where(visible(t.disclosures.state, viewer)),
      ),
    ]);
  const contracts = version ? await statsTotal(version.version.id) : null;
  return {
    people,
    documents,
    documentsHeld,
    readable,
    quotes,
    citizenship,
    disclosures,
    disclosedSenators,
    cases,
    relationships,
    sources,
    waiting,
    waitingTotal: Object.values(waiting).reduce((a, b) => a + (b ?? 0), 0),
    contracts,
    contractsVersion: version,
  };
}

export const latestDecisions = (limit = 6) =>
  db
    .select({
      slug: t.documents.slug,
      title: t.documents.title,
      docketNo: t.documents.docketNo,
      documentDate: t.documents.documentDate,
      summary: t.documents.summary,
      topics: t.documents.topics,
    })
    .from(t.documents)
    .where(and(eq(t.documents.kind, 'decision'), inArray(t.documents.state, ['published', 'disputed'])))
    .orderBy(desc(t.documents.documentDate))
    .limit(limit);

/** The newest public changes, one line per record. */
export async function recentChanges(viewer: Viewer = PUBLIC, limit = 12) {
  const rows = await db
    .selectDistinctOn([t.recordVersions.recordType, t.recordVersions.recordId], {
      type: t.recordVersions.recordType,
      id: t.recordVersions.recordId,
      at: t.recordVersions.createdAt,
      note: t.recordVersions.changeNote,
    })
    .from(t.recordVersions)
    .where(
      sql`${t.recordVersions.id} IN (SELECT id FROM record_versions WHERE record_type <> 'term' AND snapshot->>'state' IN ('published','disputed') ORDER BY created_at DESC LIMIT 200)`,
    )
    .orderBy(t.recordVersions.recordType, t.recordVersions.recordId, desc(t.recordVersions.createdAt));
  rows.sort((a, b) => b.at.getTime() - a.at.getTime());
  const labels = await labelsFor(
    rows.slice(0, 60).map((r) => ({ type: r.type, id: r.id })),
    viewer,
  );
  return rows.flatMap((r) => (labels.has(refKey(r)) ? [{ ...r, ...labels.get(refKey(r))! }] : [])).slice(0, limit);
}

import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db, t } from '../../db/client.ts';
import type { CaseStage, CaseType, CitizenshipFinding, RecordType } from '../../domain/vocab.ts';
import { visible, type Viewer } from '../viewer.ts';
import { paged, paging } from './page.ts';

const personCols = { id: t.people.id, slug: t.people.slug, name: t.people.fullName };

/* ------------------------------------------------------------- Citizenship */

export async function listCitizenship(
  f: { finding?: CitizenshipFinding | undefined; country?: string | undefined; personId?: string | undefined },
  viewer: Viewer,
) {
  return db
    .select({ record: t.citizenshipRecords, person: personCols })
    .from(t.citizenshipRecords)
    .innerJoin(t.people, eq(t.people.id, t.citizenshipRecords.personId))
    .where(
      and(
        visible(t.citizenshipRecords.state, viewer),
        visible(t.people.state, viewer),
        f.finding ? eq(t.citizenshipRecords.finding, f.finding) : undefined,
        f.country ? eq(t.citizenshipRecords.country, f.country) : undefined,
        f.personId ? eq(t.citizenshipRecords.personId, f.personId) : undefined,
      ),
    )
    .orderBy(sql`${t.citizenshipRecords.decidedOn} desc nulls first`);
}

/* ------------------------------------------------------------- Disclosures */

export async function listDisclosures(
  f: { personId?: string | undefined; year?: number | undefined; sort?: 'net_worth' | 'name' | undefined },
  viewer: Viewer,
) {
  return db
    .select({ record: t.disclosures, person: personCols })
    .from(t.disclosures)
    .innerJoin(t.people, eq(t.people.id, t.disclosures.personId))
    .where(
      and(
        visible(t.disclosures.state, viewer),
        visible(t.people.state, viewer),
        f.personId ? eq(t.disclosures.personId, f.personId) : undefined,
        f.year ? sql`extract(year from ${t.disclosures.asOf}) = ${f.year}` : undefined,
      ),
    )
    .orderBy(f.sort === 'name' ? asc(t.people.sortName) : f.personId ? desc(t.disclosures.asOf) : desc(t.disclosures.netWorth));
}

/* ------------------------------------------------------------------- Cases */

export type CaseFilter = {
  q?: string | undefined;
  stage?: CaseStage | undefined;
  type?: CaseType | undefined;
  international?: boolean | undefined;
  page?: number | undefined;
  per?: number | undefined;
};

export async function listCases(f: CaseFilter, viewer: Viewer) {
  const p = paging(f.page, f.per);
  const where = and(
    visible(t.cases.state, viewer),
    f.stage ? eq(t.cases.stage, f.stage) : undefined,
    f.type ? eq(t.cases.type, f.type) : undefined,
    f.international ? eq(t.cases.isInternational, true) : undefined,
    f.q
      ? sql`(${t.cases.search} @@ websearch_to_tsquery('english', hayag_unaccent(${f.q})) OR EXISTS (
          SELECT 1 FROM case_parties cp JOIN people p ON p.id = cp.person_id
          WHERE cp.case_id = ${t.cases.id} AND p.search @@ websearch_to_tsquery('simple', hayag_unaccent(${f.q}))))`
      : undefined,
  );
  const [n] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(t.cases)
    .where(where);
  const rows = await db.select().from(t.cases).where(where).orderBy(desc(t.cases.stageAsOf)).limit(p.limit).offset(p.offset);
  const parties = await partiesOf(
    rows.map((r) => r.id),
    viewer,
  );
  return paged(
    rows.map(({ search: _s, ...c }) => ({ ...c, parties: parties.filter((x) => x.caseId === c.id) })),
    n?.n ?? 0,
    p,
  );
}

export async function partiesOf(caseIds: string[], viewer: Viewer) {
  if (!caseIds.length) return [];
  const rows = await db
    .select({
      caseId: t.caseParties.caseId,
      role: t.caseParties.role,
      stage: t.caseParties.stage,
      note: t.caseParties.note,
      personId: t.people.id,
      personSlug: t.people.slug,
      personName: t.people.fullName,
      personState: t.people.state,
      orgId: t.organizations.id,
      orgName: t.organizations.name,
      orgSlug: t.organizations.slug,
      orgKey: t.organizations.contractorKey,
      orgState: t.organizations.state,
    })
    .from(t.caseParties)
    .leftJoin(t.people, eq(t.people.id, t.caseParties.personId))
    .leftJoin(t.organizations, eq(t.organizations.id, t.caseParties.organizationId))
    .where(inArray(t.caseParties.caseId, caseIds));
  // A party whose own record is not visible is left out of the list, not shown nameless.
  const ok = viewer.preview ? null : new Set(['published', 'disputed']);
  return rows.filter((r) => !ok || ok.has(String(r.personState ?? r.orgState)));
}

export async function caseBySlug(slug: string, viewer: Viewer) {
  const [row] = await db
    .select()
    .from(t.cases)
    .where(and(eq(t.cases.slug, slug), visible(t.cases.state, viewer)))
    .limit(1);
  if (!row) return null;
  const { search: _s, ...record } = row;
  const events = await db
    .select()
    .from(t.caseEvents)
    .where(and(eq(t.caseEvents.caseId, record.id), visible(t.caseEvents.state, viewer)))
    .orderBy(asc(t.caseEvents.occurredOn), asc(t.caseEvents.createdAt));
  return { record, events, parties: await partiesOf([record.id], viewer) };
}

export async function casesOfPerson(personId: string, viewer: Viewer) {
  const rows = await db
    .select({ party: t.caseParties, record: t.cases })
    .from(t.caseParties)
    .innerJoin(t.cases, eq(t.cases.id, t.caseParties.caseId))
    .where(and(eq(t.caseParties.personId, personId), visible(t.cases.state, viewer)))
    .orderBy(desc(t.cases.stageAsOf));
  return rows.map(({ party, record: { search: _s, ...record } }) => ({ party, record }));
}

export async function stageCounts(viewer: Viewer) {
  const rows = await db
    .select({ stage: t.cases.stage, n: sql<number>`count(*)::int` })
    .from(t.cases)
    .where(visible(t.cases.state, viewer))
    .groupBy(t.cases.stage);
  return new Map(rows.map((r) => [r.stage, r.n]));
}

/** Totals only. A public page may say how much is waiting, never what or about whom. */
export async function awaitingReview(): Promise<Partial<Record<RecordType, number>>> {
  const rows = await db
    .select({ type: t.reviewItems.recordType, n: sql<number>`count(*)::int` })
    .from(t.reviewItems)
    .where(eq(t.reviewItems.state, 'open'))
    .groupBy(t.reviewItems.recordType);
  return Object.fromEntries(rows.map((r) => [r.type, r.n]));
}

import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db, t } from '../db/client.ts';
import { can } from '../domain/roles.ts';
import type { SourceKind } from '../domain/vocab.ts';
import { slugify } from '../lib/text.ts';
import { audit } from './audit.ts';
import { actorOf, type SessionUser } from './auth.ts';
import { AppError } from './errors.ts';
import { likeSafe, paged, paging } from './queries/page.ts';

/** Staff changes to reference material: documents on file, datasets, sources and schedules. */

/* --------------------------------------------------------------- Documents */

/** Documents with what we hold of each. `missing` keeps the ones that still need a copy. */
export async function listCopies(f: { q?: string | undefined; missing?: boolean | undefined; page?: number | undefined }) {
  const p = paging(f.page, 40);
  const like = f.q ? `%${likeSafe(f.q)}%` : null;
  const versions = sql<number>`(select count(*) from document_versions v where v.document_id = ${t.documents.id})::int`;
  const where = and(
    like ? sql`(${t.documents.title} ilike ${like} or ${t.documents.docketNo} ilike ${like})` : undefined,
    f.missing ? sql`not exists (select 1 from document_versions v where v.document_id = ${t.documents.id})` : undefined,
  );
  const [rows, [n]] = await Promise.all([
    db
      .select({
        id: t.documents.id,
        title: t.documents.title,
        kind: t.documents.kind,
        rights: t.documents.rights,
        state: t.documents.state,
        source: t.sources.name,
        retrievedAt: t.documents.retrievedAt,
        versions,
      })
      .from(t.documents)
      .innerJoin(t.sources, eq(t.sources.id, t.documents.sourceId))
      .where(where)
      .orderBy(desc(t.documents.updatedAt), asc(t.documents.id))
      .limit(p.per)
      .offset(p.offset),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(t.documents)
      .where(where),
  ]);
  return paged(rows, n?.n ?? 0, p);
}

export async function copiesOf(documentId: string) {
  const [doc] = await db
    .select({ doc: t.documents, source: t.sources.name, access: t.sources.accessStatus })
    .from(t.documents)
    .innerJoin(t.sources, eq(t.sources.id, t.documents.sourceId))
    .where(eq(t.documents.id, documentId));
  if (!doc) throw new AppError(404, 'That document does not exist.');
  const versions = await db
    .select({
      version: t.documentVersions.version,
      sha256: t.documentVersions.sha256,
      byteSize: t.documentVersions.byteSize,
      mime: t.documentVersions.mime,
      storageKey: t.documentVersions.storageKey,
      retrievedFrom: t.documentVersions.retrievedFrom,
      retrievedAt: t.documentVersions.retrievedAt,
      extractor: t.documentVersions.extractor,
      pageCount: t.documentVersions.pageCount,
      characters: sql<number | null>`length(${t.documentVersions.text})`,
    })
    .from(t.documentVersions)
    .where(eq(t.documentVersions.documentId, documentId))
    .orderBy(desc(t.documentVersions.version));
  const [cited] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(t.citations)
    .where(eq(t.citations.documentId, documentId));
  return { ...doc, versions, cited: cited?.n ?? 0 };
}

/* ---------------------------------------------------------------- Datasets */

export type DatasetInput = {
  title: string;
  description: string;
  sourceId: string;
  url: string | null;
  license: string;
  population: string;
  limitations: string;
};

export async function saveDataset(id: string | null, d: DatasetInput, user: SessionUser) {
  if (!can(user.role, 'datasets.import')) throw new AppError(403, 'Your role cannot import datasets.');
  if (id) {
    await db.update(t.datasets).set(d).where(eq(t.datasets.id, id));
    await audit(actorOf(user), 'dataset.edited', { type: 'dataset', id });
    return id;
  }
  const slug = slugify(d.title);
  const [taken] = await db.select({ id: t.datasets.id }).from(t.datasets).where(eq(t.datasets.slug, slug));
  if (taken || !slug) throw new AppError(409, 'A dataset with this title exists. Add a new version there instead.', { title: 'Already in use.' });
  const [row] = await db
    .insert(t.datasets)
    .values({ ...d, slug })
    .returning({ id: t.datasets.id });
  await audit(actorOf(user), 'dataset.edited', { type: 'dataset', id: row!.id }, { created: true });
  return row!.id;
}

/** A dataset opens to the public only when an editor says it holds no private personal data. */
export async function setDatasetPublic(id: string, isPublic: boolean, checked: boolean, user: SessionUser) {
  if (!can(user.role, 'review.editorial')) throw new AppError(403, 'Only an editor can change who sees a dataset.');
  if (isPublic) {
    if (!checked) throw new AppError(422, 'Confirm that you checked the rows for private personal data.', { checked: 'Required.' });
    const [loaded] = await db
      .select({ id: t.datasetVersions.id })
      .from(t.datasetVersions)
      .where(and(eq(t.datasetVersions.datasetId, id), eq(t.datasetVersions.state, 'loaded')));
    if (!loaded) throw new AppError(409, 'No version has loaded yet, so there is nothing to show.');
  }
  await db.update(t.datasets).set({ isPublic }).where(eq(t.datasets.id, id));
  await audit(actorOf(user), 'dataset.edited', { type: 'dataset', id }, { isPublic });
}

/* ----------------------------------------------------------------- Sources */

export type SourceInput = {
  name: string;
  organization: string;
  kind: SourceKind;
  url: string;
  holds: string;
  accessNote: string | null;
  limitations: string | null;
  license: string | null;
  isEnabled: boolean;
};

export async function saveSource(id: string | null, d: SourceInput, user: SessionUser) {
  if (!can(user.role, 'sources.manage')) throw new AppError(403, 'Your role cannot manage sources.');
  if (id) {
    await db.update(t.sources).set(d).where(eq(t.sources.id, id));
    await audit(actorOf(user), 'source.edited', { type: 'source', id });
    return id;
  }
  const slug = slugify(d.name);
  const [taken] = await db.select({ id: t.sources.id }).from(t.sources).where(eq(t.sources.slug, slug));
  if (taken || !slug) throw new AppError(409, 'A source with this name exists.', { name: 'Already in use.' });
  const [row] = await db
    .insert(t.sources)
    .values({ ...d, slug })
    .returning({ id: t.sources.id });
  await audit(actorOf(user), 'source.edited', { type: 'source', id: row!.id }, { created: true });
  return row!.id;
}

export const listSources = () =>
  db
    .select({ source: t.sources, documents: sql<number>`(select count(*) from documents d where d.source_id = sources.id)::int` })
    .from(t.sources)
    .orderBy(asc(t.sources.name));

export const checksOf = (sourceId: string) =>
  db.select().from(t.sourceChecks).where(eq(t.sourceChecks.sourceId, sourceId)).orderBy(desc(t.sourceChecks.checkedAt)).limit(10);

/* --------------------------------------------------------- Background work */

export async function recentJobs() {
  const rows = await db
    .select({ job: t.jobs, by: t.users.name })
    .from(t.jobs)
    .leftJoin(t.users, eq(t.users.id, t.jobs.createdBy))
    .orderBy(desc(t.jobs.createdAt))
    .limit(40);
  return rows;
}
export const listSchedules = () => db.select().from(t.schedules).orderBy(asc(t.schedules.label));

export async function setSchedule(id: string, d: { everyHours: number; isEnabled: boolean }, user: SessionUser) {
  if (!can(user.role, 'jobs.run')) throw new AppError(403, 'Your role cannot change schedules.');
  const [s] = await db.select().from(t.schedules).where(eq(t.schedules.id, id));
  if (!s) throw new AppError(404, 'That schedule does not exist.');
  // The privacy notice promises this one, so it may run more often but never stop.
  if (s.kind === 'privacy.cleanup' && (!d.isEnabled || d.everyHours > 48))
    throw new AppError(409, 'The privacy notice promises this clean-up. It has to stay on and run at least every 48 hours.');
  const from = s.lastRunAt ?? new Date();
  await db
    .update(t.schedules)
    .set({ ...d, nextRunAt: new Date(Math.max(from.getTime() + d.everyHours * 3_600_000, Date.now())) })
    .where(eq(t.schedules.id, id));
  await audit(actorOf(user), 'schedule.changed', { type: 'schedule', id }, { kind: s.kind, ...d });
}

export async function retryJob(id: string, user: SessionUser) {
  if (!can(user.role, 'jobs.run')) throw new AppError(403, 'Your role cannot run jobs.');
  const [row] = await db
    .update(t.jobs)
    .set({ state: 'queued', attempts: 0, runAfter: new Date(), finishedAt: null })
    .where(and(eq(t.jobs.id, id), eq(t.jobs.state, 'failed')))
    .returning({ kind: t.jobs.kind });
  if (!row) throw new AppError(409, 'Only a failed job can be run again.');
  await audit(actorOf(user), 'job.queued', { type: 'job', id }, { kind: row.kind, retry: true });
}

/* ---------------------------------------------------------- Source changes */

export async function openChanges() {
  const [changes, broken] = await Promise.all([
    db
      .select({ change: t.sourceChanges, title: t.documents.title, slug: t.documents.slug, documentId: t.documents.id })
      .from(t.sourceChanges)
      .innerJoin(t.documents, eq(t.documents.id, t.sourceChanges.documentId))
      .where(sql`${t.sourceChanges.acknowledgedAt} is null`)
      .orderBy(desc(t.sourceChanges.detectedAt))
      .limit(100),
    db
      .select({
        id: t.citations.id,
        recordType: t.citations.recordType,
        recordId: t.citations.recordId,
        quote: t.citations.quote,
        title: t.documents.title,
        documentId: t.documents.id,
      })
      .from(t.citations)
      .innerJoin(t.documents, eq(t.documents.id, t.citations.documentId))
      .where(eq(t.citations.quoteFound, false))
      .limit(100),
  ]);
  return { changes, broken };
}

/** What each record named in a possible match looks like, so a person can tell them apart. */
export async function matchDetails() {
  const pairs = await db.select().from(t.matchCandidates).where(eq(t.matchCandidates.state, 'open')).orderBy(desc(t.matchCandidates.score)).limit(100);
  const ids = [...new Set(pairs.flatMap((p) => [p.leftId, p.rightKey]))].filter((x) => /^[0-9a-f-]{36}$/.test(x));
  const people = ids.length ? await db.select().from(t.people).where(inArray(t.people.id, ids)) : [];
  const terms = ids.length
    ? await db
        .select({
          personId: t.terms.personId,
          office: t.offices.title,
          place: t.jurisdictions.name,
          startedOn: t.terms.startedOn,
          endedOn: t.terms.endedOn,
          isCurrent: t.terms.isCurrent,
        })
        .from(t.terms)
        .innerJoin(t.offices, eq(t.offices.id, t.terms.officeId))
        .leftJoin(t.jurisdictions, eq(t.jurisdictions.id, t.terms.jurisdictionId))
        .where(inArray(t.terms.personId, ids))
    : [];
  return pairs.map((pair) => ({
    pair,
    sides: (
      [
        ['left', pair.leftId, pair.leftLabel],
        ['right', pair.rightKey, pair.rightLabel],
      ] as const
    ).map(([side, id, label]) => ({
      side,
      id,
      label,
      person: people.find((x) => x.id === id) ?? null,
      terms: terms.filter((x) => x.personId === id),
    })),
  }));
}

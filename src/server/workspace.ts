import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db, t } from '../db/client.ts';
import { can } from '../domain/roles.ts';
import { CITIZENSHIP_FINDING, DOCUMENT_KIND, PUBLIC_STATES, type RecordType } from '../domain/vocab.ts';
import { audit } from './audit.ts';
import { actorOf, type SessionUser } from './auth.ts';
import { citationsFor } from './citations.ts';
import { AppError } from './errors.ts';
import { labelsFor, refKey, type RecordRef } from './queries/labels.ts';
import { latestVersions } from './records.ts';
import { statesFor, type Viewer } from './viewer.ts';

/**
 * The research workspace. A private collection is visible to its owner only,
 * whatever the role of the person asking. A team collection can be read by
 * staff and changed by its owner.
 */
export const MAX_COLLECTIONS = 100;
export const MAX_ITEMS = 500;

const readable = (user: SessionUser) =>
  can(user.role, 'staff.view') ? sql`(${t.collections.ownerId} = ${user.id} or ${t.collections.visibility} = 'team')` : eq(t.collections.ownerId, user.id);

export async function listCollections(user: SessionUser) {
  return db
    .select({
      id: t.collections.id,
      title: t.collections.title,
      question: t.collections.question,
      visibility: t.collections.visibility,
      updatedAt: t.collections.updatedAt,
      owner: t.users.name,
      mine: sql<boolean>`${t.collections.ownerId} = ${user.id}`,
      items: sql<number>`(select count(*) from collection_items i where i.collection_id = ${t.collections.id})::int`,
    })
    .from(t.collections)
    .innerJoin(t.users, eq(t.users.id, t.collections.ownerId))
    .where(readable(user))
    .orderBy(desc(t.collections.updatedAt));
}

/** Answers “not found” for a collection the person may not see, so its existence is not revealed. */
export async function getCollection(id: string, user: SessionUser) {
  const missing = new AppError(404, 'That collection does not exist.');
  if (!/^[0-9a-f-]{36}$/.test(id)) throw missing;
  const [row] = await db
    .select({ collection: t.collections, owner: t.users.name })
    .from(t.collections)
    .innerJoin(t.users, eq(t.users.id, t.collections.ownerId))
    .where(and(eq(t.collections.id, id), readable(user)));
  if (!row) throw missing;
  return { ...row.collection, owner: row.owner, mine: row.collection.ownerId === user.id };
}

async function own(id: string, user: SessionUser) {
  const c = await getCollection(id, user);
  if (!c.mine) throw new AppError(403, 'Only the owner can change this collection.');
  return c;
}
const touch = (id: string) => db.update(t.collections).set({ updatedAt: new Date() }).where(eq(t.collections.id, id));

export type CollectionInput = { title: string; question?: string | undefined; notes?: string | undefined; visibility?: 'private' | 'team' | undefined };

export async function createCollection(user: SessionUser, input: CollectionInput) {
  const [n] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(t.collections)
    .where(eq(t.collections.ownerId, user.id));
  if ((n?.n ?? 0) >= MAX_COLLECTIONS) throw new AppError(422, `You can keep up to ${MAX_COLLECTIONS} collections. Delete one first.`);
  const [row] = await db
    .insert(t.collections)
    .values({ ownerId: user.id, title: input.title, question: input.question || null })
    .returning({ id: t.collections.id });
  return row!.id;
}

export async function updateCollection(id: string, user: SessionUser, input: CollectionInput) {
  await own(id, user);
  if (input.visibility === 'team' && !can(user.role, 'staff.view')) throw new AppError(403, 'Only staff can share a collection with the team.');
  await db
    .update(t.collections)
    .set({ title: input.title, question: input.question || null, notes: input.notes ?? '', visibility: input.visibility ?? 'private', updatedAt: new Date() })
    .where(eq(t.collections.id, id));
}

export async function deleteCollection(id: string, user: SessionUser) {
  await own(id, user);
  await db.delete(t.collections).where(eq(t.collections.id, id));
}

/**
 * The version of a record a reader has seen. For a document it is the version of
 * the text at the source. For anything else it is the version of our record.
 */
async function currentVersions(refs: RecordRef[]) {
  const out = new Map<string, number>();
  for (const [k, v] of await latestVersions(refs)) out.set(k, v.version);
  const docs = refs.filter((r) => r.type === 'document').map((r) => r.id);
  if (docs.length)
    for (const r of await db
      .select({ id: t.documentVersions.documentId, v: sql<number>`max(${t.documentVersions.version})::int` })
      .from(t.documentVersions)
      .where(inArray(t.documentVersions.documentId, docs))
      .groupBy(t.documentVersions.documentId))
      out.set(`document:${r.id}`, r.v);
  return out;
}

export async function saveItem(collectionId: string, user: SessionUser, viewer: Viewer, ref: RecordRef, note = '') {
  await own(collectionId, user);
  if (!(await labelsFor([ref], viewer)).size) throw new AppError(404, 'That record is not public.');
  const [n] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(t.collectionItems)
    .where(eq(t.collectionItems.collectionId, collectionId));
  if ((n?.n ?? 0) >= MAX_ITEMS) throw new AppError(422, `A collection holds up to ${MAX_ITEMS} records.`);
  const seenVersion = (await currentVersions([ref])).get(refKey(ref)) ?? 0;
  const added = await db
    .insert(t.collectionItems)
    .values({ collectionId, recordType: ref.type, recordId: ref.id, note, seenVersion })
    .onConflictDoNothing()
    .returning({ id: t.collectionItems.id });
  await touch(collectionId);
  return added.length > 0;
}

const itemOf = (collectionId: string, itemId: string) => and(eq(t.collectionItems.id, itemId), eq(t.collectionItems.collectionId, collectionId));

export async function noteItem(collectionId: string, itemId: string, user: SessionUser, note: string) {
  await own(collectionId, user);
  await db.update(t.collectionItems).set({ note }).where(itemOf(collectionId, itemId));
  await touch(collectionId);
}
export async function removeItem(collectionId: string, itemId: string, user: SessionUser) {
  await own(collectionId, user);
  await db.delete(t.collectionItems).where(itemOf(collectionId, itemId));
  await touch(collectionId);
}
/** Clears the “changed since you saved it” flag for one record or for all of them. */
export async function markSeen(collectionId: string, user: SessionUser, itemId?: string) {
  await own(collectionId, user);
  const rows = await db
    .select()
    .from(t.collectionItems)
    .where(itemId ? itemOf(collectionId, itemId) : eq(t.collectionItems.collectionId, collectionId));
  const now = await currentVersions(rows.map((r) => ({ type: r.recordType, id: r.recordId })));
  for (const r of rows)
    await db
      .update(t.collectionItems)
      .set({ seenVersion: now.get(`${r.recordType}:${r.recordId}`) ?? r.seenVersion })
      .where(eq(t.collectionItems.id, r.id));
}

export type ItemView = {
  id: string;
  type: RecordType;
  recordId: string;
  note: string;
  addedAt: Date;
  label: string;
  href: string | null;
  seenVersion: number;
  latestVersion: number;
  changed: boolean;
};

/** Saved records with what has changed since. A record withdrawn from public view is counted, not named. */
export async function itemsOf(collectionId: string, viewer: Viewer): Promise<{ items: ItemView[]; gone: { id: string; type: RecordType }[] }> {
  const rows = await db.select().from(t.collectionItems).where(eq(t.collectionItems.collectionId, collectionId)).orderBy(asc(t.collectionItems.addedAt));
  const refs = rows.map((r) => ({ type: r.recordType, id: r.recordId }));
  const [labels, now] = await Promise.all([labelsFor(refs, viewer), currentVersions(refs)]);
  const items: ItemView[] = [];
  const gone: { id: string; type: RecordType }[] = [];
  for (const r of rows) {
    const key = `${r.recordType}:${r.recordId}`;
    const l = labels.get(key);
    if (!l) {
      gone.push({ id: r.id, type: r.recordType });
      continue;
    }
    const latestVersion = now.get(key) ?? r.seenVersion;
    items.push({
      id: r.id,
      type: r.recordType,
      recordId: r.recordId,
      note: r.note,
      addedAt: r.addedAt,
      label: l.label,
      href: l.href,
      seenVersion: r.seenVersion,
      latestVersion,
      changed: latestVersion > r.seenVersion,
    });
  }
  return { items, gone };
}

/* ---------------------------------------------------------------- Timeline */

export type TimelineRow = {
  key: string;
  on: string;
  precision: 'day' | 'month' | 'year';
  title: string;
  /** Own entries can be removed. The rest follow from the saved records. */
  own: string | null;
  source: { label: string; href: string } | null;
};

export async function addEntry(collectionId: string, user: SessionUser, viewer: Viewer, input: { occurredOn: string; title: string; documentId: string }) {
  await own(collectionId, user);
  if (!(await labelsFor([{ type: 'document', id: input.documentId }], viewer)).size)
    throw new AppError(422, 'Choose a source for this date.', { documentId: 'Choose a source.' });
  await db.insert(t.timelineEntries).values({ collectionId, ...input });
  await touch(collectionId);
}
export async function removeEntry(collectionId: string, user: SessionUser, entryId: string) {
  await own(collectionId, user);
  await db.delete(t.timelineEntries).where(and(eq(t.timelineEntries.id, entryId), eq(t.timelineEntries.collectionId, collectionId)));
}

/** Every dated fact in the saved records plus the owner’s own entries, oldest first. Each one names its source. */
export async function timelineOf(collectionId: string, items: ItemView[], viewer: Viewer): Promise<TimelineRow[]> {
  const ids = (type: RecordType) => items.filter((i) => i.type === type).map((i) => i.recordId);
  const states = statesFor(viewer);
  const out: TimelineRow[] = [];
  const linkOf = (i: { type: RecordType; id: string }) => {
    const x = items.find((v) => v.type === i.type && v.recordId === i.id);
    return x?.href ? { label: x.label, href: x.href } : null;
  };
  const [own, events, rulings, filings, docs] = await Promise.all([
    db
      .select({ e: t.timelineEntries, title: t.documents.title, slug: t.documents.slug, state: t.documents.state })
      .from(t.timelineEntries)
      .leftJoin(t.documents, eq(t.documents.id, t.timelineEntries.documentId))
      .where(eq(t.timelineEntries.collectionId, collectionId)),
    ids('case').length
      ? db
          .select()
          .from(t.caseEvents)
          .where(and(inArray(t.caseEvents.caseId, ids('case')), inArray(t.caseEvents.state, states)))
      : [],
    ids('citizenship').length
      ? db
          .select()
          .from(t.citizenshipRecords)
          .where(inArray(t.citizenshipRecords.id, ids('citizenship')))
      : [],
    ids('disclosure').length
      ? db
          .select()
          .from(t.disclosures)
          .where(inArray(t.disclosures.id, ids('disclosure')))
      : [],
    ids('document').length
      ? db
          .select()
          .from(t.documents)
          .where(inArray(t.documents.id, ids('document')))
      : [],
  ]);
  for (const r of own) {
    const seen = r.slug && r.state && states.includes(r.state);
    out.push({
      key: r.e.id,
      on: r.e.occurredOn,
      precision: 'day',
      title: r.e.title,
      own: r.e.id,
      source: seen ? { label: r.title!, href: `/documents/${r.slug}` } : null,
    });
  }
  for (const e of events)
    out.push({ key: e.id, on: e.occurredOn, precision: e.precision, title: e.title, own: null, source: linkOf({ type: 'case', id: e.caseId }) });
  for (const c of rulings)
    if (c.decidedOn)
      out.push({
        key: c.id,
        on: c.decidedOn,
        precision: 'day',
        title: CITIZENSHIP_FINDING[c.finding].label,
        own: null,
        source: linkOf({ type: 'citizenship', id: c.id }),
      });
  for (const d of filings)
    out.push({
      key: d.id,
      on: d.asOf,
      precision: 'day',
      title: 'Statement of assets, liabilities and net worth',
      own: null,
      source: linkOf({ type: 'disclosure', id: d.id }),
    });
  for (const d of docs) {
    const on = d.documentDate ?? d.publishedOn;
    if (on)
      out.push({
        key: d.id,
        on,
        precision: 'day',
        title: `${DOCUMENT_KIND[d.kind]} ${d.documentDate ? 'dated' : 'published'}`,
        own: null,
        source: { label: d.title, href: `/documents/${d.slug}` },
      });
  }
  return out.sort((a, b) => a.on.localeCompare(b.on) || a.title.localeCompare(b.title));
}

/* ------------------------------------------------- Sources and source news */

/** Every document behind a collection: the ones saved, and the ones its records cite. */
export async function documentsOf(items: ItemView[], viewer: Viewer) {
  const cited = await citationsFor(items.filter((i) => i.type !== 'document').map((i) => ({ type: i.type, id: i.recordId })));
  const ids = [...new Set([...items.filter((i) => i.type === 'document').map((i) => i.recordId), ...cited.map((c) => c.document.id)])];
  if (!ids.length) return [];
  return db
    .select({ document: t.documents, source: { name: t.sources.name, organization: t.sources.organization } })
    .from(t.documents)
    .innerJoin(t.sources, eq(t.sources.id, t.documents.sourceId))
    .where(and(inArray(t.documents.id, ids), inArray(t.documents.state, statesFor(viewer))))
    .orderBy(asc(t.documents.title));
}

/** Changes found at the source after the collection was started. */
export async function sourceNews(documentIds: string[], since: Date) {
  if (!documentIds.length) return [];
  return db
    .select({ id: t.sourceChanges.id, at: t.sourceChanges.detectedAt, summary: t.sourceChanges.summary, title: t.documents.title, slug: t.documents.slug })
    .from(t.sourceChanges)
    .innerJoin(t.documents, eq(t.documents.id, t.sourceChanges.documentId))
    .where(
      and(
        inArray(t.sourceChanges.documentId, documentIds),
        sql`${t.sourceChanges.detectedAt} > ${since.toISOString()}`,
        inArray(t.documents.state, [...PUBLIC_STATES]),
      ),
    )
    .orderBy(desc(t.sourceChanges.detectedAt))
    .limit(20);
}

/** Removes an account and its private work. The audit log keeps what the person did as staff, by name. */
export async function deleteAccount(user: SessionUser) {
  if (user.role === 'super_admin') {
    const [n] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(t.users)
      .where(and(eq(t.users.role, 'super_admin'), eq(t.users.isActive, true)));
    if ((n?.n ?? 0) <= 1) throw new AppError(409, 'You are the only super administrator. Give that role to someone else first.');
  }
  const [signed] = await db.select({ id: t.reviewDecisions.id }).from(t.reviewDecisions).where(eq(t.reviewDecisions.reviewerId, user.id)).limit(1);
  await db.transaction(async (tx) => {
    await audit(actorOf(user), 'user.deleted', { type: 'user', id: user.id }, {}, tx);
    await tx.delete(t.collections).where(eq(t.collections.ownerId, user.id));
    await tx.delete(t.sessions).where(eq(t.sessions.userId, user.id));
    // Sign-offs must stay attributable, so a reviewer’s row is emptied instead of removed.
    if (signed)
      await tx
        .update(t.users)
        .set({ email: `deleted-${user.id}@invalid`, name: 'Former reviewer', passwordHash: 'removed', isActive: false })
        .where(eq(t.users.id, user.id));
    else await tx.delete(t.users).where(eq(t.users.id, user.id));
  });
}

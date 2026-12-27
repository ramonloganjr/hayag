import { and, asc, count, desc, eq, inArray, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { db, t } from '../db/client.ts';
import { can, type Role } from '../domain/roles.ts';
import type { RecordState } from '../domain/vocab.ts';
import { likeSafe, paged, paging } from './queries/page.ts';
import { audit } from './audit.ts';
import { actorOf, hashPassword, passwordProblem, type SessionUser } from './auth.ts';
import { AppError } from './errors.ts';
import type { EditableType } from './editor.ts';
import { snapshot, tableOf, type PublishableType } from './records.ts';

/* ------------------------------------------------- What needs attention */

/** The worker has no heartbeat of its own. Work that is well past its time means it is not running. */
export async function workerLate() {
  const limit = new Date(Date.now() - 10 * 60_000);
  const [j] = await db
    .select({ n: count() })
    .from(t.jobs)
    .where(and(eq(t.jobs.state, 'queued'), lt(t.jobs.runAfter, limit)));
  const [s] = await db
    .select({ n: count() })
    .from(t.schedules)
    .where(and(eq(t.schedules.isEnabled, true), lt(t.schedules.nextRunAt, limit)));
  return (j?.n ?? 0) + (s?.n ?? 0) > 0;
}

export async function attention() {
  const [review, requests, changes, matches, failed, broken, late] = await Promise.all([
    db.select({ type: t.reviewItems.recordType, n: count() }).from(t.reviewItems).where(eq(t.reviewItems.state, 'open')).groupBy(t.reviewItems.recordType),
    db
      .select({ kind: t.submissions.kind, n: count() })
      .from(t.submissions)
      .where(inArray(t.submissions.state, ['received', 'in_review']))
      .groupBy(t.submissions.kind),
    db.select({ n: count() }).from(t.sourceChanges).where(isNull(t.sourceChanges.acknowledgedAt)),
    db.select({ n: count() }).from(t.matchCandidates).where(eq(t.matchCandidates.state, 'open')),
    db
      .select({ n: count() })
      .from(t.jobs)
      .where(and(eq(t.jobs.state, 'failed'), sql`${t.jobs.finishedAt} > now() - interval '7 days'`)),
    db.select({ n: count() }).from(t.citations).where(eq(t.citations.quoteFound, false)),
    workerLate(),
  ]);
  return {
    review: review.sort((a, b) => b.n - a.n),
    reviewTotal: review.reduce((s, r) => s + r.n, 0),
    requests: requests.reduce((s, r) => s + r.n, 0),
    disputes: requests.find((r) => r.kind === 'dispute')?.n ?? 0,
    changes: changes[0]?.n ?? 0,
    matches: matches[0]?.n ?? 0,
    failedJobs: failed[0]?.n ?? 0,
    brokenQuotes: broken[0]?.n ?? 0,
    workerLate: late,
  };
}

/* ------------------------------------------------------- Finding records */

export async function listRecords(type: PublishableType, f: { q?: string | undefined; state?: RecordState | undefined; page?: number | undefined }) {
  const table = tableOf(type);
  const p = paging(f.page, 40);
  const where: (SQL | undefined)[] = [f.state ? eq(table.state, f.state) : undefined];
  if (f.q) {
    const like = `%${likeSafe(f.q)}%`;
    const people = sql`(select id from people where hayag_unaccent(full_name) ilike hayag_unaccent(${like}))`;
    where.push(
      type === 'person'
        ? sql`hayag_unaccent(${t.people.fullName}) ilike hayag_unaccent(${like})`
        : type === 'organization'
          ? sql`${t.organizations.name} ilike ${like}`
          : type === 'case'
            ? sql`${t.cases.title} ilike ${like}`
            : type === 'case_event'
              ? sql`${t.caseEvents.title} ilike ${like}`
              : type === 'document'
                ? sql`(${t.documents.title} ilike ${like} or ${t.documents.docketNo} ilike ${like})`
                : type === 'relationship'
                  ? sql`${t.relationships.statement} ilike ${like}`
                  : type === 'term'
                    ? sql`${t.terms.personId} in ${people}`
                    : type === 'citizenship'
                      ? sql`${t.citizenshipRecords.personId} in ${people}`
                      : sql`${t.disclosures.personId} in ${people}`,
    );
  }
  const cond = and(...where);
  const [rows, [n]] = await Promise.all([
    db
      .select({ id: table.id, state: table.state, verification: table.verification, updatedAt: table.updatedAt })
      .from(table)
      .where(cond)
      .orderBy(desc(table.updatedAt), asc(table.id))
      .limit(p.per)
      .offset(p.offset),
    db.select({ n: count() }).from(table).where(cond),
  ]);
  return paged(rows, n?.n ?? 0, p);
}

/** Events that belong to a case, for its edit screen. */
export const eventsOfCase = (caseId: string) =>
  db
    .select({
      id: t.caseEvents.id,
      title: t.caseEvents.title,
      occurredOn: t.caseEvents.occurredOn,
      precision: t.caseEvents.precision,
      state: t.caseEvents.state,
    })
    .from(t.caseEvents)
    .where(eq(t.caseEvents.caseId, caseId))
    .orderBy(asc(t.caseEvents.occurredOn));

/* ------------------------------------------------------- Merging people */

/** Moves everything from one entry to another when a person confirms that both are the same official. */
export async function mergePeople(candidateId: string, keep: 'left' | 'right', user: SessionUser) {
  if (!can(user.role, 'records.edit')) throw new AppError(403, 'Your role cannot merge records.');
  const [c] = await db.select().from(t.matchCandidates).where(eq(t.matchCandidates.id, candidateId));
  if (!c || c.state !== 'open') throw new AppError(409, 'This pair was already decided.');
  if (c.leftType !== 'person' || c.rightType !== 'person') throw new AppError(422, 'Only two officials can be merged.');
  const [keepId, dropId] = keep === 'left' ? [c.leftId, c.rightKey] : [c.rightKey, c.leftId];
  const both = await db
    .select()
    .from(t.people)
    .where(inArray(t.people.id, [keepId, dropId]));
  const kept = both.find((p) => p.id === keepId);
  const dropped = both.find((p) => p.id === dropId);
  if (!kept || !dropped) throw new AppError(404, 'One of these records no longer exists.');
  if (kept.wikidataId && dropped.wikidataId)
    throw new AppError(409, `Wikidata lists these as two people (${kept.wikidataId} and ${dropped.wikidataId}). They cannot be merged.`);
  const by = actorOf(user);
  try {
    await db.transaction(async (tx) => {
      await tx.update(t.terms).set({ personId: keepId }).where(eq(t.terms.personId, dropId));
      await tx.update(t.citizenshipRecords).set({ personId: keepId }).where(eq(t.citizenshipRecords.personId, dropId));
      await tx.update(t.disclosures).set({ personId: keepId }).where(eq(t.disclosures.personId, dropId));
      await tx.update(t.caseParties).set({ personId: keepId }).where(eq(t.caseParties.personId, dropId));
      await tx
        .update(t.relationships)
        .set({ subjectId: keepId })
        .where(and(eq(t.relationships.subjectType, 'person'), eq(t.relationships.subjectId, dropId)));
      await tx
        .update(t.relationships)
        .set({ objectId: keepId })
        .where(and(eq(t.relationships.objectType, 'person'), eq(t.relationships.objectId, dropId)));
      const wikidataId = kept.wikidataId ?? dropped.wikidataId;
      await tx.update(t.people).set({ state: 'withdrawn', wikidataId: null, updatedAt: new Date() }).where(eq(t.people.id, dropId));
      await tx
        .update(t.people)
        .set({
          wikidataId,
          wikipediaTitle: kept.wikipediaTitle ?? dropped.wikipediaTitle,
          aliases: [...new Set([...kept.aliases, dropped.fullName, ...dropped.aliases])].filter((a) => a !== kept.fullName),
          updatedAt: new Date(),
        })
        .where(eq(t.people.id, keepId));
      await snapshot('person', keepId, `Merged with the entry for ${dropped.fullName}`, by, tx);
      await snapshot('person', dropId, `Merged into the entry for ${kept.fullName}`, by, tx);
      await tx.update(t.matchCandidates).set({ state: 'confirmed', decidedBy: user.id, decidedAt: new Date() }).where(eq(t.matchCandidates.id, c.id));
      await audit(by, 'person.merged', { type: 'person', id: keepId }, { from: dropId, name: dropped.fullName }, tx);
    });
  } catch (e) {
    if ((e as { cause?: { code?: string } }).cause?.code === '23505')
      throw new AppError(409, 'Both entries hold the same term or filing. Withdraw one of the duplicates first, then merge.');
    throw e;
  }
}

export async function rejectMatch(candidateId: string, user: SessionUser) {
  if (!can(user.role, 'records.edit')) throw new AppError(403, 'Your role cannot decide this.');
  await db
    .update(t.matchCandidates)
    .set({ state: 'rejected', decidedBy: user.id, decidedAt: new Date() })
    .where(and(eq(t.matchCandidates.id, candidateId), eq(t.matchCandidates.state, 'open')));
  await audit(actorOf(user), 'match.rejected', { type: 'match', id: candidateId });
}

export async function acknowledgeChange(id: string, user: SessionUser) {
  await db
    .update(t.sourceChanges)
    .set({ acknowledgedBy: user.id, acknowledgedAt: new Date() })
    .where(and(eq(t.sourceChanges.id, id), isNull(t.sourceChanges.acknowledgedAt)));
  await audit(actorOf(user), 'source.change_read', { type: 'source_change', id });
}

/* ----------------------------------------------------------------- People */

export const listUsers = () =>
  db
    .select({
      id: t.users.id,
      name: t.users.name,
      email: t.users.email,
      role: t.users.role,
      isActive: t.users.isActive,
      lastLoginAt: t.users.lastLoginAt,
      createdAt: t.users.createdAt,
    })
    .from(t.users)
    .orderBy(desc(t.users.isActive), asc(t.users.role), asc(t.users.name))
    .limit(500);

export async function updateUser(id: string, by: SessionUser, change: { role?: Role; isActive?: boolean; password?: string }) {
  if (!can(by.role, 'users.manage')) throw new AppError(403, 'Your role cannot manage accounts.');
  if (id === by.id) throw new AppError(409, 'Change your own password on your account page. Someone else has to change your role.');
  const [user] = await db.select().from(t.users).where(eq(t.users.id, id));
  if (!user) throw new AppError(404, 'That account does not exist.');
  const losesAdmin = user.role === 'super_admin' && user.isActive && ((change.role && change.role !== 'super_admin') || change.isActive === false);
  if (losesAdmin) {
    const [n] = await db
      .select({ n: count() })
      .from(t.users)
      .where(and(eq(t.users.role, 'super_admin'), eq(t.users.isActive, true), ne(t.users.id, id)));
    if (!n?.n) throw new AppError(409, 'There has to be at least one active super administrator.');
  }
  const problem = change.password === undefined ? null : passwordProblem(change.password);
  if (problem) throw new AppError(422, problem, { password: problem });
  const passwordHash = change.password === undefined ? undefined : await hashPassword(change.password);
  await db.transaction(async (tx) => {
    await tx
      .update(t.users)
      .set({
        ...(change.role ? { role: change.role } : {}),
        ...(change.isActive === undefined ? {} : { isActive: change.isActive }),
        ...(passwordHash ? { passwordHash } : {}),
      })
      .where(eq(t.users.id, id));
    // A changed role, password or status takes effect at once, on every device.
    await tx.delete(t.sessions).where(eq(t.sessions.userId, id));
    await audit(
      actorOf(by),
      'user.changed',
      { type: 'user', id },
      { role: change.role, isActive: change.isActive, passwordReset: change.password !== undefined },
      tx,
    );
  });
}

/* -------------------------------------------------------------- Audit log */

type AuditFilter = { q?: string | undefined; action?: string | undefined };

function auditWhere(f: AuditFilter) {
  const like = f.q ? `%${likeSafe(f.q)}%` : null;
  return and(
    f.action ? eq(t.auditLog.action, f.action) : undefined,
    like
      ? or(sql`${t.auditLog.actorLabel} ilike ${like}`, sql`${t.auditLog.targetId} ilike ${like}`, sql`${t.auditLog.detail}::text ilike ${like}`)
      : undefined,
  );
}

const MAX_EXPORT = 100_000;

/** The newest entries that match, for a CSV file. */
export async function exportAudit(f: AuditFilter) {
  const rows = await db.select().from(t.auditLog).where(auditWhere(f)).orderBy(desc(t.auditLog.id)).limit(MAX_EXPORT);
  return rows.map((r) => ({
    id: r.id,
    at: r.at.toISOString(),
    actor: r.actorLabel,
    action: r.action,
    target_type: r.targetType,
    target_id: r.targetId,
    detail: JSON.stringify(r.detail),
    hash: r.hash,
  }));
}

export async function listAudit(f: AuditFilter & { page?: number | undefined; per?: number | undefined }) {
  const p = paging(f.page, f.per ?? 50);
  const where = auditWhere(f);
  const [rows, [n]] = await Promise.all([
    db.select().from(t.auditLog).where(where).orderBy(desc(t.auditLog.id)).limit(p.per).offset(p.offset),
    db.select({ n: count() }).from(t.auditLog).where(where),
  ]);
  return paged(rows, n?.n ?? 0, p);
}
export const auditActions = async () => (await db.selectDistinct({ a: t.auditLog.action }).from(t.auditLog).orderBy(asc(t.auditLog.action))).map((r) => r.a);

/** Recomputes the whole chain. Returns the first row that does not fit, or null. */
export async function verifyAudit(): Promise<number | null> {
  const [r] = await db.execute<{ broken_id: string }>(sql`select broken_id from hayag_audit_verify()`);
  return r ? Number(r.broken_id) : null;
}

const ACTION: Record<string, string> = {
  'auth.signed_in': 'Signed in',
  'auth.failed': 'Failed sign-in',
  'user.created': 'Created an account',
  'user.changed': 'Changed an account',
  'user.deleted': 'Deleted their account',
  'user.password_changed': 'Changed their password',
  'record.created': 'Added a record',
  'record.edited': 'Edited a record',
  'record.published': 'Published a record',
  'record.disputed': 'Marked a record as disputed',
  'record.withdrawn': 'Withdrew a record',
  'record.draft': 'Returned a record to draft',
  'record.pending_review': 'Sent a record for review',
  'review.opened': 'Opened a review',
  'review.signed': 'Signed a review step',
  'review.proposal_returned': 'Returned a proposed change',
  'review.proposal_rejected': 'Rejected a proposed change',
  'document.registered': 'Registered a document',
  'document.version_added': 'Stored a copy of a document',
  'document.edited': 'Edited a document entry',
  'dataset.received': 'Received a dataset file',
  'dataset.loaded': 'Loaded a dataset',
  'dataset.edited': 'Changed a dataset entry',
  'job.queued': 'Queued a job',
  'schedule.changed': 'Changed a schedule',
  'source.edited': 'Changed a source',
  'source.change_read': 'Read a source change',
  'submission.received': 'Received a request',
  'submission.in_review': 'Took up a request',
  'submission.accepted': 'Accepted a request',
  'submission.declined': 'Declined a request',
  'audit.exported': 'Exported the audit log',
  'person.merged': 'Merged two officials',
  'match.rejected': 'Kept two officials apart',
  'roster.synced': 'Updated a roster',
  'roster.imported': 'Added officials from a list',
  'research.loaded': 'Loaded research files',
};
export const actionName = (a: string) => ACTION[a] ?? a.replace(/[._]/g, ' ').replace(/^./, (c) => c.toUpperCase());

export const typeSlug = (type: EditableType | PublishableType) => type.replace('_', '-');

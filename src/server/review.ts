import { and, asc, count, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { db, t, type Conn } from '../db/client.ts';
import type { Proposal } from '../db/schema.ts';
import { can, REVIEW_STEP, stepsFor, type ReviewStep } from '../domain/roles.ts';
import { isPublic, PUBLIC_STATES, type RecordType } from '../domain/vocab.ts';
import { audit, type Actor } from './audit.ts';
import { actorOf, type SessionUser } from './auth.ts';
import { checkQuote, cite } from './citations.ts';
import { AppError } from './errors.ts';
import { isPublishable, readRecord, setState, submitForReview, tableOf, type PublishableType } from './records.ts';

export type Decision = 'pass' | 'return' | 'reject';

/** What must be true before anyone may sign a record off. */
export async function blockers(type: PublishableType, id: string, proposal: Proposal | null = null): Promise<string[]> {
  const out: string[] = [];
  const cites = proposal
    ? await Promise.all(proposal.citations.map(async (c) => ({ quote: c.quote, found: await checkQuote(c.documentId, c.quote) })))
    : await db
        .select({ quote: t.citations.quote, found: t.citations.quoteFound })
        .from(t.citations)
        .where(and(eq(t.citations.recordType, type), eq(t.citations.recordId, id)));
  if (type !== 'document' && type !== 'organization' && cites.length === 0) out.push('No source is cited. Add at least one before publishing.');
  if (cites.some((c) => c.quote && c.found === false)) out.push('A quoted passage was not found in the stored text of its source. Correct the quote.');
  if (type === 'citizenship') {
    const r = { ...(await readRecord('citizenship', id)), ...proposal?.values } as Record<string, unknown>;
    if (r['finding'] !== 'unresolved_claim' && !['court_ruling', 'official_record'].includes(String(r['evidence'])))
      out.push('A citizenship finding needs a court ruling or an official record. Record this as an unresolved claim instead.');
    if (r['finding'] === 'unresolved_claim' && r['evidence'] !== 'conflicting' && cites.length < 2)
      out.push('An unresolved claim needs at least two sources, including any that contradict it.');
  }
  // A public record must not point at something readers cannot open.
  const { people, orgs, cases } = await linked(type, id, proposal);
  const unready = <T extends typeof t.people | typeof t.organizations | typeof t.cases>(
    table: T,
    ids: Set<string>,
    states: ('draft' | 'withdrawn' | 'pending_review')[],
  ) => (ids.size ? and(inArray(table.id, [...ids]), inArray(table.state, states)) : sql`false`);
  for (const x of await db
    .select({ name: t.people.fullName })
    .from(t.people)
    .where(unready(t.people, people, ['draft', 'withdrawn'])))
    out.push(`The entry for ${x.name} is a draft or was withdrawn. Send it for review first.`);
  for (const x of await db
    .select({ name: t.organizations.name })
    .from(t.organizations)
    .where(unready(t.organizations, orgs, ['draft', 'withdrawn'])))
    out.push(`The entry for ${x.name} is a draft or was withdrawn. Send it for review first.`);
  for (const x of await db
    .select({ name: t.cases.title })
    .from(t.cases)
    .where(unready(t.cases, cases, ['draft', 'withdrawn', 'pending_review'])))
    out.push(`Publish the case “${x.name}” first.`);
  for (const d of await unpublishedSources(type, id, proposal))
    if (d.queued) out.push(`The source “${d.name}” has its own review. Approve it first.`);
    else if (d.state !== 'pending_review') out.push(`The source “${d.name}” is a draft or was withdrawn. Send it for review first.`);
  if (type === 'case') {
    // A case is reviewed together with the events that came with it.
    for (const e of await pendingEvents(id))
      if (e.cites === 0) out.push(`The event “${e.title}” has no source.`);
      else if (e.broken > 0) out.push(`A quote in the event “${e.title}” was not found in its source.`);
  }
  if (type === 'case_event') {
    const r = await readRecord('case_event', id);
    const parent = await readRecord('case', String(r['caseId']));
    if (parent.state !== 'published' && parent.state !== 'disputed') out.push('Publish the case first. Its events follow.');
  }
  return out;
}

export async function pendingEvents(caseId: string) {
  return db
    .select({
      id: t.caseEvents.id,
      title: t.caseEvents.title,
      cites: sql<number>`count(${t.citations.id})::int`,
      broken: sql<number>`(count(*) filter (where ${t.citations.quoteFound} = false))::int`,
    })
    .from(t.caseEvents)
    .leftJoin(t.citations, and(eq(t.citations.recordType, 'case_event'), eq(t.citations.recordId, t.caseEvents.id)))
    .where(and(eq(t.caseEvents.caseId, caseId), eq(t.caseEvents.state, 'pending_review')))
    .groupBy(t.caseEvents.id, t.caseEvents.title);
}

/** The other records that a record names. */
async function linked(type: PublishableType, id: string, proposal: Proposal | null) {
  const people = new Set<string>();
  const orgs = new Set<string>();
  const cases = new Set<string>();
  const record = async () => ({ ...(await readRecord(type, id)), ...proposal?.values }) as Record<string, unknown>;
  if (type === 'case') {
    const rows = proposal?.parties
      ? proposal.parties.map((x) => ({ p: x.personId, o: x.organizationId }))
      : await db.select({ p: t.caseParties.personId, o: t.caseParties.organizationId }).from(t.caseParties).where(eq(t.caseParties.caseId, id));
    for (const r of rows) {
      if (r.p) people.add(r.p);
      if (r.o) orgs.add(r.o);
    }
  } else if (type === 'relationship') {
    const r = await record();
    for (const side of ['subject', 'object']) {
      const kind = r[`${side}Type`];
      (kind === 'person' ? people : kind === 'case' ? cases : orgs).add(String(r[`${side}Id`]));
    }
  } else if (type === 'citizenship' || type === 'disclosure' || type === 'term') {
    people.add(String((await record())['personId']));
  }
  return { people, orgs, cases };
}

/** Unpublished documents that a record cites, or that the events of a case cite. */
async function unpublishedSources(type: PublishableType, id: string, proposal: Proposal | null) {
  const owners = type === 'case' ? [id, ...(await pendingEvents(id)).map((e) => e.id)] : [id];
  const cited = await db.select({ id: t.citations.documentId }).from(t.citations).where(inArray(t.citations.recordId, owners));
  const ids = [...new Set([...cited, ...(proposal?.citations ?? []).map((c) => ({ id: c.documentId }))].map((c) => c.id))];
  if (!ids.length) return [];
  return db
    .select({
      id: t.documents.id,
      name: t.documents.title,
      summary: t.documents.summary,
      state: t.documents.state,
      queued: sql<boolean>`exists (select 1 from review_items r where r.record_id = documents.id and r.state = 'open')`,
    })
    .from(t.documents)
    .where(and(inArray(t.documents.id, ids), notInArray(t.documents.state, [...PUBLIC_STATES])));
}

/**
 * People, organizations and news reports that a record introduces. They stay
 * private until the first record that needs them is approved, then publish with it.
 */
export async function introduced(type: PublishableType, id: string, proposal: Proposal | null = null) {
  const { people, orgs } = await linked(type, id, proposal);
  const pending = <T extends typeof t.people | typeof t.organizations>(table: T, ids: Set<string>) =>
    ids.size ? and(inArray(table.id, [...ids]), eq(table.state, 'pending_review')) : sql`false`;
  const p = await db.select({ id: t.people.id, name: t.people.fullName }).from(t.people).where(pending(t.people, people));
  const o = await db.select({ id: t.organizations.id, name: t.organizations.name }).from(t.organizations).where(pending(t.organizations, orgs));
  const terms = p.length
    ? await db
        .select({ id: t.terms.id })
        .from(t.terms)
        .where(
          and(
            inArray(
              t.terms.personId,
              p.map((x) => x.id),
            ),
            eq(t.terms.state, 'pending_review'),
          ),
        )
    : [];
  const documents = (await unpublishedSources(type, id, proposal)).filter((d) => d.state === 'pending_review' && !d.queued);
  return { people: p, organizations: o, terms, documents };
}

export async function progress(itemId: string, conn: Conn = db) {
  const [item] = await conn.select().from(t.reviewItems).where(eq(t.reviewItems.id, itemId)).limit(1);
  if (!item) throw new AppError(404, 'That review does not exist.');
  const decisions = await conn
    .select({
      step: t.reviewDecisions.step,
      decision: t.reviewDecisions.decision,
      note: t.reviewDecisions.note,
      decidedAt: t.reviewDecisions.decidedAt,
      reviewerId: t.reviewDecisions.reviewerId,
      reviewer: t.users.name,
    })
    .from(t.reviewDecisions)
    .innerJoin(t.users, eq(t.users.id, t.reviewDecisions.reviewerId))
    .where(eq(t.reviewDecisions.itemId, itemId))
    .orderBy(asc(t.reviewDecisions.decidedAt));
  const passed = new Set(decisions.filter((d) => d.decision === 'pass').map((d) => d.step));
  const required = stepsFor(item.isSensitive);
  return { item, decisions, required, remaining: required.filter((s) => !passed.has(s)) };
}

/** Holds the review until the transaction ends, so two people deciding at once cannot miss each other's sign-off. */
async function lock(itemId: string, tx: Conn) {
  await tx.execute(sql`select 1 from review_items where id = ${itemId} for update`);
  const now = await progress(itemId, tx);
  if (now.item.state !== 'open') throw new AppError(409, 'This review is already closed.');
  return now;
}

/**
 * Records one or more sign-offs. Each step needs its own attestation and
 * permission. The record publishes when the last required step passes.
 */
export async function decide(itemId: string, user: SessionUser, input: { decision: Decision; steps: ReviewStep[]; note: string }) {
  const { item, required, remaining } = await progress(itemId);
  if (item.state !== 'open') throw new AppError(409, 'This review is already closed.');
  if (!isPublishable(item.recordType)) throw new AppError(422, 'This record type cannot be reviewed.');
  const type = item.recordType;
  const by = actorOf(user);
  const note = input.note.trim();

  if (input.decision !== 'pass') {
    if (note.length < 10) throw new AppError(422, 'Say what needs to change, in at least 10 characters.', { note: 'Required.' });
    const step = required.find((s) => can(user.role, REVIEW_STEP[s].permission));
    if (!step) throw new AppError(403, 'Your role cannot review this record.');
    return db.transaction(async (tx) => {
      await lock(itemId, tx);
      await tx.insert(t.reviewDecisions).values({ itemId, step, decision: input.decision, reviewerId: user.id, note });
      await tx
        .update(t.reviewItems)
        .set({ state: input.decision === 'return' ? 'returned' : 'rejected', closedAt: new Date() })
        .where(eq(t.reviewItems.id, itemId));
      if (item.proposal) {
        // The published record was never changed, so it stays as it is.
        await audit(by, `review.proposal_${input.decision === 'return' ? 'returned' : 'rejected'}`, { type, id: item.recordId }, { note }, tx);
        const { state } = await readRecord(type, item.recordId, tx);
        if (state === 'disputed') await submitForReview(type, item.recordId, 'The dispute is still open', by, tx);
        return { published: false };
      }
      await setState(
        type,
        item.recordId,
        input.decision === 'return' ? { state: 'draft', verification: 'awaiting_review' } : { state: 'withdrawn', verification: 'awaiting_review' },
        `${input.decision === 'return' ? 'Returned' : 'Rejected'}: ${note}`,
        by,
        tx,
      );
      return { published: false };
    });
  }

  const steps = [...new Set(input.steps)].filter((s) => remaining.includes(s));
  if (steps.length === 0) throw new AppError(422, 'Tick at least one sign-off that is still needed.');
  for (const s of steps)
    if (!can(user.role, REVIEW_STEP[s].permission)) throw new AppError(403, `Your role cannot give the ${REVIEW_STEP[s].label.toLowerCase()}.`);
  // Only a super administrator may approve their own submission, and the public history says so.
  if (steps.includes('editorial_approval') && item.submittedBy === user.id && user.role !== 'super_admin')
    throw new AppError(403, 'Someone else has to approve a record you submitted.');

  const problems = await blockers(type, item.recordId, item.proposal);
  if (problems.length) throw new AppError(422, problems.join(' '));

  const events = type === 'case' ? await pendingEvents(item.recordId) : [];
  const extra = await introduced(type, item.recordId, item.proposal);
  return db.transaction(async (tx) => {
    const stillNeeded = (await lock(itemId, tx)).remaining;
    if (steps.some((s) => !stillNeeded.includes(s))) throw new AppError(409, 'Someone else just gave that sign-off. Reload the page.');
    for (const step of steps) await tx.insert(t.reviewDecisions).values({ itemId, step, decision: 'pass', reviewerId: user.id, note: note || null });
    await audit(by, 'review.signed', { type, id: item.recordId }, { steps }, tx);
    const published = stillNeeded.every((s) => steps.includes(s));
    if (published) {
      await tx.update(t.reviewItems).set({ state: 'approved', closedAt: new Date() }).where(eq(t.reviewItems.id, itemId));
      if (item.proposal) await applyProposal(type, item.recordId, item.proposal, tx);
      await setState(
        type,
        item.recordId,
        { state: 'published', verification: 'human_verified', verified: true },
        item.proposal ? `Changed after review: ${item.reason}` : 'Approved and published after review',
        by,
        tx,
      );
      const together: [PublishableType, string][] = [
        ...events.map((e): [PublishableType, string] => ['case_event', e.id]),
        ...extra.people.map((p): [PublishableType, string] => ['person', p.id]),
        ...extra.terms.map((x): [PublishableType, string] => ['term', x.id]),
        ...extra.organizations.map((o): [PublishableType, string] => ['organization', o.id]),
        ...extra.documents.map((d): [PublishableType, string] => ['document', d.id]),
      ];
      for (const [kind, recordId] of together)
        await setState(
          kind,
          recordId,
          { state: 'published', verification: 'human_verified', verified: true },
          'Approved together with the record that names it',
          by,
          tx,
        );
    }
    return { published };
  });
}

/** Writes a record’s own fields, its sources and, for a case, its parties. */
export async function applyProposal(type: PublishableType, id: string, p: Proposal, conn: Conn) {
  const table = tableOf(type);
  if (Object.keys(p.values).length)
    await conn
      .update(table)
      .set({ ...(p.values as Partial<typeof t.people.$inferInsert>), updatedAt: new Date() })
      .where(eq(table.id, id));
  await conn.delete(t.citations).where(and(eq(t.citations.recordType, type), eq(t.citations.recordId, id)));
  await cite(type, id, p.citations, conn);
  if (type === 'case' && p.parties) {
    await conn.delete(t.caseParties).where(eq(t.caseParties.caseId, id));
    if (p.parties.length) await conn.insert(t.caseParties).values(p.parties.map((x) => ({ ...x, caseId: id }) as typeof t.caseParties.$inferInsert));
  }
}

/** Reopens review for a published record, for example after a dispute. */
export async function reopen(type: PublishableType, id: string, reason: string, user: SessionUser) {
  await db.transaction(async (tx) => {
    await setState(type, id, { state: 'disputed', verification: 'disputed' }, reason, actorOf(user), tx);
    await submitForReview(type, id, reason, actorOf(user), tx);
  });
}

/** The public account of who checked a record and when. Reviewer names are not shown publicly. */
export async function publicReviewHistory(refs: { type: RecordType; id: string }[]) {
  if (refs.length === 0) return new Map<string, { steps: number; reviewers: number; lastAt: Date }>();
  const rows = await db
    .select({
      id: t.reviewItems.recordId,
      steps: count(t.reviewDecisions.id),
      reviewers: sql<number>`count(distinct ${t.reviewDecisions.reviewerId})::int`,
      lastAt: sql<string>`max(${t.reviewDecisions.decidedAt})`,
    })
    .from(t.reviewItems)
    .innerJoin(t.reviewDecisions, eq(t.reviewDecisions.itemId, t.reviewItems.id))
    .where(
      and(
        eq(t.reviewItems.state, 'approved'),
        inArray(
          t.reviewItems.recordId,
          refs.map((r) => r.id),
        ),
      ),
    )
    .groupBy(t.reviewItems.recordId);
  return new Map(rows.map((r) => [r.id, { steps: r.steps, reviewers: r.reviewers, lastAt: new Date(r.lastAt) }]));
}

export async function queue(filter: { type?: RecordType | undefined; state?: 'open' | 'approved' | 'returned' | 'rejected' }) {
  return db
    .select()
    .from(t.reviewItems)
    .where(and(eq(t.reviewItems.state, filter.state ?? 'open'), filter.type ? eq(t.reviewItems.recordType, filter.type) : undefined))
    .orderBy(desc(t.reviewItems.isSensitive), asc(t.reviewItems.openedAt))
    .limit(300);
}

/** Types whose records may be signed off as a batch, because one source lists many of them. */
export const BATCHABLE: ReadonlySet<RecordType> = new Set(['disclosure', 'person', 'term', 'organization', 'document']);

/** Signs several records with the same attestation. Records with problems are skipped and reported. */
export async function decideMany(itemIds: string[], user: SessionUser, steps: ReviewStep[], note: string) {
  const result = { signed: 0, published: 0, skipped: [] as string[] };
  for (const itemId of itemIds.slice(0, 100)) {
    const { item, remaining } = await progress(itemId);
    if (!BATCHABLE.has(item.recordType)) {
      result.skipped.push('This type of record has to be reviewed one at a time.');
      continue;
    }
    try {
      const r = await decide(itemId, user, { decision: 'pass', steps: steps.filter((s) => remaining.includes(s)), note });
      result.signed++;
      if (r.published) result.published++;
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      result.skipped.push(e.message);
    }
  }
  return result;
}

/** Which steps each review has passed, for the queue. */
export async function passedSteps(itemIds: string[]) {
  const out = new Map<string, Set<ReviewStep>>();
  if (!itemIds.length) return out;
  const rows = await db
    .select({ id: t.reviewDecisions.itemId, step: t.reviewDecisions.step })
    .from(t.reviewDecisions)
    .where(and(inArray(t.reviewDecisions.itemId, itemIds), eq(t.reviewDecisions.decision, 'pass')));
  for (const r of rows) out.set(r.id, (out.get(r.id) ?? new Set()).add(r.step));
  return out;
}

/** Takes a published record off the public site. The record and its history stay. */
export async function withdraw(type: PublishableType, id: string, reason: string, user: SessionUser) {
  if (!can(user.role, 'review.editorial')) throw new AppError(403, 'Your role cannot withdraw records.');
  if (reason.trim().length < 10) throw new AppError(422, 'Say why, in at least 10 characters.', { withdrawReason: 'Required.' });
  await db.transaction(async (tx) => {
    await tx
      .update(t.reviewItems)
      .set({ state: 'rejected', closedAt: new Date() })
      .where(and(eq(t.reviewItems.recordType, type), eq(t.reviewItems.recordId, id), eq(t.reviewItems.state, 'open')));
    await setState(type, id, { state: 'withdrawn', verification: 'superseded' }, `Withdrawn: ${reason.trim()}`, actorOf(user), tx);
    await hideOrphanedNews(type, id, actorOf(user), tx);
  });
}

/** News reports go private again when the last public record that cited them is withdrawn. */
async function hideOrphanedNews(type: PublishableType, id: string, by: Actor, tx: Conn) {
  const owners =
    type === 'case' ? [id, ...(await tx.select({ id: t.caseEvents.id }).from(t.caseEvents).where(eq(t.caseEvents.caseId, id))).map((e) => e.id)] : [id];
  const news = await tx
    .selectDistinct({ id: t.documents.id })
    .from(t.citations)
    .innerJoin(t.documents, eq(t.documents.id, t.citations.documentId))
    .where(and(inArray(t.citations.recordId, owners), eq(t.documents.kind, 'news'), inArray(t.documents.state, [...PUBLIC_STATES])));
  for (const d of news) {
    const others = await tx
      .select({ type: t.citations.recordType, id: t.citations.recordId })
      .from(t.citations)
      .where(and(eq(t.citations.documentId, d.id), notInArray(t.citations.recordId, owners)));
    let stillPublic = false;
    for (const o of others) if (isPublishable(o.type) && isPublic((await readRecord(o.type, o.id, tx)).state)) stillPublic = true;
    if (!stillPublic)
      await setState('document', d.id, { state: 'pending_review', verification: 'awaiting_review' }, 'Hidden because no public record cites it', by, tx);
  }
}

import { and, asc, eq, inArray, isNotNull, lt, lte, or, sql } from 'drizzle-orm';
import { db, t } from '../../db/client.ts';
import { audit, SYSTEM, type Actor } from '../audit.ts';
import { recheckQuotes } from '../citations.ts';
import { AppError } from '../errors.ts';
import { processVersion, pull } from './datasets.ts';
import { refresh, retrieve } from './documents.ts';
import { addOfficials, Mapping } from './officials.ts';
import { ROSTERS, syncRoster } from './rosters.ts';
import { checkSource } from './sources.ts';

/**
 * Background work lives in PostgreSQL. Workers claim jobs with SKIP LOCKED, so
 * several can run at once and none is run twice.
 *
 * No job here publishes a finding about a person. Jobs refresh reference data,
 * and anything sensitive goes to the review queue.
 */
type Result = Record<string, unknown>;
type JobKind = { label: string; run: (payload: Record<string, unknown>, by: Actor) => Promise<Result> };

const text = (payload: Record<string, unknown>, key: string) => {
  const v = payload[key];
  if (typeof v !== 'string' || !v) throw new AppError(422, `This job needs ${key}.`);
  return v;
};

export const JOB_KINDS = {
  'sources.check': {
    label: 'Check that sources answer',
    run: async () => {
      const rows = await db.select({ id: t.sources.id }).from(t.sources).where(eq(t.sources.isEnabled, true));
      const tally: Record<string, number> = {};
      for (const s of rows) {
        const { outcome } = await checkSource(s.id);
        tally[outcome] = (tally[outcome] ?? 0) + 1;
      }
      return tally;
    },
  },
  'rosters.sync': {
    label: 'Update rosters of sitting officials',
    run: async (payload, by) => {
      const keys = typeof payload['key'] === 'string' ? [payload['key']] : Object.keys(ROSTERS);
      const out: Result = {};
      // One roster that cannot be read must not hold back the others.
      const failed: string[] = [];
      for (const key of keys)
        try {
          out[key] = await syncRoster(key, by);
        } catch (e) {
          failed.push(`${key}: ${e instanceof Error ? e.message : String(e)}`);
        }
      if (failed.length === keys.length) throw new Error(failed.join(' '));
      return failed.length ? { ...out, failed } : out;
    },
  },
  'documents.refresh': {
    label: 'Re-read laws and decisions for changes',
    run: async (_payload, by) => {
      const docs = await db
        .select({ id: t.documents.id, slug: t.documents.slug })
        .from(t.documents)
        .where(and(eq(t.documents.rights, 'public_domain'), inArray(t.documents.kind, ['decision', 'statute', 'constitution', 'issuance'])));
      let changed = 0;
      const failed: string[] = [];
      for (const d of docs) {
        try {
          if ((await refresh(d.id, by)).changed) changed++;
        } catch {
          failed.push(d.slug);
        }
      }
      return { read: docs.length - failed.length, changed, failed };
    },
  },
  'document.retrieve': { label: 'Retrieve one document', run: (payload, by) => retrieve(text(payload, 'documentId'), by) },
  'dataset.pull': {
    label: 'Download and load a dataset',
    run: async (payload, by) => {
      const { versionId, isNew } = await pull(text(payload, 'datasetId'), by);
      return isNew ? { isNew, ...(await processVersion(versionId, by)) } : { isNew };
    },
  },
  'dataset.process': { label: 'Load an uploaded dataset file', run: (payload, by) => processVersion(text(payload, 'versionId'), by) },
  'officials.import': {
    label: 'Add officials from an uploaded list',
    run: (payload, by) => addOfficials(text(payload, 'versionId'), Mapping.parse(payload['mapping']), by),
  },
  'privacy.cleanup': {
    label: 'Delete personal details that are past their time',
    run: async () => {
      // These periods are promised in the privacy notice and the retention policy.
      const contacts = await db
        .update(t.submissions)
        .set({ contactName: null, contactEmail: null })
        .where(
          and(
            lt(t.submissions.handledAt, sql`now() - interval '1 year'`),
            inArray(t.submissions.state, ['accepted', 'declined']),
            or(isNotNull(t.submissions.contactName), isNotNull(t.submissions.contactEmail)),
          ),
        )
        .returning({ id: t.submissions.id });
      const sessions = await db
        .delete(t.sessions)
        .where(lt(t.sessions.expiresAt, sql`now()`))
        .returning({ u: t.sessions.userId });
      const counts = await db
        .delete(t.rateLimits)
        .where(lt(t.rateLimits.windowStart, sql`now() - interval '1 day'`))
        .returning({ k: t.rateLimits.key });
      return { contactsRemoved: contacts.length, sessionsRemoved: sessions.length, countsRemoved: counts.length };
    },
  },
  'quotes.recheck': { label: 'Re-check quotes against stored documents', run: () => recheckQuotes() },
} satisfies Record<string, JobKind>;
export type JobName = keyof typeof JOB_KINDS;
export const isJobName = (s: string): s is JobName => Object.hasOwn(JOB_KINDS, s);

/** Queues a job. An identical one that is still waiting is reused. */
export async function enqueue(kind: JobName, payload: Record<string, unknown> = {}, by: Actor = SYSTEM) {
  const [waiting] = await db
    .select({ id: t.jobs.id })
    .from(t.jobs)
    .where(and(eq(t.jobs.kind, kind), eq(t.jobs.state, 'queued'), eq(t.jobs.payload, payload)));
  if (waiting) return waiting.id;
  const [row] = await db.insert(t.jobs).values({ kind, payload, createdBy: by.id }).returning({ id: t.jobs.id });
  await audit(by, 'job.queued', { type: 'job', id: row!.id }, { kind });
  return row!.id;
}

const STALE_MINUTES = 45;

async function claim(worker: string) {
  const [job] = await db.execute<{
    id: string;
    kind: string;
    payload: Record<string, unknown>;
    attempts: number;
    max_attempts: number;
    created_by: string | null;
  }>(sql`
    UPDATE jobs SET state = 'running', locked_at = now(), locked_by = ${worker}, attempts = attempts + 1
    WHERE id = (
      SELECT id FROM jobs
      WHERE (state = 'queued' AND run_after <= now())
         OR (state = 'running' AND locked_at < now() - make_interval(mins => ${STALE_MINUTES}))
      ORDER BY run_after FOR UPDATE SKIP LOCKED LIMIT 1
    ) RETURNING id, kind, payload, attempts, max_attempts, created_by`);
  return job ?? null;
}

/** Work that a person asked for is recorded under their name, also when it runs later. */
async function askedBy(id: string | null): Promise<Actor> {
  const [u] = id ? await db.select({ id: t.users.id, label: t.users.name, role: t.users.role }).from(t.users).where(eq(t.users.id, id)) : [];
  return u ?? SYSTEM;
}

/** Runs one waiting job. Returns false when there was nothing to do. */
export async function runNext(worker: string): Promise<boolean> {
  const job = await claim(worker);
  if (!job) return false;
  try {
    if (!isJobName(job.kind)) throw new AppError(422, `Unknown job ${job.kind}.`);
    const result = await JOB_KINDS[job.kind].run(job.payload, await askedBy(job.created_by));
    await db.update(t.jobs).set({ state: 'succeeded', result, lastError: null, finishedAt: new Date() }).where(eq(t.jobs.id, job.id));
  } catch (e) {
    const message = (e instanceof Error ? e.message : String(e)).slice(0, 1000);
    // An AppError states a condition that will not fix itself by trying again.
    const giveUp = e instanceof AppError || job.attempts >= job.max_attempts;
    await db
      .update(t.jobs)
      .set(
        giveUp
          ? { state: 'failed', lastError: message, finishedAt: new Date() }
          : { state: 'queued', lastError: message, runAfter: new Date(Date.now() + 60_000 * 4 ** job.attempts) },
      )
      .where(eq(t.jobs.id, job.id));
  }
  return true;
}

/** Queues every schedule that has come due. */
export async function tick(now = new Date()) {
  const due = await db
    .select()
    .from(t.schedules)
    .where(and(eq(t.schedules.isEnabled, true), lte(t.schedules.nextRunAt, now)))
    .orderBy(asc(t.schedules.nextRunAt));
  for (const s of due) {
    // Claim the slot first. A second worker finds it no longer due, so a run is queued once.
    const claimed = await db
      .update(t.schedules)
      .set({ lastRunAt: now, nextRunAt: new Date(now.getTime() + s.everyHours * 3_600_000) })
      .where(and(eq(t.schedules.id, s.id), lte(t.schedules.nextRunAt, now)))
      .returning({ id: t.schedules.id });
    if (claimed.length && isJobName(s.kind)) await enqueue(s.kind, s.payload);
  }
  return due.length;
}

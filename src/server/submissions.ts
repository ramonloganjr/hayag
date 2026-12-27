import { randomInt } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db, t } from '../db/client.ts';
import { can } from '../domain/roles.ts';
import type { RecordType, SubmissionKind, SubmissionState } from '../domain/vocab.ts';
import { audit } from './audit.ts';
import { actorOf, type SessionUser } from './auth.ts';
import { AppError } from './errors.ts';
import { labelFor } from './queries/labels.ts';
import { readRecord } from './records.ts';
import { reopen } from './review.ts';
import type { Viewer } from './viewer.ts';

// Letters and digits that are not confused with each other when read aloud or copied by hand.
const ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const newCode = () => Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')).join('-');
export const cleanCode = (s: string) => {
  const raw = s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return raw.length === 12 ? raw.match(/.{4}/g)!.join('-') : null;
};

export type SubmissionInput = {
  kind: SubmissionKind;
  recordType?: RecordType | undefined;
  recordId?: string | undefined;
  /** Contracts are named by number, because their row ids change with each load. */
  contractNo?: string | undefined;
  message: string;
  evidenceUrl?: string | undefined;
  contactName?: string | undefined;
  contactEmail?: string | undefined;
};

export async function submit(input: SubmissionInput, viewer: Viewer) {
  let label: string | null = null;
  if (input.contractNo) label = `Contract ${input.contractNo}`;
  else if (input.recordType && input.recordId) {
    label = (await labelFor({ type: input.recordType, id: input.recordId }, viewer))?.label ?? null;
    if (!label) throw new AppError(422, 'That record is not public. Describe it in your message instead.');
  }
  const [row] = await db
    .insert(t.submissions)
    .values({
      trackingCode: newCode(),
      kind: input.kind,
      recordType: label ? (input.contractNo ? 'contract' : input.recordType!) : null,
      recordId: input.contractNo ? null : (input.recordId ?? null),
      recordLabel: label,
      message: input.message,
      evidenceUrl: input.evidenceUrl ?? null,
      contactName: input.contactName ?? null,
      contactEmail: input.contactEmail ?? null,
    })
    .returning({ id: t.submissions.id, code: t.submissions.trackingCode });
  await audit({ id: null, label: 'Public form', role: null }, 'submission.received', { type: 'submission', id: row!.id }, { kind: input.kind });
  return row!.code;
}

/** What the sender may see: the state and our answer, never who handled it. */
export async function track(code: string) {
  const [row] = await db
    .select({
      kind: t.submissions.kind,
      recordLabel: t.submissions.recordLabel,
      state: t.submissions.state,
      response: t.submissions.response,
      createdAt: t.submissions.createdAt,
      handledAt: t.submissions.handledAt,
    })
    .from(t.submissions)
    .where(eq(t.submissions.trackingCode, code));
  return row ?? null;
}

export const listSubmissions = (states: SubmissionState[]) =>
  db
    .select({ submission: t.submissions, handler: t.users.name })
    .from(t.submissions)
    .leftJoin(t.users, eq(t.users.id, t.submissions.handledBy))
    .where(inArray(t.submissions.state, states))
    .orderBy(sql`(${t.submissions.kind} = 'dispute') desc`, desc(t.submissions.createdAt))
    .limit(200);

export async function handle(id: string, user: SessionUser, input: { state: SubmissionState; response: string }) {
  if (!can(user.role, 'submissions.handle')) throw new AppError(403, 'Your role cannot answer requests.');
  const done = input.state === 'accepted' || input.state === 'declined';
  if (done && input.response.trim().length < 10)
    throw new AppError(422, 'Explain the decision to the sender, in at least 10 characters.', { response: 'Required.' });
  const [row] = await db.select().from(t.submissions).where(eq(t.submissions.id, id));
  if (!row) throw new AppError(404, 'That request does not exist.');
  await db
    .update(t.submissions)
    .set({ state: input.state, response: input.response.trim() || null, handledBy: user.id, handledAt: new Date() })
    .where(eq(t.submissions.id, id));
  await audit(actorOf(user), `submission.${input.state}`, { type: 'submission', id });
}

/** Marks the record as disputed on the public page and sends it back for review. */
export async function markDisputed(id: string, user: SessionUser) {
  if (!can(user.role, 'submissions.handle')) throw new AppError(403, 'Your role cannot answer requests.');
  const [row] = await db
    .select()
    .from(t.submissions)
    .where(and(eq(t.submissions.id, id)));
  const type = row?.recordType;
  if (!row?.recordId || !type || type === 'dataset' || type === 'contract')
    throw new AppError(422, 'This request is not tied to a record that can be marked as disputed.');
  const record = await readRecord(type, row.recordId);
  if (record.state !== 'published') throw new AppError(409, 'Only a published record can be marked as disputed.');
  await reopen(type, row.recordId, 'A reader disputed this record', user);
  await db.update(t.submissions).set({ state: 'in_review', handledBy: user.id, handledAt: new Date() }).where(eq(t.submissions.id, id));
}

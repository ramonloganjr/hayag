import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { db, t, type Conn } from '../db/client.ts';
import { isPublic, SENSITIVE_TYPES, type RecordState, type RecordType, type Verification } from '../domain/vocab.ts';
import type { Proposal } from '../db/schema.ts';
import { audit, type Actor } from './audit.ts';
import { AppError } from './errors.ts';

/**
 * Every publishable record type and the table behind it. State changes go
 * through this module so that each one leaves a version and an audit entry.
 */
const TABLES = {
  person: t.people,
  term: t.terms,
  citizenship: t.citizenshipRecords,
  disclosure: t.disclosures,
  case: t.cases,
  case_event: t.caseEvents,
  relationship: t.relationships,
  organization: t.organizations,
  document: t.documents,
} as const;
export type PublishableType = keyof typeof TABLES;
export const tableOf = (type: PublishableType) => TABLES[type] as typeof t.people;
export const isPublishable = (type: RecordType): type is PublishableType => type in TABLES;

type AnyRecord = Record<string, unknown> & { id: string; state: RecordState; verification: Verification };

export async function readRecord(type: PublishableType, id: string, conn: Conn = db): Promise<AnyRecord> {
  const table = tableOf(type);
  const [row] = await conn
    .select()
    .from(table as PgTable)
    .where(eq(table.id, id))
    .limit(1);
  if (!row) throw new AppError(404, 'That record does not exist.');
  const { search: _search, ...rest } = row as Record<string, unknown>;
  return rest as AnyRecord;
}

async function nextVersion(type: RecordType, id: string, conn: Conn) {
  const [row] = await conn
    .select({ v: sql<number>`coalesce(max(${t.recordVersions.version}), 0)::int` })
    .from(t.recordVersions)
    .where(and(eq(t.recordVersions.recordType, type), eq(t.recordVersions.recordId, id)));
  return (row?.v ?? 0) + 1;
}

/** Stores the record exactly as it is now, with its citations. */
export async function snapshot(type: PublishableType, id: string, changeNote: string, by: Actor, conn: Conn = db) {
  const record = await readRecord(type, id, conn);
  const cites = await conn
    .select({
      documentId: t.citations.documentId,
      support: t.citations.support,
      locator: t.citations.locator,
      quote: t.citations.quote,
    })
    .from(t.citations)
    .where(and(eq(t.citations.recordType, type), eq(t.citations.recordId, id)));
  const version = await nextVersion(type, id, conn);
  await conn.insert(t.recordVersions).values({
    recordType: type,
    recordId: id,
    version,
    snapshot: { ...record, citations: cites },
    changeNote,
    changedBy: by.id,
  });
  return version;
}

export async function setState(
  type: PublishableType,
  id: string,
  next: { state: RecordState; verification: Verification; verified?: boolean },
  changeNote: string,
  by: Actor,
  conn: Conn = db,
) {
  const table = tableOf(type);
  await conn
    .update(table)
    .set({
      state: next.state,
      verification: next.verification,
      updatedAt: new Date(),
      ...(next.verified ? { lastVerifiedAt: new Date() } : {}),
    })
    .where(eq(table.id, id));
  await snapshot(type, id, changeNote, by, conn);
  await audit(by, `record.${next.state}`, { type, id }, { note: changeNote }, conn);
}

export async function history(type: RecordType, id: string) {
  return db
    .select({
      version: t.recordVersions.version,
      snapshot: t.recordVersions.snapshot,
      changeNote: t.recordVersions.changeNote,
      createdAt: t.recordVersions.createdAt,
      by: t.users.name,
    })
    .from(t.recordVersions)
    .leftJoin(t.users, eq(t.users.id, t.recordVersions.changedBy))
    .where(and(eq(t.recordVersions.recordType, type), eq(t.recordVersions.recordId, id)))
    .orderBy(desc(t.recordVersions.version));
}

/** Puts a record in the review queue unless it is already there. */
export async function submitForReview(type: PublishableType, id: string, reason: string, by: Actor, conn: Conn = db, proposal: Proposal | null = null) {
  const [item] = await conn
    .insert(t.reviewItems)
    .values({
      recordType: type,
      recordId: id,
      isSensitive: SENSITIVE_TYPES.has(type),
      reason,
      proposal,
      submittedBy: by.id,
    })
    .onConflictDoNothing()
    .returning({ id: t.reviewItems.id });
  if (item) await audit(by, 'review.opened', { type, id }, { reason }, conn);
  return item?.id ?? null;
}

type VersionRow = Awaited<ReturnType<typeof history>>[number];
const wasPublic = (v: VersionRow) => isPublic(v.snapshot['state']);

/** Readers see the versions that were public, from the first one on. Drafts stay internal. */
export async function visibleHistory(type: RecordType, id: string, preview: boolean) {
  const all = await history(type, id);
  return preview ? all : all.filter(wasPublic);
}

const FIELD: Record<string, string> = {
  fullName: 'Name',
  sortName: 'Sort name',
  legalEffect: 'What it means in law',
  limits: 'What it does not show',
  stageAsOf: 'Stage as of',
  netWorth: 'Net worth',
  totalAssets: 'Total assets',
  totalLiabilities: 'Total liabilities',
  isCurrent: 'In office now',
  startedOn: 'Start',
  endedOn: 'End',
  endReason: 'Reason for leaving',
  citations: 'Sources',
  asOf: 'As of',
  isJoint: 'Joint filing',
  decidedOn: 'Decided on',
  docketNo: 'Docket number',
  officeSought: 'Office sought',
  occurredOn: 'Date',
  stageAfter: 'Stage after this',
};
/** A field’s name in words, for the history and comparison screens. */
export const fieldName = (f: string) =>
  FIELD[f] ??
  f
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/ [A-Z]/g, (c) => c.toLowerCase());

const HUMAN_FIELDS = new Set(['id', 'state', 'verification', 'createdAt', 'updatedAt', 'createdBy', 'lastVerifiedAt']);

/** Field-by-field difference between two snapshots, for the comparison screens. */
export function diffSnapshots(before: Record<string, unknown>, after: Record<string, unknown>) {
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  const show = (v: unknown) => (v === null || v === undefined || v === '' ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  return [...names]
    .filter((n) => !HUMAN_FIELDS.has(n) || n === 'state' || n === 'verification')
    .map((field) => ({ field, before: show(before[field]), after: show(after[field]) }))
    .filter((d) => d.before !== d.after);
}

export async function latestVersions(refs: { type: RecordType; id: string }[]) {
  if (refs.length === 0) return new Map<string, { version: number; at: Date; note: string }>();
  const rows = await db
    .selectDistinctOn([t.recordVersions.recordType, t.recordVersions.recordId], {
      type: t.recordVersions.recordType,
      id: t.recordVersions.recordId,
      version: t.recordVersions.version,
      at: t.recordVersions.createdAt,
      note: t.recordVersions.changeNote,
    })
    .from(t.recordVersions)
    .where(
      inArray(
        t.recordVersions.recordId,
        refs.map((x) => x.id),
      ),
    )
    .orderBy(t.recordVersions.recordType, t.recordVersions.recordId, desc(t.recordVersions.version));
  return new Map(rows.map((x) => [`${x.type}:${x.id}`, { version: x.version, at: x.at, note: x.note }]));
}

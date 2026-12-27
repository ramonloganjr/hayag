import { and, eq } from 'drizzle-orm';
import { db, t } from '../../src/db/client.ts';
import type { ReviewStep, Role } from '../../src/domain/roles.ts';
import type { DocumentKind, SourceKind } from '../../src/domain/vocab.ts';
import { SYSTEM } from '../../src/server/audit.ts';
import type { SessionUser } from '../../src/server/auth.ts';
import { parseRecord, saveRecord, type EditableType, type Raw } from '../../src/server/editor.ts';
import { AppError } from '../../src/server/errors.ts';
import { publishesOnImport } from '../../src/server/ingest/curated.ts';
import { addVersion, registerDocument } from '../../src/server/ingest/documents.ts';
import type { PublishableType } from '../../src/server/records.ts';
import { decide } from '../../src/server/review.ts';

let n = 0;
export const unique = (word: string) => `${word}-${process.pid}-${++n}`;

/** Adds an account directly. Password hashing is slow on purpose, so only the sign-in tests use it. */
export async function user(role: Role): Promise<SessionUser> {
  const email = `${unique(role)}@example.test`;
  const [row] = await db
    .insert(t.users)
    .values({ email, name: `Test ${role}`, role, passwordHash: 'unused' })
    .returning({ id: t.users.id });
  return { id: row!.id, name: `Test ${role}`, email, role };
}

export async function source(kind: SourceKind = 'court') {
  const slug = unique('source');
  const [row] = await db
    .insert(t.sources)
    .values({ slug, name: slug, organization: 'Test', kind, url: 'https://example.com', holds: 'Tests' })
    .returning({ id: t.sources.id });
  return row!.id;
}

/** A published document whose stored text holds `words`. */
export async function document(words: string, kind: DocumentKind = 'decision') {
  const slug = unique('document');
  const { id } = await registerDocument(
    { slug, title: slug, kind, sourceId: await source(), url: `https://example.com/${slug}`, rights: 'public_domain', summary: 'A test document.' },
    SYSTEM,
    { publish: publishesOnImport(kind) },
  );
  await addVersion(id, { bytes: new TextEncoder().encode(`<html><body><p>${words}</p></body></html>`), contentType: 'text/html', from: 'test' }, SYSTEM);
  return { id, slug };
}

export async function save(type: EditableType, id: string | null, by: SessionUser, raw: Raw, opts: { submit?: boolean; reason?: string } = {}) {
  const parsed = await parseRecord(type, raw);
  if (Object.keys(parsed.errors).length) throw new AppError(422, 'Check the marked fields.', parsed.errors);
  return saveRecord(type, id, by, parsed, { submit: opts.submit ?? true, reason: opts.reason ?? '' });
}

export async function openItem(type: PublishableType, recordId: string) {
  const [item] = await db
    .select()
    .from(t.reviewItems)
    .where(and(eq(t.reviewItems.recordType, type), eq(t.reviewItems.recordId, recordId), eq(t.reviewItems.state, 'open')));
  return item;
}

export const sign = (itemId: string, by: SessionUser, ...steps: ReviewStep[]) => decide(itemId, by, { decision: 'pass', steps, note: '' });

/** The status of the error a call ends with, or null when it works. */
export async function statusOf(run: Promise<unknown>): Promise<number | null> {
  try {
    await run;
    return null;
  } catch (e) {
    if (e instanceof AppError) return e.status;
    throw e;
  }
}

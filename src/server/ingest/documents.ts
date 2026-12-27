import { and, desc, eq, sql } from 'drizzle-orm';
import { db, t, type Conn } from '../../db/client.ts';
import { RIGHTS, type DocumentKind, type Rights } from '../../domain/vocab.ts';
import { putFile } from '../../lib/storage.ts';
import { sha256, slugify } from '../../lib/text.ts';
import { audit, type Actor } from '../audit.ts';
import { recheckQuotes } from '../citations.ts';
import { AppError } from '../errors.ts';
import { snapshot } from '../records.ts';
import { extract } from './extract.ts';
import { politeFetch } from './fetch.ts';

export type DocumentInput = {
  slug?: string;
  title: string;
  kind: DocumentKind;
  sourceId: string;
  url: string;
  officialUrl?: string | null;
  docketNo?: string | null;
  documentDate?: string | null;
  publishedOn?: string | null;
  rights: Rights;
  summary?: string | null;
  legalContext?: string | null;
  topics?: string[];
};

/**
 * Registers a document. `publish` is for reference material only, such as laws,
 * court decisions and rosters. Without it the document stays private until a
 * record that cites it is approved.
 */
export async function registerDocument(input: DocumentInput, by: Actor, opts: { publish: boolean }, conn: Conn = db) {
  const slug = input.slug ?? slugify(input.title);
  const [existing] = await conn.select({ id: t.documents.id }).from(t.documents).where(eq(t.documents.slug, slug));
  if (existing) return { id: existing.id, isNew: false };
  const [doc] = await conn
    .insert(t.documents)
    .values({
      ...input,
      slug,
      topics: input.topics ?? [],
      state: opts.publish ? 'published' : 'pending_review',
      verification: opts.publish ? 'unverified_import' : 'awaiting_review',
      createdBy: by.id,
    })
    .returning({ id: t.documents.id });
  await snapshot('document', doc!.id, 'Registered', by, conn);
  await audit(by, 'document.registered', { type: 'document', id: doc!.id }, { url: input.url }, conn);
  return { id: doc!.id, isNew: true };
}

/**
 * Adds the bytes as a new immutable version. Publisher-copyright pages keep only
 * a hash and dates: enough to prove what was read, without copying the article.
 */
export async function addVersion(
  documentId: string,
  file: { bytes: Uint8Array; contentType: string; from: string; at?: Date },
  by: Actor,
): Promise<{ version: number; isNew: boolean; extractor: string }> {
  const [doc] = await db.select().from(t.documents).where(eq(t.documents.id, documentId));
  if (!doc) throw new AppError(404, 'That document does not exist.');
  const at = file.at ?? new Date();
  const keep = RIGHTS[doc.rights].full || doc.rights === 'restricted';
  const hash = sha256(file.bytes);
  const [same] = await db
    .select({ version: t.documentVersions.version, extractor: t.documentVersions.extractor })
    .from(t.documentVersions)
    .where(and(eq(t.documentVersions.documentId, documentId), eq(t.documentVersions.sha256, hash)));
  if (same) {
    await db.update(t.documents).set({ retrievedAt: at }).where(eq(t.documents.id, documentId));
    return { ...same, isNew: false };
  }
  const got = keep
    ? await extract(file.bytes, file.contentType)
    : { text: null, extractor: 'hash-only', pageCount: null, mime: file.contentType.split(';')[0] || 'text/html', title: null };
  const stored = keep ? await putFile(file.bytes) : null;
  const version = await db.transaction(async (tx) => {
    const [last] = await tx
      .select({ v: sql<number>`coalesce(max(${t.documentVersions.version}),0)::int` })
      .from(t.documentVersions)
      .where(eq(t.documentVersions.documentId, documentId));
    const v = (last?.v ?? 0) + 1;
    await tx.insert(t.documentVersions).values({
      documentId,
      version: v,
      sha256: hash,
      byteSize: file.bytes.byteLength,
      mime: got.mime,
      storageKey: stored?.key ?? null,
      retrievedFrom: file.from,
      retrievedAt: at,
      extractor: got.extractor,
      pageCount: got.pageCount,
      text: got.text?.replace(/\u0000/g, '') ?? null,
      createdBy: by.id,
    });
    await tx.update(t.documents).set({ retrievedAt: at }).where(eq(t.documents.id, documentId));
    await audit(by, 'document.version_added', { type: 'document', id: documentId }, { version: v, sha256: hash }, tx);
    return v;
  });
  return { version, isNew: true, extractor: got.extractor };
}

export async function retrieve(documentId: string, by: Actor) {
  const [doc] = await db.select().from(t.documents).where(eq(t.documents.id, documentId));
  if (!doc) throw new AppError(404, 'That document does not exist.');
  const got = await politeFetch(doc.url);
  if (!got.ok)
    throw new AppError(
      422,
      got.refused
        ? 'The publisher refuses automated reading. Download the document in a browser and upload it here.'
        : `The publisher answered with status ${got.status}.`,
    );
  return addVersion(documentId, { bytes: got.bytes, contentType: got.contentType, from: got.url }, by);
}

/** Re-reads a document and flags a person when its words changed. Layout-only changes are ignored. */
export async function refresh(documentId: string, by: Actor) {
  const latest = () =>
    db
      .select({ version: t.documentVersions.version, text: t.documentVersions.text })
      .from(t.documentVersions)
      .where(eq(t.documentVersions.documentId, documentId))
      .orderBy(desc(t.documentVersions.version))
      .limit(1);
  const [before] = await latest();
  const r = await retrieve(documentId, by);
  const [after] = await latest();
  if (!before || !r.isNew || before.text === null || before.text === after?.text) return { changed: false };
  await db.insert(t.sourceChanges).values({
    documentId,
    fromVersion: before.version,
    toVersion: r.version,
    summary: `The text at the source changed. It was ${before.text.length} characters and is now ${after?.text?.length ?? 0}.`,
  });
  const quotes = await recheckQuotes([documentId]);
  return { changed: true, brokenQuotes: quotes.broken };
}

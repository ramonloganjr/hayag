import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { db, t, type Conn } from '../db/client.ts';
import type { RecordType } from '../domain/vocab.ts';
import { passageAround, quoteAppearsIn } from '../lib/text.ts';

export type CitationInput = {
  documentId: string;
  support?: 'supports' | 'contradicts' | 'context';
  locator?: string | null;
  quote?: string | null;
};

async function latestText(documentId: string, conn: Conn) {
  const [v] = await conn
    .select({ text: t.documentVersions.text })
    .from(t.documentVersions)
    .where(eq(t.documentVersions.documentId, documentId))
    .orderBy(desc(t.documentVersions.version))
    .limit(1);
  return v?.text ?? null;
}

/** True or false when the stored text could be searched, null when there is no quote or no text. */
export async function checkQuote(documentId: string, quote: string | null | undefined, conn: Conn = db): Promise<boolean | null> {
  if (!quote) return null;
  const text = await latestText(documentId, conn);
  return text === null ? null : quoteAppearsIn(quote, text);
}

/**
 * The passage around a quote in the stored text, so a reviewer can read it in
 * place. Null means the words are not there. Undefined means we hold no text.
 */
export async function quoteInPlace(documentId: string, quote: string | null) {
  const text = quote ? await latestText(documentId, db) : null;
  return text && quote ? passageAround(text, quote) : undefined;
}

/**
 * Adds citations. Each quote is compared with the stored text of the document it
 * claims to come from. A quote that is not there is kept but marked, and the
 * review screen refuses to publish the record.
 */
export async function cite(type: RecordType, recordId: string, inputs: CitationInput[], conn: Conn = db) {
  for (const c of inputs) {
    const found = await checkQuote(c.documentId, c.quote, conn);
    await conn.insert(t.citations).values({
      recordType: type,
      recordId,
      documentId: c.documentId,
      support: c.support ?? 'supports',
      locator: c.locator ?? null,
      quote: c.quote ?? null,
      quoteFound: found,
      quoteCheckedAt: c.quote ? new Date() : null,
    });
  }
}

/** Re-checks every quote against the newest text of its document. Run after a document changes. */
export async function recheckQuotes(documentIds?: string[]) {
  const rows = await db
    .select()
    .from(t.citations)
    .where(documentIds ? and(isNotNull(t.citations.quote), inArray(t.citations.documentId, documentIds)) : isNotNull(t.citations.quote));
  let broken = 0;
  for (const c of rows) {
    const text = await latestText(c.documentId, db);
    const found = text === null ? null : quoteAppearsIn(c.quote!, text);
    if (found === false) broken++;
    await db.update(t.citations).set({ quoteFound: found, quoteCheckedAt: new Date() }).where(eq(t.citations.id, c.id));
  }
  return { checked: rows.length, broken };
}

export type CitationView = Awaited<ReturnType<typeof citationsFor>>[number];

export async function citationsFor(refs: { type: RecordType; id: string }[]) {
  if (refs.length === 0) return [];
  const rows = await db
    .select({
      id: t.citations.id,
      recordType: t.citations.recordType,
      recordId: t.citations.recordId,
      support: t.citations.support,
      locator: t.citations.locator,
      quote: t.citations.quote,
      quoteFound: t.citations.quoteFound,
      document: {
        id: t.documents.id,
        slug: t.documents.slug,
        title: t.documents.title,
        kind: t.documents.kind,
        url: t.documents.url,
        officialUrl: t.documents.officialUrl,
        docketNo: t.documents.docketNo,
        documentDate: t.documents.documentDate,
        publishedOn: t.documents.publishedOn,
        retrievedAt: t.documents.retrievedAt,
        rights: t.documents.rights,
        legalContext: t.documents.legalContext,
      },
      source: { name: t.sources.name, organization: t.sources.organization, slug: t.sources.slug },
    })
    .from(t.citations)
    .innerJoin(t.documents, eq(t.documents.id, t.citations.documentId))
    .innerJoin(t.sources, eq(t.sources.id, t.documents.sourceId))
    .where(
      inArray(
        t.citations.recordId,
        refs.map((r) => r.id),
      ),
    )
    .orderBy(t.citations.createdAt);
  const wanted = new Set(refs.map((r) => `${r.type}:${r.id}`));
  return rows.filter((r) => wanted.has(`${r.recordType}:${r.recordId}`));
}

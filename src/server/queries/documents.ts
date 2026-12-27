import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db, t } from '../../db/client.ts';
import { RIGHTS, type DocumentKind, type Rights } from '../../domain/vocab.ts';
import { visible, type Viewer } from '../viewer.ts';
import { paged, paging } from './page.ts';

export type DocumentFilter = {
  q?: string | undefined;
  kind?: DocumentKind | undefined;
  topic?: string | undefined;
  source?: string | undefined;
  sort?: 'date' | 'title' | 'relevance' | undefined;
  page?: number | undefined;
  per?: number | undefined;
};

/**
 * May we show the stored text and offer the stored file? Rosters are excluded:
 * their footnotes carry claims about people that have not been reviewed.
 */
export const isReadable = (d: { rights: Rights; kind: DocumentKind }) => RIGHTS[d.rights].full && d.kind !== 'roster';

const latestVersion = sql`(SELECT max(v2.version) FROM document_versions v2 WHERE v2.document_id = ${t.documents.id})`;

export async function listDocuments(f: DocumentFilter, viewer: Viewer) {
  const p = paging(f.page, f.per);
  const tsq = f.q ? sql`websearch_to_tsquery('english', hayag_unaccent(${f.q}))` : null;
  // Full text is searched only where we may show it, so results never leak restricted wording.
  const inText = sql`(${t.documentVersions.search} @@ ${tsq} AND ${t.documents.rights} IN ('public_domain','open_license') AND ${t.documents.kind} <> 'roster')`;
  const where = and(
    visible(t.documents.state, viewer),
    f.kind ? eq(t.documents.kind, f.kind) : undefined,
    f.topic ? sql`${f.topic} = ANY(${t.documents.topics})` : undefined,
    f.source ? eq(t.sources.slug, f.source) : undefined,
    tsq ? sql`(${t.documents.search} @@ ${tsq} OR ${inText})` : undefined,
  );
  const base = () =>
    db
      .select({
        id: t.documents.id,
        slug: t.documents.slug,
        title: t.documents.title,
        kind: t.documents.kind,
        docketNo: t.documents.docketNo,
        documentDate: t.documents.documentDate,
        publishedOn: t.documents.publishedOn,
        retrievedAt: t.documents.retrievedAt,
        rights: t.documents.rights,
        summary: t.documents.summary,
        topics: t.documents.topics,
        url: t.documents.url,
        verification: t.documents.verification,
        state: t.documents.state,
        source: t.sources.name,
        sourceSlug: t.sources.slug,
        total: sql<number>`count(*) over ()::int`,
        excerpt: tsq
          ? sql<
              string | null
            >`CASE WHEN ${inText} THEN ts_headline('english', left(${t.documentVersions.text}, 400000), ${tsq}, 'MaxFragments=1,MaxWords=34,MinWords=16,StartSel=⟦,StopSel=⟧') END`
          : sql<string | null>`NULL`,
      })
      .from(t.documents)
      .innerJoin(t.sources, eq(t.sources.id, t.documents.sourceId))
      .leftJoin(t.documentVersions, and(eq(t.documentVersions.documentId, t.documents.id), eq(t.documentVersions.version, latestVersion)));
  const newest = sql`coalesce(${t.documents.documentDate}, ${t.documents.publishedOn}) desc nulls last`;
  const rows = await base()
    .where(where)
    .orderBy(
      ...(f.sort === 'title'
        ? [asc(t.documents.title)]
        : tsq && f.sort !== 'date'
          ? [sql`ts_rank(${t.documents.search}, ${tsq}) * 4 + coalesce(ts_rank(${t.documentVersions.search}, ${tsq}), 0) desc`, newest]
          : [newest, asc(t.documents.title)]),
    )
    .limit(p.limit)
    .offset(p.offset);
  return paged(rows, rows[0]?.total ?? 0, p);
}

export async function documentFacets(viewer: Viewer) {
  const kinds = await db
    .select({ kind: t.documents.kind, n: sql<number>`count(*)::int` })
    .from(t.documents)
    .where(visible(t.documents.state, viewer))
    .groupBy(t.documents.kind)
    .orderBy(desc(sql`count(*)`));
  const topics = await db.execute<{ topic: string; n: number }>(
    sql`SELECT topic, count(*)::int AS n FROM documents, unnest(topics) topic WHERE state IN ('published','disputed') GROUP BY 1 ORDER BY 2 DESC, 1`,
  );
  return { kinds, topics: [...topics] };
}

export async function documentBySlug(slug: string, viewer: Viewer) {
  const [row] = await db
    .select({ document: t.documents, source: t.sources })
    .from(t.documents)
    .innerJoin(t.sources, eq(t.sources.id, t.documents.sourceId))
    .where(and(eq(t.documents.slug, slug), visible(t.documents.state, viewer)))
    .limit(1);
  if (!row) return null;
  const { search: _s, ...document } = row.document;
  const versions = await db
    .select({
      id: t.documentVersions.id,
      version: t.documentVersions.version,
      sha256: t.documentVersions.sha256,
      byteSize: t.documentVersions.byteSize,
      mime: t.documentVersions.mime,
      extractor: t.documentVersions.extractor,
      pageCount: t.documentVersions.pageCount,
      retrievedAt: t.documentVersions.retrievedAt,
      retrievedFrom: t.documentVersions.retrievedFrom,
      storageKey: t.documentVersions.storageKey,
      hasText: sql<boolean>`${t.documentVersions.text} is not null`,
    })
    .from(t.documentVersions)
    .where(eq(t.documentVersions.documentId, document.id))
    .orderBy(desc(t.documentVersions.version));
  return { document, source: row.source, versions };
}

export async function documentText(versionId: string) {
  const [v] = await db.select({ text: t.documentVersions.text }).from(t.documentVersions).where(eq(t.documentVersions.id, versionId));
  return v?.text ?? null;
}

/** Published records that rely on this document. */
export async function citedBy(documentId: string, viewer: Viewer) {
  const cites = await db
    .select({ type: t.citations.recordType, id: t.citations.recordId, quote: t.citations.quote, locator: t.citations.locator })
    .from(t.citations)
    .where(eq(t.citations.documentId, documentId));
  const ids = (type: string) => cites.filter((c) => c.type === type).map((c) => c.id);
  const out: { label: string; href: string; type: 'citizenship' | 'case' | 'disclosure' | 'term' }[] = [];
  const cz = ids('citizenship');
  if (cz.length)
    for (const r of await db
      .select({ name: t.people.fullName, slug: t.people.slug })
      .from(t.citizenshipRecords)
      .innerJoin(t.people, eq(t.people.id, t.citizenshipRecords.personId))
      .where(and(inArray(t.citizenshipRecords.id, cz), visible(t.citizenshipRecords.state, viewer), visible(t.people.state, viewer))))
      out.push({ type: 'citizenship', label: `Citizenship record of ${r.name}`, href: `/officials/${r.slug}#citizenship` });
  const cs = ids('case');
  if (cs.length)
    for (const r of await db
      .select({ title: t.cases.title, slug: t.cases.slug })
      .from(t.cases)
      .where(and(inArray(t.cases.id, cs), visible(t.cases.state, viewer))))
      out.push({ type: 'case', label: r.title, href: `/cases/${r.slug}` });
  const ds = ids('disclosure');
  if (ds.length)
    for (const r of await db
      .select({ name: t.people.fullName, slug: t.people.slug })
      .from(t.disclosures)
      .innerJoin(t.people, eq(t.people.id, t.disclosures.personId))
      .where(and(inArray(t.disclosures.id, ds), visible(t.disclosures.state, viewer))))
      out.push({ type: 'disclosure', label: `Financial disclosure of ${r.name}`, href: `/officials/${r.slug}#finances` });
  const terms = ids('term').length;
  return { records: out, terms };
}

export const listSources = () => db.select().from(t.sources).orderBy(asc(t.sources.kind), asc(t.sources.name));

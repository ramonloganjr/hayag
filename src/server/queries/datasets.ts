import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import { db, t } from '../../db/client.ts';
import { likeSafe, paged, paging } from './page.ts';

/** `staff` includes datasets that have not been made public. */
export async function listDatasets(staff = false) {
  const rows = await db
    .select({ dataset: t.datasets, source: { name: t.sources.name, slug: t.sources.slug } })
    .from(t.datasets)
    .innerJoin(t.sources, eq(t.sources.id, t.datasets.sourceId))
    .where(staff ? undefined : eq(t.datasets.isPublic, true))
    .orderBy(asc(t.datasets.title));
  const versions = await db.select().from(t.datasetVersions).orderBy(desc(t.datasetVersions.version));
  return rows.map((r) => {
    const own = versions.filter((v) => v.datasetId === r.dataset.id);
    return { ...r, versions: own.length, latest: own.find((v) => v.state === 'loaded') ?? own[0] ?? null };
  });
}

export async function datasetBySlug(slug: string, staff = false) {
  const [row] = await db
    .select({ dataset: t.datasets, source: t.sources })
    .from(t.datasets)
    .innerJoin(t.sources, eq(t.sources.id, t.datasets.sourceId))
    .where(and(eq(t.datasets.slug, slug), staff ? undefined : eq(t.datasets.isPublic, true)));
  return row ?? null;
}

/** Rows of a stored version, a page at a time. Contracts live in their own table. */
export async function datasetRows(versionId: string, f: { q?: string | undefined; page?: number | undefined; per?: number | undefined }) {
  const p = paging(f.page, f.per);
  const where: SQL[] = [eq(t.datasetRows.versionId, versionId)];
  if (f.q) where.push(sql`${t.datasetRows.data}::text ILIKE ${`%${likeSafe(f.q)}%`}`);
  const [n] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(t.datasetRows)
    .where(and(...where));
  const rows = await db
    .select({ rowNumber: t.datasetRows.rowNumber, data: t.datasetRows.data })
    .from(t.datasetRows)
    .where(and(...where))
    .orderBy(asc(t.datasetRows.rowNumber))
    .limit(p.limit)
    .offset(p.offset);
  return paged(rows, n?.n ?? 0, p);
}

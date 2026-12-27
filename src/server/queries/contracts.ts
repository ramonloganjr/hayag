import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import { db, t } from '../../db/client.ts';
import { likeSafe, paged, paging } from './page.ts';

/** The contracts version readers see: the newest one that finished loading. */
export async function contractsVersion() {
  const [row] = await db
    .select({ version: t.datasetVersions, dataset: t.datasets, source: { name: t.sources.name, slug: t.sources.slug } })
    .from(t.datasetVersions)
    .innerJoin(t.datasets, eq(t.datasets.id, t.datasetVersions.datasetId))
    .innerJoin(t.sources, eq(t.sources.id, t.datasets.sourceId))
    .where(and(eq(t.datasets.target, 'contracts'), eq(t.datasets.isPublic, true), eq(t.datasetVersions.state, 'loaded')))
    .orderBy(desc(t.datasetVersions.version))
    .limit(1);
  return row ?? null;
}

export type ContractFilter = {
  q?: string | undefined;
  region?: string | undefined;
  year?: number | undefined;
  workType?: string | undefined;
  status?: string | undefined;
  contractor?: string | undefined;
  sort?: 'budget' | 'recent' | 'relevance' | undefined;
  page?: number | undefined;
  per?: number | undefined;
};

const columns = {
  id: t.contracts.id,
  contractNo: t.contracts.contractNo,
  description: t.contracts.description,
  category: t.contracts.category,
  workType: t.contracts.workType,
  status: t.contracts.status,
  budget: t.contracts.budget,
  progress: t.contracts.progress,
  office: t.contracts.office,
  regionCode: t.contracts.regionCode,
  contractorRaw: t.contracts.contractorRaw,
  startedOn: t.contracts.startedOn,
  completedOn: t.contracts.completedOn,
  year: t.contracts.year,
  lat: t.contracts.lat,
  lng: t.contracts.lng,
  flags: t.contracts.flags,
};

export async function listContracts(versionId: string, f: ContractFilter) {
  const p = paging(f.page, f.per);
  const where: (SQL | undefined)[] = [
    eq(t.contracts.versionId, versionId),
    f.region ? eq(t.contracts.regionCode, f.region) : undefined,
    f.year ? eq(t.contracts.year, f.year) : undefined,
    f.workType ? eq(t.contracts.workType, f.workType) : undefined,
    f.status ? eq(t.contracts.status, f.status) : undefined,
    f.contractor
      ? sql`EXISTS (SELECT 1 FROM contract_contractors cc WHERE cc.contract_id = ${t.contracts.id} AND cc.contractor_key = ${f.contractor})`
      : undefined,
    f.q ? sql`${t.contracts.search} @@ websearch_to_tsquery('simple', ${f.q})` : undefined,
  ];
  const cond = and(...where);
  const [sum] = await db
    .select({
      n: sql<number>`count(*)::int`,
      withBudget: sql<number>`count(${t.contracts.budget})::int`,
      budget: sql<string>`coalesce(sum(${t.contracts.budget}), 0)`,
    })
    .from(t.contracts)
    .where(cond);
  const rows = await db
    .select(columns)
    .from(t.contracts)
    .where(cond)
    .orderBy(
      ...(f.sort === 'recent'
        ? [sql`${t.contracts.startedOn} desc nulls last`, asc(t.contracts.id)]
        : [sql`${t.contracts.budget} desc nulls last`, asc(t.contracts.id)]),
    )
    .limit(p.limit)
    .offset(p.offset);
  return { ...paged(rows, sum?.n ?? 0, p), withBudget: sum?.withBudget ?? 0, budget: sum?.budget ?? '0' };
}

export async function contractByNo(versionId: string, contractNo: string) {
  const [row] = await db
    .select()
    .from(t.contracts)
    .where(and(eq(t.contracts.versionId, versionId), eq(t.contracts.contractNo, contractNo)))
    .limit(1);
  if (!row) return null;
  const { search: _s, ...contract } = row;
  const contractors = await db
    .select({ contractor: t.contractors, share: t.contractContractors.share })
    .from(t.contractContractors)
    .innerJoin(t.contractors, eq(t.contractors.key, t.contractContractors.contractorKey))
    .where(eq(t.contractContractors.contractId, contract.id));
  return { contract, contractors };
}

/* ------------------------------------------------------------- Aggregates */

export type StatRow = { key: string; contracts: number; withBudget: number; budget: number };
type StatFilter = { region?: string | undefined; year?: number | undefined; workType?: string | undefined; status?: string | undefined };

const statWhere = (versionId: string, f: StatFilter) =>
  and(
    eq(t.contractStats.versionId, versionId),
    f.region ? eq(t.contractStats.regionCode, f.region) : undefined,
    f.year ? eq(t.contractStats.year, f.year) : undefined,
    f.workType ? eq(t.contractStats.workType, f.workType) : undefined,
    f.status ? eq(t.contractStats.status, f.status) : undefined,
  );

const sums = {
  contracts: sql<number>`sum(${t.contractStats.contracts})::int`,
  withBudget: sql<number>`sum(${t.contractStats.withBudget})::int`,
  budget: sql<number>`sum(${t.contractStats.budget})::float8`,
};

export async function statsBy(versionId: string, by: 'regionCode' | 'year' | 'workType' | 'status', f: StatFilter = {}): Promise<StatRow[]> {
  const col = t.contractStats[by];
  return db
    .select({ key: sql<string>`${col}::text`, ...sums })
    .from(t.contractStats)
    .where(statWhere(versionId, f))
    .groupBy(col)
    .orderBy(asc(col));
}

export async function statsTotal(versionId: string, f: StatFilter = {}) {
  const [row] = await db.select(sums).from(t.contractStats).where(statWhere(versionId, f));
  return { contracts: row?.contracts ?? 0, withBudget: row?.withBudget ?? 0, budget: row?.budget ?? 0 };
}

/** Year by work type, for the stacked trend. */
export const statsYearByType = (versionId: string, f: StatFilter = {}) =>
  db
    .select({ year: t.contractStats.year, workType: t.contractStats.workType, ...sums })
    .from(t.contractStats)
    .where(statWhere(versionId, f))
    .groupBy(t.contractStats.year, t.contractStats.workType)
    .orderBy(asc(t.contractStats.year));

/* ------------------------------------------------------------ Contractors */

export async function listContractors(f: {
  q?: string | undefined;
  sort?: 'count' | 'value' | 'name' | undefined;
  page?: number | undefined;
  per?: number | undefined;
}) {
  const p = paging(f.page, f.per);
  const where = f.q
    ? sql`(${t.contractors.name} ILIKE ${`%${likeSafe(f.q)}%`} OR hayag_join(${t.contractors.nameVariants}) ILIKE ${`%${likeSafe(f.q)}%`} OR ${t.contractors.licenseNo} = ${f.q})`
    : undefined;
  const [n] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(t.contractors)
    .where(where);
  const rows = await db
    .select()
    .from(t.contractors)
    .where(where)
    .orderBy(
      f.sort === 'name' ? asc(t.contractors.name) : f.sort === 'count' ? desc(t.contractors.contractCount) : desc(t.contractors.soloValue),
      asc(t.contractors.key),
    )
    .limit(p.limit)
    .offset(p.offset);
  return paged(rows, n?.n ?? 0, p);
}

export async function contractorByKey(key: string) {
  const [row] = await db.select().from(t.contractors).where(eq(t.contractors.key, key)).limit(1);
  return row ?? null;
}

/** Solo and joint work are kept apart: a joint contract’s value cannot be split between its partners. */
export async function contractorBreakdown(versionId: string, key: string) {
  const run = (col: SQL) =>
    db.execute<{ key: string | null; solo: number; joint: number; solo_value: number; joint_value: number }>(sql`
      SELECT ${col}::text AS key,
             count(*) FILTER (WHERE cc.share = 1)::int AS solo, count(*) FILTER (WHERE cc.share > 1)::int AS joint,
             coalesce(sum(c.budget) FILTER (WHERE cc.share = 1), 0)::float8 AS solo_value,
             coalesce(sum(c.budget) FILTER (WHERE cc.share > 1), 0)::float8 AS joint_value
      FROM contract_contractors cc JOIN contracts c ON c.id = cc.contract_id
      WHERE cc.contractor_key = ${key} AND c.version_id = ${versionId} GROUP BY 1 ORDER BY 1`);
  const [byYear, byRegion, byType] = await Promise.all([run(sql`c.year`), run(sql`c.region_code`), run(sql`c.work_type`)]);
  return { byYear: [...byYear], byRegion: [...byRegion], byType: [...byType] };
}

export async function jointPartners(key: string, limit = 12) {
  const rows = await db.execute<{ key: string; name: string; contracts: number; value: number }>(sql`
    SELECT o.contractor_key AS key, x.name, count(*)::int AS contracts, coalesce(sum(c.budget),0)::float8 AS value
    FROM contract_contractors a
    JOIN contract_contractors o ON o.contract_id = a.contract_id AND o.contractor_key <> a.contractor_key
    JOIN contractors x ON x.key = o.contractor_key
    JOIN contracts c ON c.id = a.contract_id
    WHERE a.contractor_key = ${key} GROUP BY 1, 2 ORDER BY 3 DESC, 2 LIMIT ${limit}`);
  return [...rows];
}

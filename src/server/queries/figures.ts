import { and, eq, sql } from 'drizzle-orm';
import { db, t } from '../../db/client.ts';
import { REGIONS } from '../../domain/regions.ts';
import type { MapDatum } from '../../components/islands/RegionMap.tsx';
import { formatInt, plural } from '../../lib/format.ts';
import { visible, type Viewer } from '../viewer.ts';
import { statsBy, type StatRow } from './contracts.ts';

/** Contract budgets by region, ready for the map. Regions with no rows are shown as having no records. */
export async function contractMap(versionId: string, f: { year?: number; workType?: string } = {}) {
  const rows = new Map((await statsBy(versionId, 'regionCode', f)).map((r) => [r.key, r]));
  const extra = new URLSearchParams({ ...(f.year ? { year: String(f.year) } : {}), ...(f.workType ? { workType: f.workType } : {}) }).toString();
  const data: MapDatum[] = REGIONS.map((r) => {
    const s = rows.get(r.code);
    return {
      code: r.code,
      name: r.name,
      value: s ? s.budget : null,
      detail: s ? plural(s.contracts, 'contract') : 'Not in this dataset',
      href: `/contracts?region=${r.code}${extra ? `&${extra}` : ''}`,
    };
  });
  return { data, central: rows.get('00') ?? null, rows };
}

export async function officialsByRegion(viewer: Viewer) {
  const rows = await db
    .select({ code: t.jurisdictions.regionCode, n: sql<number>`count(*)::int` })
    .from(t.terms)
    .innerJoin(t.jurisdictions, eq(t.jurisdictions.id, t.terms.jurisdictionId))
    .where(and(eq(t.terms.isCurrent, true), visible(t.terms.state, viewer)))
    .groupBy(t.jurisdictions.regionCode);
  const by = new Map(rows.map((r) => [r.code, r.n]));
  return REGIONS.map((r): MapDatum => ({
    code: r.code,
    name: r.name,
    value: by.get(r.code) ?? null,
    detail: `${formatInt(by.get(r.code) ?? 0)} sitting officials on file`,
    href: `/officials?region=${r.code}`,
  }));
}

export const yearRows = (rows: StatRow[]) => rows.map((r) => ({ ...r, year: Number(r.key) })).sort((a, b) => a.year - b.year);

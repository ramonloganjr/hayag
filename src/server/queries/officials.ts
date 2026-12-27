import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { db, t } from '../../db/client.ts';
import { visible, statesFor, type Viewer } from '../viewer.ts';
import { likeSafe, paged, paging } from './page.ts';

export type OfficialFilter = {
  q?: string | undefined;
  office?: string | undefined;
  region?: string | undefined;
  party?: string | undefined;
  status?: 'current' | 'former' | 'all' | undefined;
  sort?: 'name' | 'office' | 'recent' | undefined;
  page?: number | undefined;
  per?: number | undefined;
};

export type OfficialRow = {
  id: string;
  slug: string;
  name: string;
  office: string | null;
  officeCode: string | null;
  place: string | null;
  region: string | null;
  district: string | null;
  party: string | null;
  startedOn: string | null;
  endedOn: string | null;
  isCurrent: boolean;
  verification: string;
  state: string;
  terms: number;
};

const nameMatch = (q: string): SQL =>
  sql`(p.search @@ websearch_to_tsquery('simple', hayag_unaccent(${q}))
    OR hayag_unaccent(p.full_name) ILIKE ${`%${likeSafe(q)}%`}
    OR hayag_unaccent(${q}) <% hayag_unaccent(p.full_name))`;

export async function listOfficials(f: OfficialFilter, viewer: Viewer) {
  const p = paging(f.page, f.per);
  const states = sql`(${sql.join(
    statesFor(viewer).map((s) => sql`${s}::record_state`),
    sql`, `,
  )})`;
  const where: SQL[] = [sql`p.state IN ${states}`];
  const term: SQL[] = [sql`x.state IN ${states}`];
  if (f.office) term.push(sql`o.code = ${f.office}`);
  if (f.region) term.push(sql`j.region_code = ${f.region}`);
  if (f.party) term.push(f.party === '__none' ? sql`x.party IS NULL` : sql`x.party = ${f.party}`);
  if ((f.status ?? 'current') === 'current') term.push(sql`x.is_current`);
  if (f.status === 'former') term.push(sql`NOT x.is_current`);
  if (f.q) where.push(nameMatch(f.q));

  const order =
    f.sort === 'name'
      ? sql`sort_name, id`
      : f.sort === 'recent'
        ? sql`started_on DESC NULLS LAST, sort_name, id`
        : f.q
          ? sql`rank DESC, office_sort NULLS LAST, sort_name, id`
          : sql`office_sort NULLS LAST, place NULLS FIRST, sort_name, id`;

  const rows = await db.execute<Record<string, unknown>>(sql`
    WITH matched AS (
      SELECT p.id, p.slug, p.full_name, p.sort_name, p.verification, p.state,
             ${f.q ? sql`word_similarity(hayag_unaccent(${f.q}), hayag_unaccent(p.full_name))` : sql`0`} AS rank,
             h.*, (SELECT count(*)::int FROM terms x WHERE x.person_id = p.id AND x.state IN ${states}) AS terms
      FROM people p
      ${f.office || f.region || f.party || (f.status ?? 'current') !== 'all' ? sql`JOIN` : sql`LEFT JOIN`} LATERAL (
        SELECT o.title AS office, o.code AS office_code, o.sort AS office_sort, j.name AS place, j.region_code AS region,
               x.district, x.party, x.started_on, x.ended_on, x.is_current
        FROM terms x JOIN offices o ON o.id = x.office_id LEFT JOIN jurisdictions j ON j.id = x.jurisdiction_id
        WHERE x.person_id = p.id AND ${sql.join(term, sql` AND `)}
        ORDER BY x.is_current DESC, x.started_on DESC NULLS LAST LIMIT 1
      ) h ON true
      WHERE ${sql.join(where, sql` AND `)}
    )
    SELECT *, count(*) OVER ()::int AS total FROM matched ORDER BY ${order} LIMIT ${p.limit} OFFSET ${p.offset}`);

  const out: OfficialRow[] = rows.map((r) => ({
    id: r['id'] as string,
    slug: r['slug'] as string,
    name: r['full_name'] as string,
    office: r['office'] as string | null,
    officeCode: r['office_code'] as string | null,
    place: r['place'] as string | null,
    region: r['region'] as string | null,
    district: r['district'] as string | null,
    party: r['party'] as string | null,
    startedOn: r['started_on'] as string | null,
    endedOn: r['ended_on'] as string | null,
    isCurrent: Boolean(r['is_current']),
    verification: r['verification'] as string,
    state: r['state'] as string,
    terms: r['terms'] as number,
  }));
  return paged(out, (rows[0]?.['total'] as number | undefined) ?? 0, p);
}

/** Office, region and party choices that actually have records behind them. */
export async function officialFacets(viewer: Viewer) {
  const live = and(visible(t.terms.state, viewer), visible(t.people.state, viewer));
  const offices = await db
    .select({ code: t.offices.code, title: t.offices.plural, n: sql<number>`count(distinct ${t.terms.personId})::int` })
    .from(t.offices)
    .innerJoin(t.terms, eq(t.terms.officeId, t.offices.id))
    .innerJoin(t.people, eq(t.people.id, t.terms.personId))
    .where(live)
    .groupBy(t.offices.id)
    .orderBy(asc(t.offices.sort));
  const parties = await db
    .select({ party: t.terms.party, n: sql<number>`count(distinct ${t.terms.personId})::int` })
    .from(t.terms)
    .innerJoin(t.people, eq(t.people.id, t.terms.personId))
    .where(and(live, sql`${t.terms.party} is not null`, eq(t.terms.isCurrent, true)))
    .groupBy(t.terms.party)
    .orderBy(desc(sql`count(distinct ${t.terms.personId})`), asc(t.terms.party));
  return { offices, parties: parties as { party: string; n: number }[] };
}

export async function officialBySlug(slug: string, viewer: Viewer) {
  const [person] = await db
    .select()
    .from(t.people)
    .where(and(eq(t.people.slug, slug), visible(t.people.state, viewer)))
    .limit(1);
  if (!person) return null;
  const terms = await db
    .select({ term: t.terms, office: t.offices, place: t.jurisdictions })
    .from(t.terms)
    .innerJoin(t.offices, eq(t.offices.id, t.terms.officeId))
    .leftJoin(t.jurisdictions, eq(t.jurisdictions.id, t.terms.jurisdictionId))
    .where(and(eq(t.terms.personId, person.id), visible(t.terms.state, viewer)))
    .orderBy(desc(t.terms.isCurrent), sql`${t.terms.startedOn} desc nulls last`);
  return { person, terms };
}

export const peopleByIds = (ids: string[], viewer: Viewer) =>
  ids.length
    ? db
        .select({ id: t.people.id, slug: t.people.slug, name: t.people.fullName, state: t.people.state })
        .from(t.people)
        .where(and(inArray(t.people.id, ids), visible(t.people.state, viewer)))
    : Promise.resolve([]);

/** Every public profile address, for the sitemap. */
export const officialSlugs = () =>
  db
    .select({ slug: t.people.slug, updatedAt: t.people.updatedAt })
    .from(t.people)
    .where(inArray(t.people.state, ['published', 'disputed']))
    .orderBy(asc(t.people.sortName));

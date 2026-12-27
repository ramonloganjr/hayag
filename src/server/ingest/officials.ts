import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, t, type Conn } from '../../db/client.ts';
import { regionCodeOf, regionOfPlace } from '../../domain/regions.ts';
import { formatInt, plural } from '../../lib/format.ts';
import { collapse, inSentence, nameKey, slugify, unaccent } from '../../lib/text.ts';
import { audit, type Actor } from '../audit.ts';
import { AppError } from '../errors.ts';
import { registerDocument } from './documents.ts';
import type { Row } from './parse.ts';
import { toIsoDate } from './profile.ts';
import { sortNameOf } from './rosters.ts';

/**
 * Adds officials from a list that staff uploaded as a dataset. This is how local
 * officials get in: no public site offers a complete list that software may read.
 *
 * Rows are never dropped in silence. A row that is incomplete, or that disagrees
 * with another row or with what is on file, is held back and shown with a reason.
 */

/** A column name. Blank means the file has no such column. */
const column = z.string().max(200).optional();
export const Mapping = z.object({
  office: z.string().min(1).max(60),
  name: z.string().min(1).max(200),
  given: column,
  place: column,
  within: column,
  province: column,
  district: column,
  party: column,
  start: column,
  end: column,
  startedOn: z.iso.date('Use a full date.').optional().or(z.literal('')),
  replace: z.enum(['yes', '']).optional(),
});
export type Mapping = z.infer<typeof Mapping>;

type Level = 'province' | 'town' | 'barangay' | 'party_list' | null;
const PLACE: Record<string, Level> = {
  governor: 'province',
  vice_governor: 'province',
  board_member: 'province',
  district_representative: 'province',
  mayor: 'town',
  vice_mayor: 'town',
  councilor: 'town',
  barangay_chair: 'barangay',
  party_list_representative: 'party_list',
};
export const placeLevel = (office: string): Level => PLACE[office] ?? null;
/** Offices one person holds at a time in one place. Two names for one of these is a conflict. */
const ONE_SEAT = new Set(['president', 'vice_president', 'ombudsman', 'governor', 'vice_governor', 'mayor', 'vice_mayor', 'barangay_chair']);
/** Larger lists run in the background worker. */
export const INLINE_ROWS = 2000;

/* ------------------------------------------------------------ Reading names */

const SUFFIX = /(?:^|[\s,])(jr|sr|ii|iii|iv)\.?(?=$|[\s,])/i;
const TITLE = /^(?:(?:hon|atty|engr|mayor)\.?|(?:dr|gen|gov|kap|capt)\.)\s+(?=\S)/i;

/** “DELA CRUZ, JUAN M. JR.” becomes “Juan M. Dela Cruz Jr.” Names already in mixed case keep their spelling. */
export function personName(raw: string, given = ''): string | null {
  let last = collapse(raw);
  let first = collapse(given);
  if (!first && last.includes(',')) {
    const [a, ...rest] = last.split(',').map((s) => s.trim());
    const b = rest.join(' ').trim();
    if (b.replace(SUFFIX, '').trim()) [last, first] = [a!, b];
  }
  let suffix = '';
  const take = (s: string) => collapse(s.replace(SUFFIX, (_, x: string) => ((suffix = x), ' ')).replace(/,/g, ' '));
  [last, first] = [take(last), take(first)];
  let name = collapse(`${first} ${last}`);
  while (TITLE.test(name)) name = name.replace(TITLE, '');
  if (!/\p{L}{2}/u.test(name) || /\bvacant\b|^(?:none|n\/a|tba|unknown)$/i.test(name)) return null;
  const tail = /^[js]r$/i.test(suffix) ? `${suffix[0]!.toUpperCase()}r.` : suffix.toUpperCase();
  return collapse(`${mixedCase(name)} ${tail}`);
}

export const mixedCase = (s: string) =>
  s === s.toUpperCase() && /\p{L}{3}/u.test(s)
    ? s
        .toLowerCase()
        .replace(/(^|[\s(."'’-])(\p{L})/gu, (_, before: string, c: string) => before + c.toUpperCase())
        .replace(/\b(Of|De|Del)\b(?!$)/g, (w, _x, at: number) => (at ? w.toLowerCase() : w))
        .replace(/\b(Ii|Iii|Iv)\b/g, (w) => w.toUpperCase())
    : s;

/* ----------------------------------------------------------- Finding places */

type Place = { slug: string; name: string; level: 'province' | 'city' | 'municipality' | 'barangay' | 'party_list'; region: string | null; known?: string };
type Known = Map<string, { id: string; name: string; level: string; region: string | null }>;
type Found = { place: Place } | { problem: string };

const regionOf = (s: string) => regionOfPlace(s) ?? regionCodeOf(s) ?? (/^(metro(politan)? manila|ncr)$/i.test(s) ? '13' : null);

/** Names repeat: there are towns called San Jose in many provinces. So the province always has to be known. */
function town(name: string, province: string, known: Known): Found {
  const plain = name.replace(/^(?:city|municipality) of /i, '');
  if (!province) return { problem: 'Many towns share a name, so the province is needed.' };
  const region = regionOf(province);
  if (!region) return { problem: `We do not know the province “${province}”.` };
  // The same city may already be on file as “Cebu” or “Cebu City”. Its region has to agree.
  for (const [i, slug] of [slugify(plain), slugify(`${plain} City`), slugify(plain.replace(/ city$/i, ''))].entries()) {
    const k = known.get(slug);
    if (k && (i === 0 ? /city|municipality/ : /city/).test(k.level) && k.region === region)
      return { place: { slug, name: k.name, level: k.level as 'city', region, known: k.id } };
  }
  // “Metro Manila” is a region and not a province, so it does not become part of the name.
  const full = region === '13' || regionOfPlace(province) === null ? plain : `${plain}, ${province}`;
  const city = /\bcity\b/i.test(name) || (region === '13' && !/^pateros$/i.test(plain));
  return { place: { slug: slugify(full), name: full, level: city ? 'city' : 'municipality', region } };
}

function findPlace(level: Level, v: { place: string; within: string; province: string }, known: Known): Found | null {
  if (!level) return null;
  const { place, within, province } = v;
  if (!place) return { problem: 'No place is given.' };
  if (level === 'party_list') return { place: { slug: `party-list-${slugify(place)}`, name: place, level, region: null } };
  if (level === 'province') {
    const region = regionOfPlace(place);
    if (!region) return { problem: `We do not know the province “${place}”.` };
    return { place: { slug: slugify(place), name: place, level: (known.get(slugify(place))?.level ?? level) as 'province', region } };
  }
  if (level === 'town') return town(place, province, known);
  if (!within) return { problem: 'Thousands of barangays share a name, so the city or municipality is needed.' };
  const parent = town(within, province, known);
  if ('problem' in parent) return parent;
  const name = `${place}, ${parent.place.name}`;
  return { place: { slug: slugify(name), name, level, region: parent.place.region } };
}

/* ------------------------------------------------------- Working out a list */

export type Held = { row: number; name: string; reason: string };
type Ready = {
  row: number;
  name: string;
  place: Place | null;
  district: string | null;
  party: string | null;
  startedOn: string | null;
  endedOn: string | null;
  isCurrent: boolean;
  personId: string | null;
  replaces: { termId: string; name: string }[];
};
export type Plan = Awaited<ReturnType<typeof planOfficials>>;

/** Reads the list and works out what adding it would do. Changes nothing. */
export async function planOfficials(versionId: string, m: Mapping, conn: Conn = db) {
  const [office] = await conn.select().from(t.offices).where(eq(t.offices.code, m.office));
  if (!office) throw new AppError(422, 'Choose an office from the list.', { office: 'Choose an office.' });
  const level = placeLevel(m.office);
  if (level && !m.place) throw new AppError(422, 'Say which column holds the place.', { place: 'Choose a column.' });
  if ((level === 'town' || level === 'barangay') && !m.province)
    throw new AppError(422, 'Say which column holds the province.', { province: 'Choose a column. For Metro Manila it can say Metro Manila or NCR.' });
  if (level === 'barangay' && !m.within) throw new AppError(422, 'Say which column holds the city or municipality.', { within: 'Choose a column.' });

  const [rows, places, terms] = await Promise.all([
    conn
      .select({ n: t.datasetRows.rowNumber, data: t.datasetRows.data })
      .from(t.datasetRows)
      .where(eq(t.datasetRows.versionId, versionId))
      .orderBy(asc(t.datasetRows.rowNumber)),
    conn.select().from(t.jurisdictions),
    conn
      .select({
        id: t.terms.id,
        personId: t.terms.personId,
        officeId: t.terms.officeId,
        startedOn: t.terms.startedOn,
        isCurrent: t.terms.isCurrent,
        verification: t.terms.verification,
        name: t.people.fullName,
        place: t.jurisdictions.slug,
      })
      .from(t.terms)
      .innerJoin(t.people, eq(t.people.id, t.terms.personId))
      .leftJoin(t.jurisdictions, eq(t.jurisdictions.id, t.terms.jurisdictionId)),
  ]);
  const known: Known = new Map(places.map((p) => [p.slug, { id: p.id, name: p.name, level: p.level, region: p.regionCode }]));
  const fold = (s: string) => unaccent(s).toLowerCase();
  // With no shared ID, the same name is the same person only within the same place, or the same national office.
  const here = (name: string, place: string | null, officeId: string) => `${fold(name)}|${place ?? officeId}`;
  const people = new Map<string, string>();
  const holders = new Map<string, typeof terms>();
  for (const x of terms) {
    people.set(here(x.name, x.place, x.officeId), x.personId);
    if (x.officeId !== office.id) continue;
    const seat = x.place ?? '';
    holders.set(seat, [...(holders.get(seat) ?? []), x]);
  }

  const text = (r: Row, col: string | undefined) => (col ? collapse(String(r[col] ?? '')) : '');
  const held: Held[] = [];
  const ready: Ready[] = [];
  const seen = new Set<string>();
  let onFile = 0;
  let repeated = 0;

  for (const { n, data } of rows) {
    const raw = text(data, m.name);
    const name = personName(raw, text(data, m.given));
    const hold = (reason: string) => held.push({ row: n, name: name ?? raw, reason });
    if (!name) {
      hold('No name is given. The seat may be vacant.');
      continue;
    }
    // Party names are often initials, so their capitals stay.
    const word = (col: string | undefined) => (level === 'party_list' ? text(data, col) : mixedCase(text(data, col)));
    const at = findPlace(level, { place: word(m.place), within: word(m.within), province: word(m.province) }, known);
    if (at && 'problem' in at) {
      hold(at.problem);
      continue;
    }
    const [startText, endText] = [text(data, m.start), text(data, m.end)];
    const startedOn = startText ? toIsoDate(startText) : m.startedOn || null;
    const endedOn = endText ? toIsoDate(endText) : null;
    if ((startText && !startedOn) || (endText && !endedOn)) {
      hold(`The date “${startText && !startedOn ? startText : endText}” is not clear. Use a form like 2025-06-30.`);
      continue;
    }
    if (startedOn && endedOn && endedOn < startedOn) {
      hold('The term ends before it starts.');
      continue;
    }
    const place = at?.place ?? null;
    const isCurrent = !endedOn || endedOn >= new Date().toISOString().slice(0, 10);
    const key = `${here(name, place?.slug ?? null, office.id)}|${startedOn ?? ''}`;
    if (seen.has(key)) {
      repeated++;
      continue;
    }
    seen.add(key);

    const seat = holders.get(place?.slug ?? '') ?? [];
    if (seat.some((x) => fold(x.name) === fold(name) && (!startedOn || !x.startedOn || x.startedOn === startedOn))) {
      onFile++;
      continue;
    }
    const others = isCurrent && ONE_SEAT.has(m.office) ? seat.filter((x) => x.isCurrent && fold(x.name) !== fold(name)) : [];
    const checked = others.find((x) => x.verification !== 'unverified_import');
    if (checked) {
      hold(`A reviewer confirmed ${checked.name} for this seat. Change that record by hand if it is out of date.`);
      continue;
    }
    if (others.length && m.replace !== 'yes') {
      hold(`${others.map((x) => x.name).join(' and ')} is on file for this seat.`);
      continue;
    }
    ready.push({
      row: n,
      name,
      place,
      district: text(data, m.district) || null,
      party: text(data, m.party) || null,
      startedOn,
      endedOn,
      isCurrent,
      personId: people.get(here(name, place?.slug ?? null, office.id)) ?? null,
      replaces: others.map((x) => ({ termId: x.id, name: x.name })),
    });
  }

  // Two people for one seat: neither is added until someone finds out which is right.
  if (ONE_SEAT.has(m.office)) {
    const claims = new Map<string, Ready[]>();
    for (const r of ready.filter((x) => x.isCurrent)) claims.set(r.place?.slug ?? '', [...(claims.get(r.place?.slug ?? '') ?? []), r]);
    for (const group of claims.values()) {
      if (group.length < 2) continue;
      for (const r of group) {
        ready.splice(ready.indexOf(r), 1);
        held.push({ row: r.row, name: r.name, reason: `The list names ${group.length} people for this seat: ${group.map((x) => x.name).join(' and ')}.` });
      }
    }
    held.sort((a, b) => a.row - b.row);
  }
  return { office, rows: rows.length, ready, held, onFile, repeated };
}

/** Counts why rows were held back, with the names taken out so that alike reasons group together. */
export function heldReasons(held: Held[]) {
  const by = new Map<string, number>();
  for (const h of held) {
    const kind = h.reason
      .replace(/^.+ is on file for this seat\.$/, 'Someone else is on file for this seat.')
      .replace(/^A reviewer confirmed .+$/, 'A reviewer confirmed someone else for this seat.')
      .replace(/^The list names .+$/, 'The list names more than one person for the same seat.')
      .replace(/ “.*”/, '');
    by.set(kind, (by.get(kind) ?? 0) + 1);
  }
  return [...by].sort((a, b) => b[1] - a[1]);
}

/* ---------------------------------------------------------------- Adding it */

const chunks = <T>(list: T[], size = 500) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Adds the rows that are ready. Runs again without harm: people already on file are left alone. */
export async function addOfficials(versionId: string, m: Mapping, by: Actor) {
  const [v] = await db
    .select({ version: t.datasetVersions, dataset: t.datasets, sourceUrl: t.sources.url })
    .from(t.datasetVersions)
    .innerJoin(t.datasets, eq(t.datasets.id, t.datasetVersions.datasetId))
    .innerJoin(t.sources, eq(t.sources.id, t.datasets.sourceId))
    .where(eq(t.datasetVersions.id, versionId));
  if (!v || v.version.state !== 'loaded' || v.dataset.target === 'contracts')
    throw new AppError(422, 'Officials can only be added from a list that has loaded.');

  return db.transaction(async (tx) => {
    // One import at a time, so two of them cannot add the same person.
    await tx.execute(sql`select pg_advisory_xact_lock(724412)`);
    const plan = await planOfficials(versionId, m, tx);
    const { office, ready, held } = plan;
    if (!ready.length) throw new AppError(422, 'No row in this list is ready to add.');
    const doc = await registerDocument(
      {
        slug: `roster-${v.dataset.slug}`,
        title: v.dataset.title,
        kind: 'roster',
        sourceId: v.dataset.sourceId,
        url: v.dataset.url ?? v.sourceUrl,
        rights: 'link_only',
        summary: 'A list of officials that staff obtained from the publisher and loaded from a file.',
        topics: ['roster'],
      },
      by,
      { publish: true },
      tx,
    );
    const note = `Added from “${v.dataset.title}”, version ${v.version.version}`;

    // Places
    const newPlaces = new Map(ready.flatMap((r) => (r.place && !r.place.known ? [[r.place.slug, r.place] as const] : [])));
    for (const part of chunks([...newPlaces.values()]))
      await tx
        .insert(t.jurisdictions)
        .values(part.map((p) => ({ slug: p.slug, name: p.name, level: p.level, regionCode: p.region })))
        .onConflictDoNothing();
    const placeId = new Map((await tx.select({ slug: t.jurisdictions.slug, id: t.jurisdictions.id }).from(t.jurisdictions)).map((p) => [p.slug, p.id]));

    // People
    const before = await tx.select({ id: t.people.id, name: t.people.fullName, slug: t.people.slug }).from(t.people);
    const slugs = new Set(before.map((p) => p.slug));
    const freeSlug = (r: Ready) => {
      const options = [slugify(r.name), slugify(`${r.name} ${r.place?.name ?? office.title}`)];
      const slug = options.find((s) => s && !slugs.has(s)) ?? `${options[1]}-${crypto.randomUUID().slice(0, 6)}`;
      slugs.add(slug);
      return slug;
    };
    // One person may appear twice in a list, once per term.
    const added = new Map<string, string>();
    const newPeople: (typeof t.people.$inferInsert & { id: string })[] = [];
    const personOf = new Map<Ready, string>();
    for (const r of ready) {
      const key = `${nameKey(r.name)}|${r.name.toLowerCase()}|${r.place?.slug ?? ''}`;
      let id = r.personId ?? added.get(key);
      if (!id) {
        id = crypto.randomUUID();
        added.set(key, id);
        newPeople.push({
          id,
          slug: freeSlug(r),
          fullName: r.name,
          sortName: sortNameOf(r.name),
          state: 'published',
          verification: 'unverified_import',
          createdBy: by.id,
        });
      }
      personOf.set(r, id);
    }
    for (const part of chunks(newPeople)) {
      const rows = await tx.insert(t.people).values(part).returning();
      await tx.insert(t.recordVersions).values(
        rows.map(({ search: _search, ...r }: Record<string, unknown>) => ({
          recordType: 'person' as const,
          recordId: r['id'] as string,
          version: 1,
          snapshot: { ...r, citations: [] },
          changeNote: note,
          changedBy: by.id,
        })),
      );
    }

    // Earlier holders of the same seats. Why they left is not guessed.
    const ended = [...new Map(ready.flatMap((r) => r.replaces.map((x) => [x.termId, x] as const))).keys()];
    for (const part of chunks(ended)) {
      await tx
        .update(t.terms)
        .set({ isCurrent: false, endReason: 'A newer list names someone else. The end date is not recorded.', updatedAt: new Date() })
        .where(inArray(t.terms.id, part));
      await versionTerms(part, `Replaced on “${v.dataset.title}”, version ${v.version.version}`, by, tx);
    }

    // Terms of office, each citing the list and its row
    const termOf = new Map(ready.map((r) => [r, crypto.randomUUID() as string]));
    for (const part of chunks(ready)) {
      await tx.insert(t.terms).values(
        part.map((r) => ({
          id: termOf.get(r)!,
          personId: personOf.get(r)!,
          officeId: office.id,
          jurisdictionId: r.place ? (r.place.known ?? placeId.get(r.place.slug)!) : null,
          district: r.district,
          party: r.party,
          startedOn: r.startedOn,
          endedOn: r.endedOn,
          isCurrent: r.isCurrent,
          state: 'published' as const,
          verification: 'unverified_import' as const,
          createdBy: by.id,
        })),
      );
      await tx
        .insert(t.citations)
        .values(part.map((r) => ({ recordType: 'term' as const, recordId: termOf.get(r)!, documentId: doc.id, locator: `Row ${r.row}` })));
      await versionTerms(
        part.map((r) => termOf.get(r)!),
        note,
        by,
        tx,
      );
    }

    // The same name elsewhere is a question for a person. Records are never merged by software.
    const older = new Map<string, { id: string; name: string }[]>();
    for (const p of before) older.set(nameKey(p.name), [...(older.get(nameKey(p.name)) ?? []), p]);
    const matches = newPeople.flatMap((p) =>
      (older.get(nameKey(p.fullName)) ?? []).map((o) => ({
        leftType: 'person' as const,
        leftId: p.id,
        leftLabel: p.fullName,
        rightType: 'person',
        rightKey: o.id,
        rightLabel: o.name,
        score: 1,
        reasons: ['Same name after removing suffixes and nicknames'],
      })),
    );
    for (const part of chunks(matches)) await tx.insert(t.matchCandidates).values(part).onConflictDoNothing();

    const stats = {
      rows: plan.rows,
      people: newPeople.length,
      terms: ready.length,
      alreadyOnFile: plan.onFile,
      repeated: plan.repeated,
      heldBack: held.length,
      ended: ended.length,
      possibleMatches: matches.length,
    };
    const [last] = await tx
      .select({ step: t.datasetSteps.step })
      .from(t.datasetSteps)
      .where(eq(t.datasetSteps.versionId, versionId))
      .orderBy(desc(t.datasetSteps.step))
      .limit(1);
    await tx.insert(t.datasetSteps).values({
      versionId,
      step: (last?.step ?? 0) + 1,
      name: 'Add officials to the directory',
      detail: [
        `Added ${plural(ready.length, `term as ${inSentence(office.title)}`, `terms as ${inSentence(office.title)}`)}.`,
        plan.onFile && `${formatInt(plan.onFile)} already on file.`,
        held.length && `${formatInt(held.length)} held back as incomplete or in conflict.`,
      ]
        .filter(Boolean)
        .join(' '),
      rowsIn: plan.rows,
      rowsOut: ready.length,
    });
    await audit(by, 'roster.imported', { type: 'dataset', id: v.dataset.id }, { versionId, office: office.code, ...stats }, tx);
    return stats;
  });
}

/** Stores the current state of many terms at once, as snapshot() does for one. */
async function versionTerms(ids: string[], changeNote: string, by: Actor, conn: Conn) {
  const rows = await conn.select().from(t.terms).where(inArray(t.terms.id, ids));
  const cites = await conn
    .select({
      recordId: t.citations.recordId,
      documentId: t.citations.documentId,
      support: t.citations.support,
      locator: t.citations.locator,
      quote: t.citations.quote,
    })
    .from(t.citations)
    .where(and(eq(t.citations.recordType, 'term'), inArray(t.citations.recordId, ids)));
  const last = await conn
    .select({ id: t.recordVersions.recordId, v: sql<number>`max(${t.recordVersions.version})::int` })
    .from(t.recordVersions)
    .where(and(eq(t.recordVersions.recordType, 'term'), inArray(t.recordVersions.recordId, ids)))
    .groupBy(t.recordVersions.recordId);
  const lastOf = new Map(last.map((x) => [x.id, x.v]));
  await conn.insert(t.recordVersions).values(
    rows.map((r) => ({
      recordType: 'term' as const,
      recordId: r.id,
      version: (lastOf.get(r.id) ?? 0) + 1,
      snapshot: { ...r, citations: cites.filter((c) => c.recordId === r.id).map(({ recordId: _id, ...c }) => c) },
      changeNote,
      changedBy: by.id,
    })),
  );
}

import { and, eq, inArray, isNotNull, notInArray, sql } from 'drizzle-orm';
import { db, t, type Conn } from '../../db/client.ts';
import { regionOfPlace } from '../../domain/regions.ts';
import { nameKey, slugify, trigramSimilarity } from '../../lib/text.ts';
import { audit, type Actor } from '../audit.ts';
import { cite } from '../citations.ts';
import { AppError } from '../errors.ts';
import { snapshot } from '../records.ts';
import { addVersion, registerDocument } from './documents.ts';
import { politeFetch } from './fetch.ts';
import { links, plain, section, tables, templates, type WikiCell } from './wikitable.ts';

/**
 * Rosters of sitting officials. Official rosters at the Senate, House and
 * COMELEC refuse automated readers, so these come from Wikipedia lists that cite
 * them. Everything loaded here is labelled as imported and unchecked until a
 * reviewer compares it with an official roll.
 */
export type Entry = {
  name: string;
  link: string | null;
  office: string;
  place: string | null;
  placeLevel: 'province' | 'city' | 'party_list' | null;
  district: string | null;
  party: string | null;
  startedOn: string | null;
  endedOn: string | null;
  endReason: string | null;
  isCurrent: boolean;
  note: string | null;
  cocUrl: string | null;
  /** Part of the roster's footnote was left out for a person to review. */
  held?: boolean;
};

type RosterSpec = { page: string; title: string; office: string[]; read: (wikitext: string) => Entry[] };

const MONTH = 'January|February|March|April|May|June|July|August|September|October|November|December';
const pad = (n: string | number) => String(n).padStart(2, '0');
const wordDate = (s: string): string | null => {
  const m = new RegExp(`(${MONTH})\\s+(\\d{1,2}),\\s+(\\d{4})`).exec(s);
  return m ? `${m[3]}-${pad(MONTH.split('|').indexOf(m[1]!) + 1)}-${pad(m[2]!)}` : null;
};
const cellDate = (c: WikiCell | undefined): string | null => {
  if (!c) return null;
  const m = /\{\{(?:dts|date table sorting)\|(\d{4})\|(\d{1,2})\|(\d{1,2})/i.exec(c.raw);
  return m ? `${m[1]}-${pad(m[2]!)}-${pad(m[3]!)}` : wordDate(c.text);
};

const STATUS_WORDS = /\s*\(?\b(?:ad interim|acting|officer[- ]in[- ]charge)\b\)?\s*$/i;

function person(cell: WikiCell | undefined): { name: string; link: string | null } | null {
  if (!cell) return null;
  const [s] = templates(cell.raw, /^sortname$/i);
  if (s) {
    const pos = s.slice(1).filter((x) => !/^\w+=/.test(x));
    const name = plain(`${pos[0] ?? ''} ${pos[1] ?? ''}`);
    if (!name) return null;
    return { name, link: s.some((x) => /^nolink=/.test(x)) ? null : pos[2] || name };
  }
  const clean = (n: string) =>
    n
      .replace(/^(?:Dr|Atty|Engr|Gen)\.\s+/i, '')
      .replace(STATUS_WORDS, '')
      .trim();
  const l = links(cell.raw).find((x) => clean(x.label));
  if (l) return { name: clean(plain(l.label)), link: l.target };
  const name = clean(cell.text);
  return name && !/vacant/i.test(name) ? { name, link: null } : null;
}

const coc = (c: WikiCell | undefined) => /https:\/\/comelec\.gov\.ph\/[^\s|}]+\.pdf/i.exec(c?.raw ?? '')?.[0] ?? null;
const party = (c: WikiCell | undefined) => {
  if (!c) return null;
  // Link targets carry the full party name. Cells usually show only an acronym.
  const [l] = links(c.raw);
  const s = (l?.target ?? c.text).replace(/\s*\((?:Philippines|politician|political party)\)/i, '').trim();
  if (!s) return null;
  return /^independent/i.test(s) ? 'Independent' : /^nonpartisan/i.test(s) ? 'Nonpartisan' : s;
};

/** A footnote about these subjects is a finding about a person, so it is never imported as a published note. */
const HELD = /citizen|national(?:ity|ize)|charge|plunder|graft|case\b|convict|arrest|nullif|allegat|suspend|disqualif|perpetual|accus|warrant|expel/i;

/** Reads footnotes such as “took office on 3 June” or “resigned on 18 May”. */
function notesOf(raw: string) {
  const full = templates(raw, /^efn$/i)
    .flatMap((p) => p.slice(1).filter((x) => !/^(name|group)\s*=/.test(x)))
    .map(plain)
    .join(' ');
  const sentences = full.split(/(?<=[.!?])\s+(?=[A-Z])/).filter(Boolean);
  const kept = sentences.filter((x) => !HELD.test(x));
  const text = full;
  const ended = new RegExp(`(resigned|died|was expelled|expelled|was removed|vacated|suspended)[^.]*?((?:${MONTH})\\s+\\d{1,2},\\s+\\d{4})`, 'i').exec(text);
  const took = new RegExp(`took office on ((?:${MONTH})\\s+\\d{1,2},\\s+\\d{4})`, 'i').exec(text);
  const isEnd = ended && !/suspended/i.test(ended[1]!);
  return {
    text: kept.join(' ') || null,
    held: kept.length < sentences.length,
    endedOn: isEnd ? wordDate(ended[2]!) : null,
    endReason: isEnd ? ({ resigned: 'Resigned', died: 'Died in office' }[ended[1]!.toLowerCase()] ?? 'Expelled or removed') : null,
    startedOn: took ? wordDate(took[1]!) : null,
  };
}

const biggest = (all: WikiCell[][][]) => all.reduce((a, b) => (b.length > a.length ? b : a), [] as WikiCell[][]);

/** Values an entry has unless its roster says otherwise. */
const base = { place: null, placeLevel: null, district: null, endedOn: null, endReason: null, isCurrent: true, note: null, cocUrl: null } as const;

function readSenate(w: string): Entry[] {
  return biggest(tables(w).filter((x) => x[0]?.some((c) => c.text === 'Senator')))
    .slice(1)
    .flatMap((r) => {
      const p = person(r[1]);
      return p ? [{ ...base, ...p, office: 'senator', party: party(r[3]), startedOn: cellDate(r[9]) }] : [];
    });
}

function readLocal(office: string, level: 'province' | 'city') {
  return (w: string): Entry[] =>
    biggest(tables(w))
      .slice(1)
      .flatMap((r) => {
        const p = person(r[2]);
        const [place] = links(r[0]?.raw ?? '');
        if (!p || !place) return [];
        const n = notesOf(r[2]!.raw);
        return [
          {
            ...base,
            ...p,
            office,
            place: plain(place.label),
            placeLevel: level,
            party: party(r[4]),
            startedOn: cellDate(r[8]) ?? n.startedOn,
            note: n.text,
            held: n.held,
            cocUrl: coc(r[2]),
          },
        ];
      });
}

/** Members who left mid-term, from the page's own table of changes. */
export function readDepartures(w: string) {
  const out = new Map<string, { on: string | null; reason: string }>();
  const s = section(w, /^Changes in membership$/i);
  for (const grid of tables(s))
    for (const row of grid) {
      const who = row
        .map((c) => links(c.raw)[0]?.target)
        .find((x) => x && !/district|party|Partido|Coalition|election|politician|partylist|party-list/i.test(x));
      const at = row.findIndex((c) => /^(resigned|died|expelled|appointed|removed|disqualified|suspended|unseated)/i.test(c.text));
      if (!who || at < 0 || /^suspended/i.test(row[at]!.text)) continue;
      const on =
        [...row.slice(0, at)]
          .reverse()
          .map((c) => wordDate(c.text))
          .find(Boolean) ?? null;
      const words = row[at]!.text.replace(/\s*[;(].*$/, '').slice(0, 120);
      out.set(who, { on, reason: words });
    }
  return out;
}

function readHouse(w: string): Entry[] {
  const members = section(w, /^Members$/i);
  const grid = biggest(tables(section(members, /^House of Representatives$/i)));
  const left = readDepartures(w);
  return grid.slice(1).flatMap((r) => {
    const p = person(r[2]);
    if (!p) return [];
    const isPartyList = /party-list/i.test(r[0]!.text);
    const n = notesOf(r[2]!.raw + (r[4]?.raw ?? ''));
    const gone = p.link ? left.get(p.link) : undefined;
    const endedOn = n.endedOn ?? gone?.on ?? null;
    const org = r[4]?.text.replace(/\s*\(.*$/, '') || null;
    return [
      {
        ...base,
        ...p,
        office: isPartyList ? 'party_list_representative' : 'district_representative',
        place: isPartyList ? org : r[0]!.text,
        placeLevel: isPartyList
          ? 'party_list'
          : /city|manila|makati|taguig|pasig|antipolo|caloocan|marikina|para|valenzuela|las pi|muntin|malabon|navotas|pasay|mandaluyong|san juan|calamba|santa rosa|bi[nñ]an|san jose del monte|cagayan de oro|iligan|lapu|mandaue|baguio|butuan|general santos|bacolod/i.test(
                r[0]!.text,
              )
            ? 'city'
            : 'province',
        district: isPartyList ? null : r[1]!.text,
        party: isPartyList ? org : party(r[4]),
        startedOn: n.startedOn ?? '2025-06-30',
        endedOn,
        endReason: n.endReason ?? gone?.reason ?? null,
        isCurrent: !endedOn && !gone,
        note: /took office|resigned|died|elected/i.test(n.text ?? '') ? n.text : null,
        held: n.held,
      } satisfies Entry,
    ];
  });
}

const CABINET_OFFICE = 'cabinet_secretary';
function readCabinet(w: string): Entry[] {
  const [grid = []] = tables(w);
  return grid.flatMap((r) => {
    const cell = r[1];
    const p = person(cell);
    const post = r[2]?.text;
    const start = r.length > 5 ? cellDate(r[r.length - 1]) : null;
    if (!p || !post || !start) return [];
    return [
      {
        ...base,
        ...p,
        office: CABINET_OFFICE,
        party: null,
        startedOn: start,
        district: post,
        note: /ad interim/i.test(cell!.text + cell!.raw) ? 'Ad interim appointment, subject to confirmation.' : null,
      },
    ];
  });
}

/** Presidents and vice presidents, past and present. Spanned rows repeat, so keep one entry per term. */
function readHeads(office: string) {
  return (w: string): Entry[] => {
    const out = new Map<string, Entry>();
    for (const r of biggest(tables(w)).slice(1)) {
      const p = person(r[2]);
      const start = cellDate(r[3]);
      if (!p || !start) continue;
      const end = cellDate(r[4]);
      const reason = /removed from office/i.test(r[4]!.raw)
        ? 'Removed from office'
        : /died in office/i.test(r[4]!.raw)
          ? 'Died in office'
          : /succeeded/i.test(r[4]!.raw)
            ? 'Succeeded to the presidency'
            : null;
      const key = `${p.link}|${start}`;
      if (!out.has(key))
        out.set(key, { ...base, ...p, office, party: party(r[7]), startedOn: start, endedOn: end, endReason: end ? reason : null, isCurrent: !end });
    }
    return [...out.values()];
  };
}

export const ROSTERS: Record<string, RosterSpec> = {
  presidents: { page: 'List of presidents of the Philippines', title: 'Presidents of the Philippines', office: ['president'], read: readHeads('president') },
  vice_presidents: {
    page: 'List of vice presidents of the Philippines',
    title: 'Vice presidents of the Philippines',
    office: ['vice_president'],
    read: readHeads('vice_president'),
  },
  senate: { page: 'List of current senators of the Philippines', title: 'Current senators of the Philippines', office: ['senator'], read: readSenate },
  house: {
    page: '20th Congress of the Philippines',
    title: '20th Congress of the Philippines: members',
    office: ['district_representative', 'party_list_representative'],
    read: readHouse,
  },
  governors: {
    page: 'List of current Philippine governors',
    title: 'Current provincial governors',
    office: ['governor'],
    read: readLocal('governor', 'province'),
  },
  vice_governors: {
    page: 'List of current Philippine vice governors',
    title: 'Current provincial vice governors',
    office: ['vice_governor'],
    read: readLocal('vice_governor', 'province'),
  },
  city_mayors: {
    page: 'List of current Philippine city mayors',
    title: 'Current mayors of independent cities',
    office: ['mayor'],
    read: readLocal('mayor', 'city'),
  },
  cabinet: { page: 'Cabinet of the Philippines', title: 'Current Cabinet of the Philippines', office: [CABINET_OFFICE], read: readCabinet },
};

const API = 'https://en.wikipedia.org/w/api.php';
async function api<T>(params: Record<string, string>): Promise<T> {
  const url = `${API}?${new URLSearchParams({ format: 'json', formatversion: '2', maxlag: '5', ...params })}`;
  for (let attempt = 0; attempt < 5; attempt++) {
    const got = await politeFetch(url);
    if (got.status === 200) {
      const body = JSON.parse(Buffer.from(got.bytes).toString('utf8')) as T & { error?: { code: string } };
      if (body.error?.code !== 'maxlag') return body;
    }
    // Wikipedia asks readers to slow down. Wait as long as it says, then try again.
    const wait = Math.max(got.retryAfterMs, 5000 * 2 ** attempt);
    if (wait > 180_000) break;
    if (attempt < 4) await new Promise((r) => setTimeout(r, wait));
  }
  throw new AppError(422, 'Wikipedia asked us to slow down. Try again later.');
}

async function wikidataIds(titles: string[]): Promise<Map<string, { id: string; title: string }>> {
  const out = new Map<string, { id: string; title: string }>();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const r = await api<{
      query?: {
        normalized?: { from: string; to: string }[];
        redirects?: { from: string; to: string }[];
        pages?: { title: string; pageprops?: { wikibase_item?: string; disambiguation?: string } }[];
      };
    }>({ action: 'query', prop: 'pageprops', ppprop: 'wikibase_item|disambiguation', redirects: '1', titles: batch.join('|') });
    const step = new Map([...(r.query?.normalized ?? []), ...(r.query?.redirects ?? [])].map((x) => [x.from, x.to]));
    const pages = new Map((r.query?.pages ?? []).map((p) => [p.title, p.pageprops]));
    for (const original of batch) {
      let title = original;
      for (let g = 0; g < 3 && step.has(title); g++) title = step.get(title)!;
      const props = pages.get(title);
      if (props?.wikibase_item && props.disambiguation === undefined) out.set(original, { id: props.wikibase_item, title });
    }
  }
  return out;
}

export async function syncRoster(key: string, by: Actor) {
  const spec = ROSTERS[key];
  if (!spec) throw new AppError(422, 'Unknown roster.');
  const [source] = await db.select().from(t.sources).where(eq(t.sources.slug, 'wikipedia'));
  if (!source) throw new AppError(422, 'Register the Wikipedia source first.');

  const page = await api<{ parse: { title: string; revid: number; wikitext: string } }>({
    action: 'parse',
    page: spec.page,
    prop: 'wikitext|revid',
    redirects: '1',
  });
  const { wikitext, revid, title } = page.parse;
  const entries = spec.read(wikitext);
  if (entries.length < 10)
    throw new AppError(422, `Only ${entries.length} entries were read from “${title}”. The page layout may have changed, so nothing was saved.`);
  const permalink = `https://en.wikipedia.org/w/index.php?title=${encodeURIComponent(title.replace(/ /g, '_'))}&oldid=${revid}`;

  const doc = await registerDocument(
    {
      slug: `roster-${key.replace(/_/g, '-')}`,
      title: `${spec.title} (Wikipedia)`,
      kind: 'roster',
      sourceId: source.id,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
      rights: 'open_license',
      summary: 'A volunteer-edited list that cites official pages. Used because the official rosters refuse automated reading.',
      topics: ['roster'],
    },
    by,
    { publish: true },
  );
  await addVersion(doc.id, { bytes: Buffer.from(wikitext, 'utf8'), contentType: 'text/plain; charset=utf-8', from: permalink }, by);

  const ids = await wikidataIds([...new Set(entries.flatMap((e) => (e.link ? [e.link] : [])))]);
  const offices = new Map((await db.select().from(t.offices)).map((o) => [o.code, o]));
  const stats = {
    entries: entries.length,
    created: 0,
    updated: 0,
    ended: 0,
    possibleDuplicates: 0,
    footnotesHeld: entries.filter((e) => e.held).map((e) => e.name),
  };

  await db.transaction(async (tx) => {
    const seenTerms: string[] = [];
    for (const e of entries) {
      const office = offices.get(e.office);
      if (!office) throw new AppError(422, `Unknown office ${e.office}.`);
      const wd = e.link ? ids.get(e.link) : undefined;
      const jurisdictionId = e.place && e.placeLevel ? await ensurePlace(e.place, e.placeLevel, tx) : null;
      const p = await ensurePerson(e, wd, by, tx);
      if (p.isNew) stats.created++;
      stats.possibleDuplicates += p.possible;

      const [term] = await tx
        .select()
        .from(t.terms)
        .where(
          and(
            eq(t.terms.personId, p.id),
            eq(t.terms.officeId, office.id),
            e.startedOn ? eq(t.terms.startedOn, e.startedOn) : sql`${t.terms.startedOn} is null`,
          ),
        );
      const values = {
        jurisdictionId,
        district: e.district,
        party: e.party,
        endedOn: e.endedOn,
        endReason: e.endReason,
        isCurrent: e.isCurrent,
        note: e.note,
        cocUrl: e.cocUrl,
      };
      if (!term) {
        const [row] = await tx
          .insert(t.terms)
          .values({
            personId: p.id,
            officeId: office.id,
            startedOn: e.startedOn,
            ...values,
            state: 'published',
            verification: 'unverified_import',
            createdBy: by.id,
          })
          .returning({ id: t.terms.id });
        await cite('term', row!.id, [{ documentId: doc.id }], tx);
        await snapshot('term', row!.id, `Imported from ${title}, revision ${revid}`, by, tx);
        seenTerms.push(row!.id);
      } else {
        seenTerms.push(term.id);
        const changed = (Object.keys(values) as (keyof typeof values)[]).some((k) => (term[k] ?? null) !== (values[k] ?? null));
        if (changed) {
          // A reviewed record goes back to the imported state, because its facts are new.
          await tx
            .update(t.terms)
            .set({ ...values, verification: 'unverified_import', updatedAt: new Date() })
            .where(eq(t.terms.id, term.id));
          await snapshot('term', term.id, `Updated from ${title}, revision ${revid}`, by, tx);
          stats.updated++;
        }
      }
    }
    // Someone who dropped off a current roster is no longer listed as serving. The reason is not guessed.
    const officeIds = spec.office.map((c) => offices.get(c)!.id);
    const gone = await tx
      .select({ id: t.terms.id })
      .from(t.terms)
      .where(
        and(
          inArray(t.terms.officeId, officeIds),
          eq(t.terms.isCurrent, true),
          notInArray(t.terms.id, seenTerms),
          eq(t.terms.verification, 'unverified_import'),
        ),
      );
    for (const g of gone) {
      await tx
        .update(t.terms)
        .set({ isCurrent: false, endReason: 'No longer on the roster. The end date is not recorded.', updatedAt: new Date() })
        .where(eq(t.terms.id, g.id));
      await snapshot('term', g.id, `Not listed in ${title}, revision ${revid}`, by, tx);
      stats.ended++;
    }
    await audit(by, 'roster.synced', { type: 'document', id: doc.id }, { key, revid, ...stats }, tx);
  });
  return stats;
}

async function ensurePlace(name: string, level: 'province' | 'city' | 'party_list', conn: Conn) {
  const slug = level === 'party_list' ? `party-list-${slugify(name)}` : slugify(name);
  const [found] = await conn.select({ id: t.jurisdictions.id }).from(t.jurisdictions).where(eq(t.jurisdictions.slug, slug));
  if (found) return found.id;
  const [row] = await conn
    .insert(t.jurisdictions)
    .values({ slug, name, level, regionCode: level === 'party_list' ? null : regionOfPlace(name) })
    .returning({ id: t.jurisdictions.id });
  return row!.id;
}

export const sortNameOf = (name: string) => {
  const words = name.trim().split(/\s+/);
  const suffix = /^(jr\.?|sr\.?|ii|iii|iv)$/i.test(words.at(-1) ?? '') ? ` ${words.pop()}` : '';
  const last = words.pop() ?? '';
  const particle = /^(de|del|dela|la|los|san|sta\.?|santa)$/i;
  let family = last;
  while (words.length > 1 && particle.test(words.at(-1)!)) family = `${words.pop()} ${family}`;
  return `${family}${suffix}, ${words.join(' ')}`.replace(/, $/, '');
};

async function ensurePerson(e: Entry, wd: { id: string; title: string } | undefined, by: Actor, conn: Conn) {
  if (wd) {
    const [hit] = await conn.select({ id: t.people.id }).from(t.people).where(eq(t.people.wikidataId, wd.id));
    if (hit) return { id: hit.id, isNew: false, possible: 0 };
  }
  const baseSlug = slugify(e.name);
  // Without a shared identifier, the same name counts as the same person only within the same place.
  if (!wd) {
    const placeSlug = e.place ? slugify(e.place) : '';
    const [hit] = await conn
      .select({ id: t.people.id })
      .from(t.people)
      .innerJoin(t.terms, eq(t.terms.personId, t.people.id))
      .leftJoin(t.jurisdictions, eq(t.jurisdictions.id, t.terms.jurisdictionId))
      .where(and(eq(sql`lower(${t.people.fullName})`, e.name.toLowerCase()), placeSlug ? eq(t.jurisdictions.slug, placeSlug) : undefined))
      .limit(1);
    if (hit) return { id: hit.id, isNew: false, possible: 0 };
  }
  const [taken] = await conn.select({ id: t.people.id }).from(t.people).where(eq(t.people.slug, baseSlug));
  let slug = taken ? `${baseSlug}-${slugify(e.place ?? e.office)}` : baseSlug;
  if (taken) {
    const [again] = await conn.select({ id: t.people.id }).from(t.people).where(eq(t.people.slug, slug));
    if (again) slug = `${slug}-${crypto.randomUUID().slice(0, 4)}`;
  }
  const [row] = await conn
    .insert(t.people)
    .values({
      slug,
      fullName: e.name,
      sortName: sortNameOf(e.name),
      wikidataId: wd?.id ?? null,
      wikipediaTitle: wd?.title ?? null,
      aliases: wd && wd.title.replace(/\s*\(.*\)$/, '') !== e.name ? [wd.title.replace(/\s*\(.*\)$/, '')] : [],
      state: 'published',
      verification: 'unverified_import',
      createdBy: by.id,
    })
    .returning({ id: t.people.id });
  await snapshot('person', row!.id, 'Added from a public roster', by, conn);
  const possible = await proposeMatches(row!.id, e.name, conn);
  return { id: row!.id, isNew: true, possible };
}

/** Lists look-alike names for a person to judge. Records are never merged automatically. */
async function proposeMatches(id: string, name: string, conn: Conn) {
  const near = await conn
    .select({ id: t.people.id, name: t.people.fullName, wikidataId: t.people.wikidataId })
    .from(t.people)
    .where(and(sql`${t.people.id} <> ${id}`, sql`similarity(hayag_unaccent(${t.people.fullName}), hayag_unaccent(${name})) > 0.72`));
  let n = 0;
  for (const m of near) {
    const same = nameKey(m.name) === nameKey(name);
    const score = Math.round(trigramSimilarity(m.name, name) * 100) / 100;
    await conn
      .insert(t.matchCandidates)
      .values({
        leftType: 'person',
        leftId: id,
        leftLabel: name,
        rightType: 'person',
        rightKey: m.id,
        rightLabel: m.name,
        score,
        reasons: [same ? 'Same name after removing suffixes and nicknames' : 'Names are spelled almost the same'],
      })
      .onConflictDoNothing();
    n++;
  }
  return n;
}

export const currentOfficials = () =>
  db
    .select({ n: sql<number>`count(distinct ${t.terms.personId})::int` })
    .from(t.terms)
    .where(and(eq(t.terms.isCurrent, true), isNotNull(t.terms.officeId)));

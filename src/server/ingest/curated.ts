import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { and, eq, isNull, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { db, t, type Conn } from '../../db/client.ts';
import { regionOfPlace } from '../../domain/regions.ts';
import * as V from '../../domain/vocab.ts';
import { env } from '../../lib/env.ts';
import { slugify } from '../../lib/text.ts';
import { audit, type Actor } from '../audit.ts';
import { cite, type CitationInput } from '../citations.ts';
import { AppError } from '../errors.ts';
import { snapshot, submitForReview } from '../records.ts';
import { registerDocument, retrieve } from './documents.ts';
import { checkDisclosure } from '../disclosures.ts';
import { sortNameOf } from './rosters.ts';

/**
 * Loads the files in data/curated and data/research. Reference material is
 * published as imported. Every finding about a person goes to the review queue
 * and stays private until people sign it off. Existing records are never overwritten.
 */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Cite = z.object({
  doc: z.string(),
  support: z.enum(['supports', 'contradicts', 'context']).default('supports'),
  locator: z.string().optional(),
  quote: z.string().optional(),
});
const cites = z.array(Cite).min(1);

export const SourceFile = z.array(
  z.object({
    slug: z.string(),
    name: z.string(),
    organization: z.string(),
    kind: z.enum(V.SOURCE_KIND_KEYS),
    url: z.url(),
    holds: z.string(),
    accessNote: z.string().optional(),
    limitations: z.string().optional(),
    license: z.string().optional(),
  }),
);
export const OfficeFile = z.array(
  z.object({
    code: z.string(),
    title: z.string(),
    plural: z.string(),
    branch: z.enum(['executive', 'legislative', 'local', 'judicial']),
    isElective: z.boolean(),
    citizenshipRule: z.string(),
    citizenshipBasis: z.string(),
    seats: z.number().int().nullable(),
  }),
);
export const DocumentFile = z.array(
  z.object({
    slug: z.string(),
    title: z.string(),
    kind: z.enum(V.DOCUMENT_KIND_KEYS),
    source: z.string(),
    url: z.url(),
    officialUrl: z.url().optional(),
    docketNo: z.string().optional(),
    documentDate: day.optional(),
    publishedOn: day.optional(),
    rights: z.enum(V.RIGHTS_KEYS),
    summary: z.string(),
    legalContext: z.string().optional(),
    topics: z.array(z.string()).default([]),
  }),
);
export const PeopleFile = z.array(
  z.object({
    slug: z.string(),
    name: z.string(),
    aliases: z.array(z.string()).default([]),
    wikidataId: z.string().optional(),
    /** True only when the roster itself is the source. Everyone else waits for review with their first record. */
    publish: z.boolean().default(false),
    terms: z
      .array(
        z.object({
          office: z.string(),
          place: z.string().optional(),
          placeLevel: z.enum(['province', 'city', 'municipality', 'party_list']).optional(),
          region: z.string().optional(),
          district: z.string().optional(),
          party: z.string().optional(),
          startedOn: day.nullable(),
          endedOn: day.optional(),
          endReason: z.string().optional(),
          isCurrent: z.boolean().default(false),
          note: z.string().optional(),
          cites,
        }),
      )
      .default([]),
    /** Adds a note and sources to a term a roster already created, for example when sources disagree on a date. */
    termNotes: z.array(z.object({ office: z.string(), startedOn: day, note: z.string(), cites })).default([]),
  }),
);
export const CitizenshipFile = z.array(
  z.object({
    person: z.string(),
    finding: z.enum(V.CITIZENSHIP_FINDING_KEYS),
    country: z.string().optional(),
    statement: z.string(),
    officeSought: z.string().optional(),
    decidedOn: day.optional(),
    legalEffect: z.string(),
    limits: z.string(),
    evidence: z.enum(V.EVIDENCE_KEYS),
    cites,
  }),
);
export const OrganizationFile = z.array(
  z.object({
    slug: z.string(),
    name: z.string(),
    kind: z.enum(['company', 'agency', 'court', 'party', 'nonprofit', 'international']),
    aliases: z.array(z.string()).default([]),
    contractorKey: z.string().optional(),
    note: z.string().optional(),
    publish: z.boolean().default(false),
  }),
);
export const CaseFile = z.array(
  z.object({
    slug: z.string(),
    title: z.string(),
    docketNo: z.string().optional(),
    forum: z.string(),
    type: z.enum(V.CASE_TYPE_KEYS),
    stage: z.enum(V.CASE_STAGE_KEYS),
    stageAsOf: day,
    summary: z.string(),
    limits: z.string(),
    amount: z.number().optional(),
    amountNote: z.string().optional(),
    evidence: z.enum(V.EVIDENCE_KEYS),
    isInternational: z.boolean().default(false),
    parties: z.array(
      z.object({
        person: z.string().optional(),
        organization: z.string().optional(),
        role: z.enum(['accused', 'respondent', 'petitioner', 'complainant', 'named']),
        stage: z.enum(V.CASE_STAGE_KEYS).optional(),
        note: z.string().optional(),
      }),
    ),
    events: z.array(
      z.object({
        on: day,
        precision: z.enum(['day', 'month', 'year']).default('day'),
        kind: z.enum(V.CASE_EVENT_KIND_KEYS),
        stageAfter: z.enum(V.CASE_STAGE_KEYS).optional(),
        title: z.string(),
        detail: z.string().optional(),
        evidence: z.enum(V.EVIDENCE_KEYS),
        cites,
      }),
    ),
    cites,
  }),
);
export const DisclosureFile = z.array(
  z.object({
    person: z.string(),
    asOf: day,
    totalAssets: z.number().optional(),
    totalLiabilities: z.number().optional(),
    netWorth: z.number(),
    isJoint: z.boolean().default(false),
    interests: z.array(z.string()).default([]),
    note: z.string().optional(),
    evidence: z.enum(V.EVIDENCE_KEYS),
    cites,
  }),
);
export const RelationshipFile = z.array(
  z.object({
    subject: z.string(),
    object: z.string(),
    kind: z.enum(V.RELATIONSHIP_KIND_KEYS),
    basis: z.enum(V.RELATIONSHIP_BASIS_KEYS),
    statement: z.string(),
    startedOn: day.optional(),
    endedOn: day.optional(),
    evidence: z.enum(V.EVIDENCE_KEYS),
    cites,
  }),
);

const FILES = {
  sources: SourceFile,
  offices: OfficeFile,
  documents: DocumentFile,
  people: PeopleFile,
  organizations: OrganizationFile,
  citizenship: CitizenshipFile,
  cases: CaseFile,
  disclosures: DisclosureFile,
  relationships: RelationshipFile,
} as const;

/**
 * Reads one kind of record from both folders. data/curated is public with the
 * code. data/research holds findings nobody has signed off yet, so git ignores
 * it and a fresh copy of the project has none.
 */
export async function readCurated<K extends keyof typeof FILES>(name: K): Promise<z.infer<(typeof FILES)[K]>> {
  const all: unknown[] = [];
  for (const folder of ['data/curated', env().RESEARCH_DIR]) {
    const file = path.join(folder, `${name}.json`);
    const raw = await readFile(path.resolve(file), 'utf8').catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return '[]';
      throw e;
    });
    const parsed = FILES[name].safeParse(JSON.parse(raw));
    if (!parsed.success) throw new Error(`${file}: ${z.prettifyError(parsed.error)}`);
    all.push(...parsed.data);
  }
  return all as z.infer<(typeof FILES)[K]>;
}

export async function loadReference() {
  for (const s of await readCurated('sources')) {
    const { accessNote = null, limitations = null, license = null, ...rest } = s;
    const values = { ...rest, accessNote, limitations, license };
    await db.insert(t.sources).values(values).onConflictDoUpdate({ target: t.sources.slug, set: values });
  }
  for (const [i, o] of (await readCurated('offices')).entries())
    await db
      .insert(t.offices)
      .values({ ...o, sort: i + 1 })
      .onConflictDoUpdate({ target: t.offices.code, set: { ...o, sort: i + 1 } });
}

/**
 * Laws, decisions and rosters publish as reference records. News reports name
 * people and repeat claims, so each stays private until a record that cites it
 * has been approved.
 */
export const publishesOnImport = (kind: V.DocumentKind) => kind !== 'news';

/** Registers laws, decisions and reports, then reads each one. A failed read is reported, not hidden. */
export async function loadDocuments(by: Actor, log: (line: string) => void = () => {}) {
  const sources = new Map((await db.select().from(t.sources)).map((s) => [s.slug, s.id]));
  const failed: { slug: string; reason: string }[] = [];
  let read = 0;
  for (const d of await readCurated('documents')) {
    const { source, ...rest } = d;
    const sourceId = sources.get(source);
    if (!sourceId) throw new Error(`Document ${d.slug} names an unknown source: ${source}`);
    const doc = await registerDocument({ ...rest, sourceId }, by, { publish: publishesOnImport(d.kind) });
    const [has] = await db.select({ id: t.documentVersions.id }).from(t.documentVersions).where(eq(t.documentVersions.documentId, doc.id)).limit(1);
    if (has) continue;
    try {
      await retrieve(doc.id, by);
      read++;
      log(`read ${d.slug}`);
    } catch (e) {
      failed.push({ slug: d.slug, reason: e instanceof Error ? e.message : String(e) });
      log(`not read ${d.slug}`);
    }
  }
  return { read, failed };
}

export async function loadFindings(by: Actor) {
  const docs = new Map((await db.select({ slug: t.documents.slug, id: t.documents.id }).from(t.documents)).map((d) => [d.slug, d.id]));
  const toCites = (list: z.infer<typeof cites>): CitationInput[] =>
    list.map((c) => {
      const documentId = docs.get(c.doc);
      if (!documentId) throw new Error(`Unknown document in a citation: ${c.doc}`);
      return { documentId, support: c.support, locator: c.locator, quote: c.quote };
    });
  const made = { people: 0, organizations: 0, citizenship: 0, cases: 0, events: 0, disclosures: 0, relationships: 0 };

  await db.transaction(async (tx) => {
    for (const p of await readCurated('people')) if (await addPerson(p, toCites, by, tx)) made.people++;
    for (const o of await readCurated('organizations')) {
      const { publish, contractorKey = null, note = null, ...rest } = o;
      const [row] = await tx
        .insert(t.organizations)
        .values({ ...rest, contractorKey, note, ...status(publish), createdBy: by.id })
        .onConflictDoNothing()
        .returning({ id: t.organizations.id });
      if (!row) continue;
      await snapshot('organization', row.id, 'Added from research files', by, tx);
      made.organizations++;
    }

    for (const c of await readCurated('citizenship')) {
      const personId = await personBySlug(c.person, tx);
      const { person: _p, cites: list, ...rest } = c;
      const [same] = await tx
        .select({ id: t.citizenshipRecords.id })
        .from(t.citizenshipRecords)
        .where(
          and(
            eq(t.citizenshipRecords.personId, personId),
            eq(t.citizenshipRecords.finding, c.finding),
            c.decidedOn ? eq(t.citizenshipRecords.decidedOn, c.decidedOn) : isNull(t.citizenshipRecords.decidedOn),
          ),
        );
      if (same) continue;
      const [row] = await tx
        .insert(t.citizenshipRecords)
        .values({ ...rest, personId, createdBy: by.id })
        .returning({ id: t.citizenshipRecords.id });
      await finish('citizenship', row!.id, toCites(list), by, tx);
      made.citizenship++;
    }

    for (const c of await readCurated('cases')) {
      const { parties, events, cites: list, amount, ...rest } = c;
      const [row] = await tx
        .insert(t.cases)
        .values({ ...rest, amount: amount === undefined ? null : String(amount), createdBy: by.id })
        .onConflictDoNothing()
        .returning({ id: t.cases.id });
      if (!row) continue;
      for (const p of parties)
        await tx.insert(t.caseParties).values({
          caseId: row.id,
          personId: p.person ? await personBySlug(p.person, tx) : null,
          organizationId: p.organization ? await orgBySlug(p.organization, tx) : null,
          role: p.role,
          stage: p.stage ?? c.stage,
          note: p.note ?? null,
        });
      for (const e of events) {
        const { on, cites: eventCites, ...ev } = e;
        const [x] = await tx
          .insert(t.caseEvents)
          .values({ ...ev, caseId: row.id, occurredOn: on, createdBy: by.id })
          .returning({ id: t.caseEvents.id });
        await cite('case_event', x!.id, toCites(eventCites), tx);
        await snapshot('case_event', x!.id, 'Added from research files', by, tx);
        made.events++;
      }
      // Events are reviewed together with their case, so only the case enters the queue.
      await finish('case', row.id, toCites(list), by, tx);
      made.cases++;
    }

    for (const d of await readCurated('disclosures')) {
      const { person, cites: list, totalAssets, totalLiabilities, netWorth, ...rest } = d;
      const money = {
        totalAssets: totalAssets === undefined ? null : totalAssets.toFixed(2),
        totalLiabilities: totalLiabilities === undefined ? null : totalLiabilities.toFixed(2),
        netWorth: netWorth.toFixed(2),
      };
      const [row] = await tx
        .insert(t.disclosures)
        .values({ ...rest, ...money, checks: checkDisclosure(money), personId: await personBySlug(person, tx), createdBy: by.id })
        .onConflictDoNothing()
        .returning({ id: t.disclosures.id });
      if (!row) continue;
      await finish('disclosure', row.id, toCites(list), by, tx);
      made.disclosures++;
    }

    for (const r of await readCurated('relationships')) {
      const { subject, object, cites: list, ...rest } = r;
      const a = await entity(subject, tx);
      const b = await entity(object, tx);
      const [row] = await tx
        .insert(t.relationships)
        .values({ ...rest, subjectType: a.type, subjectId: a.id, objectType: b.type, objectId: b.id, createdBy: by.id })
        .onConflictDoNothing()
        .returning({ id: t.relationships.id });
      if (!row) continue;
      await finish('relationship', row.id, toCites(list), by, tx);
      made.relationships++;
    }
    await audit(by, 'research.loaded', null, made, tx);
  });
  return made;
}

const status = (publish: boolean) =>
  publish ? ({ state: 'published', verification: 'unverified_import' } as const) : ({ state: 'pending_review', verification: 'awaiting_review' } as const);

async function finish(type: 'citizenship' | 'case' | 'disclosure' | 'relationship', id: string, list: CitationInput[], by: Actor, conn: Conn) {
  await cite(type, id, list, conn);
  await snapshot(type, id, 'Added from research files', by, conn);
  await submitForReview(type, id, 'New record from research files', by, conn);
}

async function addPerson(p: z.infer<typeof PeopleFile>[number], toCites: (c: z.infer<typeof cites>) => CitationInput[], by: Actor, conn: Conn) {
  const found = async (where: SQL) => (await conn.select({ id: t.people.id, aliases: t.people.aliases }).from(t.people).where(where))[0];
  const known = (p.wikidataId ? await found(eq(t.people.wikidataId, p.wikidataId)) : undefined) ?? (await found(eq(t.people.slug, p.slug)));
  let id = known?.id;
  const isNew = !id;
  const added = known ? p.aliases.filter((a) => !known.aliases.includes(a)) : [];
  if (known && added.length) {
    await conn
      .update(t.people)
      .set({ aliases: [...known.aliases, ...added], updatedAt: new Date() })
      .where(eq(t.people.id, known.id));
    await snapshot('person', known.id, 'Other names added from research files', by, conn);
  }
  if (!id) {
    const [row] = await conn
      .insert(t.people)
      .values({
        slug: p.slug,
        fullName: p.name,
        sortName: sortNameOf(p.name),
        aliases: p.aliases,
        wikidataId: p.wikidataId ?? null,
        ...status(p.publish),
        createdBy: by.id,
      })
      .returning({ id: t.people.id });
    id = row!.id;
    await snapshot('person', id, 'Added from research files', by, conn);
  }
  for (const term of p.terms) {
    const [office] = await conn.select({ id: t.offices.id }).from(t.offices).where(eq(t.offices.code, term.office));
    if (!office) throw new Error(`Unknown office ${term.office} for ${p.slug}`);
    const [same] = await conn
      .select({ id: t.terms.id })
      .from(t.terms)
      .where(
        and(eq(t.terms.personId, id), eq(t.terms.officeId, office.id), term.startedOn ? eq(t.terms.startedOn, term.startedOn) : isNull(t.terms.startedOn)),
      );
    if (same) continue;
    const { cites: list, office: _o, place, placeLevel, region, ...rest } = term;
    let jurisdictionId: string | null = null;
    if (place && placeLevel) {
      const slug = placeLevel === 'party_list' ? `party-list-${slugify(place)}` : slugify(place);
      const values = { slug, name: place, level: placeLevel, regionCode: region ?? regionOfPlace(place) };
      const [j] = await conn
        .insert(t.jurisdictions)
        .values(values)
        .onConflictDoUpdate({ target: t.jurisdictions.slug, set: { slug } })
        .returning({ id: t.jurisdictions.id });
      jurisdictionId = j!.id;
    }
    const [row] = await conn
      .insert(t.terms)
      .values({ ...rest, personId: id, officeId: office.id, jurisdictionId, ...status(p.publish), createdBy: by.id })
      .returning({ id: t.terms.id });
    await cite('term', row!.id, toCites(list), conn);
    await snapshot('term', row!.id, 'Added from research files', by, conn);
  }
  for (const n of p.termNotes) {
    const [term] = await conn
      .select({ id: t.terms.id, note: t.terms.note })
      .from(t.terms)
      .innerJoin(t.offices, eq(t.offices.id, t.terms.officeId))
      .where(and(eq(t.terms.personId, id), eq(t.offices.code, n.office), eq(t.terms.startedOn, n.startedOn)));
    if (!term || term.note === n.note) continue;
    await conn.update(t.terms).set({ note: n.note, updatedAt: new Date() }).where(eq(t.terms.id, term.id));
    await cite('term', term.id, toCites(n.cites), conn);
    await snapshot('term', term.id, 'Note added from research files', by, conn);
  }
  return isNew;
}

async function personBySlug(slug: string, conn: Conn) {
  const [p] = await conn.select({ id: t.people.id }).from(t.people).where(eq(t.people.slug, slug));
  if (!p) throw new AppError(422, `No person has the slug ${slug}. Load the rosters first.`);
  return p.id;
}
async function orgBySlug(slug: string, conn: Conn) {
  const [o] = await conn.select({ id: t.organizations.id }).from(t.organizations).where(eq(t.organizations.slug, slug));
  if (!o) throw new AppError(422, `No organization has the slug ${slug}.`);
  return o.id;
}
/** Relationship ends are written as `person:slug`, `organization:slug` or `case:slug`. */
async function entity(ref: string, conn: Conn): Promise<{ type: 'person' | 'organization' | 'case'; id: string }> {
  const [type, slug = ''] = ref.split(':');
  if (type === 'person') return { type, id: await personBySlug(slug, conn) };
  if (type === 'organization') return { type, id: await orgBySlug(slug, conn) };
  if (type === 'case') {
    const [c] = await conn.select({ id: t.cases.id }).from(t.cases).where(eq(t.cases.slug, slug));
    if (c) return { type, id: c.id };
  }
  throw new AppError(422, `Unknown relationship end: ${ref}`);
}

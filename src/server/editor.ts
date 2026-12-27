import { and, asc, eq, inArray } from 'drizzle-orm';
import { db, t, type Conn } from '../db/client.ts';
import type { Proposal, ProposedCitation, ProposedParty } from '../db/schema.ts';
import { REGIONS, regionOfPlace } from '../domain/regions.ts';
import * as V from '../domain/vocab.ts';
import { formatDate, formatPeso } from '../lib/format.ts';
import { slugify } from '../lib/text.ts';
import { audit } from './audit.ts';
import { actorOf, type SessionUser } from './auth.ts';
import { checkDisclosure } from './disclosures.ts';
import { AppError } from './errors.ts';
import { sortNameOf } from './ingest/rosters.ts';
import { readRecord, snapshot, submitForReview, tableOf } from './records.ts';
import { applyProposal } from './review.ts';

/**
 * One editor for every kind of record. Each kind lists its fields once. The
 * form, the checks and the review screen are all drawn from that list.
 *
 * Saving never publishes. A new record waits for review. A change to a
 * published record is kept as a proposal, and readers see the old text until
 * the proposal is approved.
 */
export const EDITABLE = ['person', 'term', 'citizenship', 'disclosure', 'case', 'case_event', 'relationship', 'organization', 'document'] as const;
export type EditableType = (typeof EDITABLE)[number];
export const isEditable = (s: string | undefined): s is EditableType => (EDITABLE as readonly string[]).includes(s ?? '');

type Option = { value: string; label: string };
export type FieldDef = {
  name: string;
  label: string;
  /** `person`, `case` and `entity` take a record’s short name from its address. */
  kind: 'text' | 'url' | 'area' | 'date' | 'money' | 'select' | 'check' | 'list' | 'person' | 'case' | 'entity';
  hint?: string;
  required?: boolean;
  options?: readonly Option[];
  max?: number;
};

const opts = (o: Record<string, string | { label: string }>): Option[] =>
  Object.entries(o).map(([value, l]) => ({ value, label: typeof l === 'string' ? l : l.label }));
const evidence: FieldDef = { name: 'evidence', label: 'Strongest kind of source', kind: 'select', required: true, options: opts(V.EVIDENCE) };
const person: FieldDef = { name: 'personId', label: 'Official', kind: 'person', required: true, hint: 'Start typing a name and pick from the list.' };
export const PARTY_ROLES = ['accused', 'respondent', 'petitioner', 'complainant', 'named'] as const;
const ORG_KINDS = {
  company: 'Company',
  agency: 'Government agency',
  court: 'Court or tribunal',
  party: 'Political party',
  nonprofit: 'Nonprofit',
  international: 'International body',
};
const PLACE_LEVELS = { province: 'Province', city: 'City', municipality: 'Municipality', barangay: 'Barangay', party_list: 'Party list' };

export const FIELDS: Record<EditableType, FieldDef[]> = {
  person: [
    { name: 'fullName', label: 'Name', kind: 'text', required: true, max: 160 },
    { name: 'sortName', label: 'Name for sorting', kind: 'text', max: 160, hint: 'Family name first. Leave empty to work it out from the name.' },
    { name: 'aliases', label: 'Other names', kind: 'list', hint: 'One on each line.' },
    { name: 'wikidataId', label: 'Wikidata number', kind: 'text', max: 20, hint: 'Such as Q457865. It keeps two people with one name apart.' },
  ],
  term: [
    person,
    { name: 'officeId', label: 'Office', kind: 'select', required: true },
    { name: 'placeName', label: 'Place or party list', kind: 'text', max: 120, hint: 'Leave empty for a national office.' },
    { name: 'placeLevel', label: 'Kind of place', kind: 'select', options: opts(PLACE_LEVELS) },
    {
      name: 'placeRegion',
      label: 'Region',
      kind: 'select',
      options: REGIONS.map((r) => ({ value: r.code, label: r.name })),
      hint: 'Needed for a city or municipality we do not have yet.',
    },
    { name: 'district', label: 'District', kind: 'text', max: 60 },
    { name: 'party', label: 'Party', kind: 'text', max: 120 },
    { name: 'startedOn', label: 'Start', kind: 'date' },
    { name: 'endedOn', label: 'End', kind: 'date' },
    { name: 'endReason', label: 'Reason for leaving', kind: 'text', max: 300 },
    { name: 'isCurrent', label: 'In office now', kind: 'check' },
    { name: 'note', label: 'Note for readers', kind: 'area', max: 2000 },
  ],
  citizenship: [
    person,
    {
      name: 'finding',
      label: 'Finding',
      kind: 'select',
      required: true,
      options: opts(V.CITIZENSHIP_FINDING),
      hint: 'Birthplace, ancestry, residence, property or family ties alone never support a finding.',
    },
    { name: 'country', label: 'Other country', kind: 'text', max: 80 },
    { name: 'statement', label: 'What the source establishes', kind: 'area', required: true, max: 2000 },
    { name: 'officeSought', label: 'Office at issue', kind: 'text', max: 200 },
    { name: 'decidedOn', label: 'Decided on', kind: 'date' },
    { name: 'legalEffect', label: 'What it means in law', kind: 'area', required: true, max: 2000 },
    { name: 'limits', label: 'What it does not show', kind: 'area', required: true, max: 2000 },
    evidence,
  ],
  disclosure: [
    person,
    { name: 'asOf', label: 'As of', kind: 'date', required: true },
    { name: 'totalAssets', label: 'Total assets, in pesos', kind: 'money', hint: 'Leave empty when the source does not state it.' },
    { name: 'totalLiabilities', label: 'Total liabilities, in pesos', kind: 'money', hint: 'Leave empty when the source does not state it.' },
    { name: 'netWorth', label: 'Net worth, in pesos', kind: 'money', required: true, hint: 'Copy the figure the source states, also when the sum is wrong.' },
    { name: 'isJoint', label: 'Joint filing with a spouse', kind: 'check' },
    { name: 'interests', label: 'Declared business interests', kind: 'list', hint: 'One on each line. Leave out addresses and names of children.' },
    { name: 'note', label: 'Note for readers', kind: 'area', max: 2000 },
    evidence,
  ],
  case: [
    { name: 'title', label: 'Title', kind: 'text', required: true, max: 200 },
    { name: 'docketNo', label: 'Docket number', kind: 'text', max: 120 },
    { name: 'forum', label: 'Court or body', kind: 'text', required: true, max: 160 },
    { name: 'type', label: 'Kind of case', kind: 'select', required: true, options: opts(V.CASE_TYPE) },
    {
      name: 'stage',
      label: 'Stage',
      kind: 'select',
      required: true,
      options: opts(V.CASE_STAGE),
      hint: 'Use the furthest stage a source documents. A complaint is not a charge.',
    },
    { name: 'stageAsOf', label: 'Stage as of', kind: 'date', required: true },
    {
      name: 'summary',
      label: 'Summary',
      kind: 'area',
      required: true,
      max: 4000,
      hint: 'Say who alleges, files or decides. Never state an allegation as a fact.',
    },
    { name: 'limits', label: 'What it does not show', kind: 'area', required: true, max: 2000 },
    { name: 'amount', label: 'Amount at issue, in pesos', kind: 'money' },
    { name: 'amountNote', label: 'What the amount is', kind: 'text', max: 300 },
    { name: 'isInternational', label: 'Another country or international body is involved', kind: 'check' },
    evidence,
  ],
  case_event: [
    { name: 'caseId', label: 'Case', kind: 'case', required: true, hint: 'Start typing its title and pick from the list.' },
    { name: 'occurredOn', label: 'Date', kind: 'date', required: true },
    {
      name: 'precision',
      label: 'How exact the date is',
      kind: 'select',
      required: true,
      options: opts({ day: 'Exact day', month: 'Month only', year: 'Year only' }),
    },
    { name: 'kind', label: 'Kind of event', kind: 'select', required: true, options: opts(V.CASE_EVENT_KIND) },
    { name: 'stageAfter', label: 'Stage after this', kind: 'select', options: opts(V.CASE_STAGE) },
    { name: 'title', label: 'What happened', kind: 'text', required: true, max: 240 },
    { name: 'detail', label: 'Detail', kind: 'area', max: 2000 },
    evidence,
  ],
  relationship: [
    { name: 'subject', label: 'From', kind: 'entity', required: true, hint: 'Pick an official, organization or case from the list.' },
    { name: 'kind', label: 'Relationship', kind: 'select', required: true, options: opts(V.RELATIONSHIP_KIND) },
    { name: 'object', label: 'To', kind: 'entity', required: true },
    { name: 'basis', label: 'Basis', kind: 'select', required: true, options: opts(V.RELATIONSHIP_BASIS) },
    { name: 'statement', label: 'What the source says', kind: 'area', required: true, max: 1000 },
    { name: 'startedOn', label: 'Start', kind: 'date' },
    { name: 'endedOn', label: 'End', kind: 'date' },
    evidence,
  ],
  organization: [
    { name: 'name', label: 'Name', kind: 'text', required: true, max: 200 },
    { name: 'kind', label: 'Kind', kind: 'select', required: true, options: opts(ORG_KINDS) },
    { name: 'aliases', label: 'Other names', kind: 'list', hint: 'One on each line.' },
    {
      name: 'contractorKey',
      label: 'Contractor license key',
      kind: 'text',
      max: 60,
      hint: 'Such as lic:15906. It links the company to its public works contracts.',
    },
    { name: 'note', label: 'Note for readers', kind: 'area', max: 2000 },
  ],
  document: [
    { name: 'title', label: 'Title', kind: 'text', required: true, max: 300, hint: 'The title the publisher gives it.' },
    { name: 'kind', label: 'Kind of document', kind: 'select', required: true, options: opts(V.DOCUMENT_KIND) },
    { name: 'sourceId', label: 'Where we read it', kind: 'select', required: true, hint: 'Missing from the list? Someone who manages sources can add it.' },
    { name: 'url', label: 'Address of the document', kind: 'url', required: true, max: 1000 },
    { name: 'officialUrl', label: 'Address at the issuing body', kind: 'url', max: 1000, hint: 'Only when it differs from the address above.' },
    { name: 'docketNo', label: 'Docket or reference number', kind: 'text', max: 120 },
    { name: 'documentDate', label: 'Date on the document', kind: 'date' },
    { name: 'publishedOn', label: 'Date published', kind: 'date' },
    {
      name: 'rights',
      label: 'Copyright',
      kind: 'select',
      required: true,
      options: opts(V.RIGHTS),
      hint: 'This decides whether readers can open our copy. Choose link only when unsure.',
    },
    { name: 'summary', label: 'Summary in our own words', kind: 'area', max: 2000 },
    { name: 'legalContext', label: 'Legal context', kind: 'area', max: 2000 },
    { name: 'topics', label: 'Topics', kind: 'list', hint: 'One on each line.' },
  ],
};

const officeOptions = (): Promise<Option[]> => db.select({ value: t.offices.id, label: t.offices.title }).from(t.offices).orderBy(asc(t.offices.sort));

export const sourceOptions = (): Promise<Option[]> => db.select({ value: t.sources.id, label: t.sources.name }).from(t.sources).orderBy(asc(t.sources.name));

/** The field list with choices that come from the database filled in. */
export async function fieldsFor(type: EditableType): Promise<FieldDef[]> {
  if (type !== 'term' && type !== 'document') return FIELDS[type];
  const [name, options] = type === 'term' ? ['officeId', await officeOptions()] : ['sourceId', await sourceOptions()];
  return FIELDS[type].map((f) => (f.name === name ? { ...f, options } : f));
}

/* ------------------------------------------------ References by short name */

const refTable = (kind: string) =>
  kind === 'person' ? t.people : kind === 'organization' ? t.organizations : kind === 'case' ? t.cases : kind === 'document' ? t.documents : null;

async function findRef(kind: string, slug: string, conn: Conn = db): Promise<string | null> {
  const table = refTable(kind);
  if (!table) return null;
  const [r] = await conn.select({ id: table.id }).from(table).where(eq(table.slug, slug));
  return r?.id ?? null;
}
async function slugOf(kind: string, id: unknown): Promise<string> {
  const table = refTable(kind);
  if (!table || typeof id !== 'string') return '';
  const [r] = await db.select({ slug: table.slug }).from(table).where(eq(table.id, id));
  return r?.slug ?? '';
}

/** Choices for the type-ahead lists. The value is the short name, the label is what people recognize. */
export async function refLists(kinds: ReadonlySet<'person' | 'case' | 'entity' | 'document'>) {
  const live = [...V.PUBLIC_STATES, 'pending_review', 'draft'] as V.RecordState[];
  const want = (k: 'person' | 'case' | 'entity') => kinds.has(k) || (k !== 'entity' && kinds.has('entity'));
  const [people, cases, organizations, documents] = await Promise.all([
    want('person')
      ? db.select({ slug: t.people.slug, label: t.people.fullName }).from(t.people).where(inArray(t.people.state, live)).orderBy(asc(t.people.sortName))
      : [],
    want('case') ? db.select({ slug: t.cases.slug, label: t.cases.title }).from(t.cases).where(inArray(t.cases.state, live)).orderBy(asc(t.cases.title)) : [],
    kinds.has('entity')
      ? db
          .select({ slug: t.organizations.slug, label: t.organizations.name })
          .from(t.organizations)
          .where(inArray(t.organizations.state, live))
          .orderBy(asc(t.organizations.name))
      : [],
    kinds.has('document')
      ? db
          .select({ slug: t.documents.slug, label: t.documents.title })
          .from(t.documents)
          .where(inArray(t.documents.state, live))
          .orderBy(asc(t.documents.title))
      : [],
  ]);
  return { people, cases, organizations, documents };
}

/* ------------------------------------------------------- Reading the form */

export type Raw = Record<string, string>;
export type Parsed = { values: Record<string, unknown>; citations: ProposedCitation[]; parties: ProposedParty[]; errors: Record<string, string> };
export const MAX_CITES = 12;
export const MAX_PARTIES = 20;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (v: string) => DAY.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

export function isWebAddress(v: string) {
  try {
    const u = new URL(v);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password;
  } catch {
    return false;
  }
}

export async function parseRecord(type: EditableType, raw: Raw): Promise<Parsed> {
  const values: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const f of await fieldsFor(type)) {
    const v = (raw[f.name] ?? '').trim();
    if (f.kind === 'check') {
      values[f.name] = raw[f.name] === 'on';
      continue;
    }
    if (!v) {
      if (f.required) errors[f.name] = f.kind === 'select' ? 'Choose one.' : 'Fill this in.';
      else if (f.kind === 'list') values[f.name] = [];
      else values[f.name] = null;
      continue;
    }
    if (f.max && v.length > f.max) errors[f.name] = `Use ${f.max} characters or fewer.`;
    else if (f.kind === 'date') {
      if (isDay(v)) values[f.name] = v;
      else errors[f.name] = 'Enter a real date.';
    } else if (f.kind === 'money') {
      const n = v.replace(/[₱,\s]/g, '');
      if (/^-?\d{1,15}(\.\d{1,2})?$/.test(n)) values[f.name] = Number(n).toFixed(2);
      else errors[f.name] = 'Enter an amount such as 1250000.00.';
    } else if (f.kind === 'url') {
      if (isWebAddress(v)) values[f.name] = v;
      else errors[f.name] = 'Enter a full web address that starts with https:// or http://.';
    } else if (f.kind === 'list')
      values[f.name] = v
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 60);
    else if (f.kind === 'select') {
      if (f.options?.some((o) => o.value === v)) values[f.name] = v;
      else errors[f.name] = 'Choose one from the list.';
    } else if (f.kind === 'person' || f.kind === 'case') {
      const id = await findRef(f.kind, v);
      if (id) values[f.name] = id;
      else errors[f.name] = 'Pick one from the list.';
    } else if (f.kind === 'entity') {
      const [kind = '', slug = ''] = v.split(':');
      const id = kind === 'document' ? null : await findRef(kind, slug);
      if (id) Object.assign(values, { [`${f.name}Type`]: kind, [`${f.name}Id`]: id });
      else errors[f.name] = 'Pick one from the list.';
    } else values[f.name] = v;
  }

  const citations: ProposedCitation[] = [];
  for (let i = 0; i < MAX_CITES; i++) {
    const slug = (raw[`cite.${i}.doc`] ?? '').trim();
    const quote = (raw[`cite.${i}.quote`] ?? '').trim();
    if (!slug && !quote) continue;
    const [doc] = await db.select({ id: t.documents.id }).from(t.documents).where(eq(t.documents.slug, slug));
    if (!doc) {
      errors[`cite.${i}.doc`] = slug ? 'No document has that short name. Register it first.' : 'Name the document this quote comes from.';
      continue;
    }
    const support = raw[`cite.${i}.support`];
    citations.push({
      documentId: doc.id,
      support: support === 'contradicts' || support === 'context' ? support : 'supports',
      locator: (raw[`cite.${i}.locator`] ?? '').trim().slice(0, 200) || null,
      quote: quote.slice(0, 2000) || null,
    });
  }

  const parties: ProposedParty[] = [];
  if (type === 'case')
    for (let i = 0; i < MAX_PARTIES; i++) {
      const v = (raw[`party.${i}.ref`] ?? '').trim();
      if (!v) continue;
      const [kind = '', slug = ''] = v.split(':');
      const id = kind === 'person' || kind === 'organization' ? await findRef(kind, slug) : null;
      if (!id) {
        errors[`party.${i}.ref`] = 'Pick one from the list.';
        continue;
      }
      const stage = raw[`party.${i}.stage`];
      parties.push({
        personId: kind === 'person' ? id : null,
        organizationId: kind === 'organization' ? id : null,
        role: (PARTY_ROLES as readonly string[]).includes(raw[`party.${i}.role`] ?? '') ? raw[`party.${i}.role`]! : 'named',
        stage: stage && Object.hasOwn(V.CASE_STAGE, stage) ? stage : String(values['stage'] ?? 'allegation'),
        note: (raw[`party.${i}.note`] ?? '').trim().slice(0, 300) || null,
      });
    }

  await finishValues(type, values, errors);
  return { values, citations, parties, errors };
}

/** Rules that involve more than one field, and values the software works out itself. */
async function finishValues(type: EditableType, values: Record<string, unknown>, errors: Record<string, string>) {
  if (type === 'person') {
    values['sortName'] ??= values['fullName'] ? sortNameOf(String(values['fullName'])) : null;
    if (values['wikidataId'] && !/^Q\d{1,12}$/.test(String(values['wikidataId']))) errors['wikidataId'] = 'A Wikidata number starts with Q.';
  }
  if (type === 'disclosure' && values['netWorth'])
    values['checks'] = checkDisclosure({
      totalAssets: (values['totalAssets'] as string | null) ?? null,
      totalLiabilities: (values['totalLiabilities'] as string | null) ?? null,
      netWorth: String(values['netWorth']),
    });
  const start = values['startedOn'];
  const end = values['endedOn'];
  if (typeof start === 'string' && typeof end === 'string' && end < start) errors['endedOn'] = 'The end is before the start.';
  if (type === 'relationship' && values['subjectId'] && values['subjectId'] === values['objectId']) errors['object'] = 'Pick two different records.';
  if (type === 'term') {
    const { placeName, placeLevel, placeRegion } = values;
    for (const k of ['placeName', 'placeLevel', 'placeRegion']) delete values[k];
    if (values['isCurrent'] && end) errors['isCurrent'] = 'Someone with an end date is not in office now.';
    if (!placeName) values['jurisdictionId'] = null;
    else if (!placeLevel) errors['placeLevel'] = 'Choose the kind of place.';
    else if (!Object.keys(errors).length) {
      const name = String(placeName);
      const level = placeLevel as keyof typeof PLACE_LEVELS;
      const base = level === 'party_list' ? `party-list-${slugify(name)}` : slugify(name);
      const same = and(eq(t.jurisdictions.level, level), eq(t.jurisdictions.name, name));
      const [found] = await db.select({ id: t.jurisdictions.id }).from(t.jurisdictions).where(same);
      if (found) values['jurisdictionId'] = found.id;
      else {
        const regionCode = level === 'party_list' ? null : ((placeRegion as string | null) ?? regionOfPlace(name));
        if (level !== 'party_list' && !regionCode) {
          errors['placeRegion'] = 'Choose the region of this place.';
          return;
        }
        const [taken] = await db.select({ id: t.jurisdictions.id }).from(t.jurisdictions).where(eq(t.jurisdictions.slug, base));
        const [row] = await db
          .insert(t.jurisdictions)
          .values({ slug: taken ? `${base}-${level}-${regionCode ?? ''}` : base, name, level, regionCode })
          .returning({ id: t.jurisdictions.id });
        values['jurisdictionId'] = row!.id;
      }
    }
  }
}

/* ------------------------------------------------------- Filling the form */

/** Turns a record, or the changes proposed to it, back into form text. */
export async function toForm(type: EditableType, record: Record<string, unknown>, citations: ProposedCitation[], parties: ProposedParty[]): Promise<Raw> {
  const out: Raw = {};
  for (const f of FIELDS[type]) {
    const v = record[f.name];
    if (f.kind === 'person' || f.kind === 'case') out[f.name] = await slugOf(f.kind, v);
    else if (f.kind === 'entity') {
      const kind = String(record[`${f.name}Type`] ?? '');
      const slug = await slugOf(kind, record[`${f.name}Id`]);
      out[f.name] = slug ? `${kind}:${slug}` : '';
    } else if (f.kind === 'check') out[f.name] = v ? 'on' : '';
    else if (Array.isArray(v)) out[f.name] = v.join('\n');
    else out[f.name] = v === null || v === undefined ? '' : String(v);
  }
  if (type === 'term' && typeof record['jurisdictionId'] === 'string') {
    const [j] = await db.select().from(t.jurisdictions).where(eq(t.jurisdictions.id, record['jurisdictionId']));
    Object.assign(out, { placeName: j?.name ?? '', placeLevel: j?.level ?? '', placeRegion: j?.regionCode ?? '' });
  }
  const docs = citations.length
    ? new Map(
        (
          await db
            .select({ id: t.documents.id, slug: t.documents.slug })
            .from(t.documents)
            .where(
              inArray(
                t.documents.id,
                citations.map((c) => c.documentId),
              ),
            )
        ).map((d) => [d.id, d.slug]),
      )
    : new Map<string, string>();
  citations.forEach((c, i) =>
    Object.assign(out, {
      [`cite.${i}.doc`]: docs.get(c.documentId) ?? '',
      [`cite.${i}.support`]: c.support,
      [`cite.${i}.locator`]: c.locator ?? '',
      [`cite.${i}.quote`]: c.quote ?? '',
    }),
  );
  for (const [i, p] of parties.entries())
    Object.assign(out, {
      [`party.${i}.ref`]: p.personId ? `person:${await slugOf('person', p.personId)}` : `organization:${await slugOf('organization', p.organizationId)}`,
      [`party.${i}.role`]: p.role,
      [`party.${i}.stage`]: p.stage,
      [`party.${i}.note`]: p.note ?? '',
    });
  return out;
}

export async function currentParts(type: EditableType, id: string): Promise<Proposal & { parties: ProposedParty[] }> {
  const citations = await db
    .select({ documentId: t.citations.documentId, support: t.citations.support, locator: t.citations.locator, quote: t.citations.quote })
    .from(t.citations)
    .where(and(eq(t.citations.recordType, type), eq(t.citations.recordId, id)))
    .orderBy(asc(t.citations.createdAt));
  const parties =
    type === 'case'
      ? await db
          .select({
            personId: t.caseParties.personId,
            organizationId: t.caseParties.organizationId,
            role: t.caseParties.role,
            stage: t.caseParties.stage,
            note: t.caseParties.note,
          })
          .from(t.caseParties)
          .where(eq(t.caseParties.caseId, id))
      : [];
  return { values: await readRecord(type, id), citations, parties };
}

/** Field names and values in words, for the review screen. */
export async function describe(type: EditableType, record: Record<string, unknown>): Promise<{ name: string; label: string; text: string }[]> {
  const raw = await toForm(type, record, [], []);
  const out: { name: string; label: string; text: string }[] = [];
  for (const f of await fieldsFor(type)) {
    const v = raw[f.name] ?? '';
    let text = v;
    if (f.kind === 'check') text = v ? 'Yes' : 'No';
    else if (!v) text = 'Not stated';
    else if (f.kind === 'select') text = f.options?.find((o) => o.value === v)?.label ?? v;
    else if (f.kind === 'money') text = formatPeso(v);
    else if (f.kind === 'date') text = formatDate(v);
    else if (f.kind === 'person' || f.kind === 'case' || f.kind === 'entity') text = await nameOf(f.kind === 'entity' ? v : `${f.kind}:${v}`);
    out.push({ name: f.name, label: f.label, text });
  }
  return out;
}

export async function nameOf(ref: string): Promise<string> {
  const [kind, slug = ''] = ref.split(':');
  const row =
    kind === 'person'
      ? (await db.select({ n: t.people.fullName }).from(t.people).where(eq(t.people.slug, slug)))[0]
      : kind === 'organization'
        ? (await db.select({ n: t.organizations.name }).from(t.organizations).where(eq(t.organizations.slug, slug)))[0]
        : (await db.select({ n: t.cases.title }).from(t.cases).where(eq(t.cases.slug, slug)))[0];
  return row?.n ?? slug;
}

/* ----------------------------------------------------------------- Saving */

const NAME_FIELD = { person: 'fullName', organization: 'name', case: 'title', document: 'title' } as const;

async function freeSlug(type: keyof typeof NAME_FIELD, name: string, conn: Conn) {
  const base = slugify(name) || type;
  for (let n = 1; n < 50; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!(await findRef(type, slug, conn))) return slug;
  }
  throw new AppError(409, 'Too many records share this name.');
}

/** Database rules that a form cannot check by itself, put in words. */
function explain(e: unknown): never {
  const code = (e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code;
  if (code === '23505') throw new AppError(409, 'We already have this record. Open that one and change it instead.');
  if (code === '23514') throw new AppError(422, 'Two of these values cannot both be true. Check the dates and amounts.');
  throw e;
}

export type SaveResult = { id: string; outcome: 'draft' | 'queued' | 'proposed' };

export async function saveRecord(
  type: EditableType,
  id: string | null,
  user: SessionUser,
  p: Parsed,
  input: { submit: boolean; reason: string },
): Promise<SaveResult> {
  const by = actorOf(user);
  const next: Proposal = { values: p.values, citations: p.citations, ...(type === 'case' ? { parties: p.parties } : {}) };
  const reason = input.reason.trim();
  try {
    return await db.transaction(async (tx) => {
      const before = id ? await readRecord(type, id, tx) : null;

      if (before && (before.state === 'published' || before.state === 'disputed')) {
        if (reason.length < 5)
          throw new AppError(422, 'Say what you are changing and why. Readers will see it in the history.', { reason: 'Required for a published record.' });
        await closeOpen(type, before.id, tx);
        await submitForReview(type, before.id, reason, by, tx, next);
        return { id: before.id, outcome: 'proposed' };
      }

      const state = input.submit ? 'pending_review' : 'draft';
      let recordId = before?.id;
      if (!recordId) {
        const table = tableOf(type);
        const slug =
          type in NAME_FIELD
            ? { slug: await freeSlug(type as keyof typeof NAME_FIELD, String(p.values[NAME_FIELD[type as keyof typeof NAME_FIELD]]), tx) }
            : {};
        const [row] = await tx
          .insert(table)
          .values({ ...p.values, ...slug, state, verification: 'awaiting_review', createdBy: by.id } as typeof t.people.$inferInsert)
          .returning({ id: table.id });
        recordId = row!.id;
      } else {
        // Sign-offs given to the earlier wording no longer count.
        await closeOpen(type, recordId, tx);
        await tx
          .update(tableOf(type))
          .set({ state, verification: 'awaiting_review' })
          .where(eq(tableOf(type).id, recordId));
      }
      await applyProposal(type, recordId, before ? next : { ...next, values: {} }, tx);
      const note = reason || (before ? 'Edited' : 'Added by staff');
      await snapshot(type, recordId, note, by, tx);
      await audit(by, before ? 'record.edited' : 'record.created', { type, id: recordId }, { state }, tx);
      if (input.submit && !(await reviewedWithCase(type, p.values, tx))) await submitForReview(type, recordId, note, by, tx);
      return { id: recordId, outcome: input.submit ? 'queued' : 'draft' };
    });
  } catch (e) {
    if (e instanceof AppError) throw e;
    return explain(e);
  }
}

/** Events of a case that is not public yet are reviewed on the case’s own screen. */
async function reviewedWithCase(type: EditableType, values: Record<string, unknown>, conn: Conn) {
  if (type !== 'case_event') return false;
  const { state } = await readRecord('case', String(values['caseId']), conn);
  return state === 'pending_review' || state === 'draft';
}

const closeOpen = (type: EditableType, id: string, conn: Conn) =>
  conn
    .update(t.reviewItems)
    .set({ state: 'returned', closedAt: new Date() })
    .where(and(eq(t.reviewItems.recordType, type), eq(t.reviewItems.recordId, id), eq(t.reviewItems.state, 'open')));

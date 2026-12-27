import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { db, t } from '../../db/client.ts';
import type { Evidence, RelationshipBasis, RelationshipKind } from '../../domain/vocab.ts';
import { formatDate } from '../../lib/format.ts';
import { inSentence } from '../../lib/text.ts';
import { visible, type Viewer } from '../viewer.ts';
import { casesOfPerson, partiesOf } from './findings.ts';
import { jointPartners } from './contracts.ts';

export type NodeKind = 'person' | 'organization' | 'case' | 'contractor' | 'office';
export type GraphNode = { id: string; kind: NodeKind; label: string; href: string | null; detail: string | null };
export type GraphEdge = {
  id: string;
  from: string;
  to: string;
  label: string;
  statement: string;
  basis: RelationshipBasis;
  evidence: Evidence;
  /** Where the statement comes from, in words, with a link to the record or document. */
  source: string;
  sourceHref: string;
};
export type Graph = { focus: string; nodes: GraphNode[]; edges: GraphEdge[]; hidden: number };

const LIMIT = 24;

/**
 * Everything one step away from a subject. Each edge carries its own source, so
 * nothing appears here that a reader cannot trace.
 */
export async function neighbours(focus: string, viewer: Viewer): Promise<Graph | null> {
  const [kind, ref] = [focus.slice(0, focus.indexOf(':')), focus.slice(focus.indexOf(':') + 1)];
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const add = (n: GraphNode) => (nodes.has(n.id) || nodes.set(n.id, n), n.id);

  if (kind === 'person') {
    const [p] = await db
      .select()
      .from(t.people)
      .where(and(eq(t.people.slug, ref), visible(t.people.state, viewer)));
    if (!p) return null;
    const me = add({ id: `person:${p.slug}`, kind: 'person', label: p.fullName, href: `/officials/${p.slug}`, detail: null });
    const terms = await db
      .select({ term: t.terms, office: t.offices, place: t.jurisdictions.name })
      .from(t.terms)
      .innerJoin(t.offices, eq(t.offices.id, t.terms.officeId))
      .leftJoin(t.jurisdictions, eq(t.jurisdictions.id, t.terms.jurisdictionId))
      .where(and(eq(t.terms.personId, p.id), visible(t.terms.state, viewer)))
      .orderBy(desc(t.terms.isCurrent), sql`${t.terms.startedOn} desc nulls last`);
    for (const { term, office, place } of terms) {
      const where = term.district && place ? `${place}, ${term.district}` : (place ?? term.district);
      const id = add({ id: `office:${office.code}`, kind: 'office', label: office.plural, href: `/officials?office=${office.code}&status=all`, detail: null });
      edges.push({
        id: `term:${term.id}`,
        from: me,
        to: id,
        label: term.isCurrent ? 'Holds office' : 'Held office',
        statement: `${p.fullName} ${term.isCurrent ? 'is' : 'was'} ${inSentence(office.title)}${where ? ` (${where})` : ''}${term.startedOn ? `, from ${formatDate(term.startedOn)}` : ''}${term.endedOn ? ` to ${formatDate(term.endedOn)}` : ''}.`,
        basis: 'documented',
        evidence: 'open_dataset',
        source: 'Terms of office on the profile',
        sourceHref: `/officials/${p.slug}#offices`,
      });
    }
    for (const { party, record } of await casesOfPerson(p.id, viewer)) edges.push(caseEdge(add, me, p.fullName, record, party.role));
    await stored('person', p.id, me, add, edges, viewer);
  } else if (kind === 'organization') {
    const [o] = await db
      .select()
      .from(t.organizations)
      .where(and(eq(t.organizations.slug, ref), visible(t.organizations.state, viewer)));
    if (!o) return null;
    const me = add(orgNode(o));
    const rows = await db
      .select({ party: t.caseParties, record: t.cases })
      .from(t.caseParties)
      .innerJoin(t.cases, eq(t.cases.id, t.caseParties.caseId))
      .where(and(eq(t.caseParties.organizationId, o.id), visible(t.cases.state, viewer)));
    for (const { party, record } of rows) edges.push(caseEdge(add, me, o.name, record, party.role));
    await stored('organization', o.id, me, add, edges, viewer);
    if (o.contractorKey) await partners(o.contractorKey, me, o.name, add, edges);
  } else if (kind === 'case') {
    const [c] = await db
      .select()
      .from(t.cases)
      .where(and(eq(t.cases.slug, ref), visible(t.cases.state, viewer)));
    if (!c) return null;
    const me = add({ id: `case:${c.slug}`, kind: 'case', label: c.title, href: `/cases/${c.slug}`, detail: null });
    for (const x of await partiesOf([c.id], viewer)) {
      const id = x.personSlug
        ? add({ id: `person:${x.personSlug}`, kind: 'person', label: x.personName!, href: `/officials/${x.personSlug}`, detail: null })
        : add(orgNode({ slug: x.orgSlug!, name: x.orgName!, contractorKey: x.orgKey }));
      edges.push(partyEdge(id, me, x.personName ?? x.orgName!, c, x.role));
    }
  } else if (kind === 'contractor') {
    const [c] = await db.select().from(t.contractors).where(eq(t.contractors.key, ref));
    if (!c) return null;
    const me = add({
      id: `contractor:${c.key}`,
      kind: 'contractor',
      label: c.name,
      href: `/contractors/${encodeURIComponent(c.key)}`,
      detail: `${c.contractCount} contracts`,
    });
    await partners(c.key, me, c.name, add, edges);
  } else return null;

  const hidden = Math.max(0, edges.length - LIMIT);
  const kept = edges.slice(0, LIMIT);
  const used = new Set([...kept.flatMap((e) => [e.from, e.to])]);
  const id = [...nodes.keys()][0]!;
  return { focus: id, nodes: [...nodes.values()].filter((n) => n.id === id || used.has(n.id)), edges: kept, hidden };
}

type Add = (n: GraphNode) => string;

const orgNode = (o: { slug: string; name: string; contractorKey: string | null }): GraphNode => ({
  id: `organization:${o.slug}`,
  kind: 'organization',
  label: o.name,
  href: o.contractorKey ? `/contractors/${encodeURIComponent(o.contractorKey)}` : null,
  detail: null,
});

const ROLE_WORD: Record<string, string> = {
  accused: 'Accused in',
  respondent: 'Respondent in',
  petitioner: 'Petitioner in',
  complainant: 'Complainant in',
  named: 'Named in',
};

function partyEdge(from: string, to: string, name: string, c: { slug: string; title: string; evidence: Evidence }, role: string): GraphEdge {
  return {
    id: `party:${from}:${to}`,
    from,
    to,
    label: ROLE_WORD[role] ?? 'Party to',
    statement: `${name} is ${role === 'accused' ? 'an accused' : role === 'named' ? 'named' : `a ${role}`} in “${c.title}”. Being part of a case is not a finding of guilt.`,
    basis: 'documented',
    evidence: c.evidence,
    source: 'Case record',
    sourceHref: `/cases/${c.slug}#sources`,
  };
}

function caseEdge(add: Add, me: string, name: string, c: { slug: string; title: string; evidence: Evidence }, role: string) {
  const id = add({ id: `case:${c.slug}`, kind: 'case', label: c.title, href: `/cases/${c.slug}`, detail: null });
  return partyEdge(me, id, name, c, role);
}

async function partners(key: string, me: string, name: string, add: Add, edges: GraphEdge[]) {
  for (const p of await jointPartners(key, 14)) {
    const id = add({ id: `contractor:${p.key}`, kind: 'contractor', label: p.name, href: `/contractors/${encodeURIComponent(p.key)}`, detail: null });
    edges.push({
      id: `joint:${p.key}`,
      from: me,
      to: id,
      label: 'Joint contracts',
      statement: `${name} and ${p.name} are listed together on ${p.contracts} public works ${p.contracts === 1 ? 'contract' : 'contracts'}. Joint ventures are common and lawful.`,
      basis: 'documented',
      evidence: 'open_dataset',
      source: 'Public works contracts dataset',
      sourceHref: `/contracts?contractor=${encodeURIComponent(key)}&q=${encodeURIComponent(`"${p.name.replace(/"/g, '')}"`)}`,
    });
  }
}

/** Relationships entered as records of their own, in either direction. */
async function stored(type: 'person' | 'organization', id: string, me: string, add: Add, edges: GraphEdge[], viewer: Viewer) {
  const rows = await db
    .select()
    .from(t.relationships)
    .where(
      and(
        visible(t.relationships.state, viewer),
        or(
          and(eq(t.relationships.subjectType, type), eq(t.relationships.subjectId, id)),
          and(eq(t.relationships.objectType, type), eq(t.relationships.objectId, id)),
        ),
      ),
    );
  for (const r of rows) {
    const outward = r.subjectId === id;
    const [ot, oid] = outward ? [r.objectType, r.objectId] : [r.subjectType, r.subjectId];
    let other: string | null = null;
    if (ot === 'person') {
      const [p] = await db
        .select()
        .from(t.people)
        .where(and(eq(t.people.id, oid), visible(t.people.state, viewer)));
      if (p) other = add({ id: `person:${p.slug}`, kind: 'person', label: p.fullName, href: `/officials/${p.slug}`, detail: null });
    } else if (ot === 'organization') {
      const [o] = await db
        .select()
        .from(t.organizations)
        .where(and(eq(t.organizations.id, oid), visible(t.organizations.state, viewer)));
      if (o) other = add(orgNode(o));
    }
    if (!other) continue;
    edges.push({
      id: `rel:${r.id}`,
      from: outward ? me : other,
      to: outward ? other : me,
      label: KIND_WORD[r.kind],
      statement: r.statement,
      basis: r.basis,
      evidence: r.evidence,
      source: 'Relationship record and its sources',
      sourceHref: `/relationships/${r.id}`,
    });
  }
}

const KIND_WORD: Record<RelationshipKind, string> = {
  party_to: 'Party to',
  company_named: 'Named in case',
  co_owner_alleged: 'Alleged owner',
  owner: 'Owner',
  director: 'Director or officer',
  business_interest: 'Declared interest',
  awarded: 'Contracts from',
  office_held: 'Held office in',
  succeeded: 'Succeeded',
  relative_declared: 'Declared relative',
  beneficiary: 'Linked by ruling',
};

export async function relationshipById(id: string, viewer: Viewer) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const [r] = await db
    .select()
    .from(t.relationships)
    .where(and(eq(t.relationships.id, id), visible(t.relationships.state, viewer)));
  if (!r) return null;
  const side = async (type: string, sid: string) => {
    if (type === 'person') {
      const [p] = await db.select().from(t.people).where(eq(t.people.id, sid));
      return p ? { name: p.fullName, href: `/officials/${p.slug}`, focus: `person:${p.slug}` } : null;
    }
    const [o] = await db.select().from(t.organizations).where(eq(t.organizations.id, sid));
    return o ? { name: o.name, href: o.contractorKey ? `/contractors/${encodeURIComponent(o.contractorKey)}` : null, focus: `organization:${o.slug}` } : null;
  };
  return { record: r, subject: await side(r.subjectType, r.subjectId), object: await side(r.objectType, r.objectId) };
}

export async function listRelationships(viewer: Viewer) {
  const rows = await db.select().from(t.relationships).where(visible(t.relationships.state, viewer)).orderBy(t.relationships.kind);
  const pid = rows.flatMap((r) => [r.subjectType === 'person' ? r.subjectId : null, r.objectType === 'person' ? r.objectId : null]).filter((x) => x !== null);
  const oid = rows
    .flatMap((r) => [r.subjectType === 'organization' ? r.subjectId : null, r.objectType === 'organization' ? r.objectId : null])
    .filter((x) => x !== null);
  const people = pid.length ? await db.select().from(t.people).where(inArray(t.people.id, pid)) : [];
  const orgs = oid.length ? await db.select().from(t.organizations).where(inArray(t.organizations.id, oid)) : [];
  const name = new Map<string, { name: string; focus: string }>([
    ...people.map((p) => [p.id, { name: p.fullName, focus: `person:${p.slug}` }] as const),
    ...orgs.map((o) => [o.id, { name: o.name, focus: `organization:${o.slug}` }] as const),
  ]);
  return rows.map((r) => ({ ...r, subject: name.get(r.subjectId) ?? null, object: name.get(r.objectId) ?? null }));
}

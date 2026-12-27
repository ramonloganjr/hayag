import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { db, t } from '../../src/db/client.ts';
import { actorOf, type SessionUser } from '../../src/server/auth.ts';
import { listCases, listCitizenship } from '../../src/server/queries/findings.ts';
import { documentBySlug, listDocuments } from '../../src/server/queries/documents.ts';
import { officialBySlug } from '../../src/server/queries/officials.ts';
import { searchAll } from '../../src/server/queries/search.ts';
import { history, submitForReview, visibleHistory } from '../../src/server/records.ts';
import { blockers, decide, decideMany, progress, withdraw } from '../../src/server/review.ts';
import { PUBLIC, viewerFor } from '../../src/server/viewer.ts';
import { document, openItem, save, sign, statusOf, unique, user } from './helpers.ts';

let analyst: SessionUser, verifier: SessionUser, legal: SessionUser, editor: SessionUser, admin: SessionUser;
let ruling: { id: string; slug: string };
const QUOTE = 'the respondent is a natural-born citizen';

beforeAll(async () => {
  [analyst, verifier, legal, editor, admin] = await Promise.all([
    user('research_analyst'),
    user('data_verifier'),
    user('legal_reviewer'),
    user('editor'),
    user('super_admin'),
  ]);
  ruling = await document(`We hold that ${QUOTE} of the Philippines.`);
});

const person = async (name = unique('Persona')) => {
  const { id } = await save('person', null, analyst, { fullName: name });
  const [row] = await db.select().from(t.people).where(eq(t.people.id, id));
  return row!;
};
const finding = (slug: string, over: Record<string, string> = {}) => ({
  personId: slug,
  finding: 'natural_born_upheld',
  statement: 'The Court ruled on this person’s citizenship.',
  legalEffect: 'May hold the office.',
  limits: 'Says nothing about later acts.',
  evidence: 'court_ruling',
  'cite.0.doc': ruling.slug,
  'cite.0.support': 'supports',
  'cite.0.quote': QUOTE,
  ...over,
});
const publish = async (type: 'citizenship' | 'case', id: string) => {
  const item = (await openItem(type, id))!;
  await sign(item.id, verifier, 'source_check');
  await sign(item.id, legal, 'legal_review');
  return sign(item.id, editor, 'editorial_approval');
};

describe('a finding about a person', () => {
  it('stays private until all three checks pass, then publishes with the person it names', async () => {
    const p = await person();
    const { id } = await save('citizenship', null, analyst, finding(p.slug));
    const item = (await openItem('citizenship', id))!;
    const seen = async () => (await listCitizenship({}, PUBLIC)).some((r) => JSON.stringify(r).includes(id));

    expect(await seen()).toBe(false);
    expect(await officialBySlug(p.slug, PUBLIC)).toBeNull();
    expect((await sign(item.id, verifier, 'source_check')).published).toBe(false);
    expect((await sign(item.id, legal, 'legal_review')).published).toBe(false);
    expect(await seen()).toBe(false);
    expect((await sign(item.id, editor, 'editorial_approval')).published).toBe(true);
    expect(await seen()).toBe(true);
    expect(await officialBySlug(p.slug, PUBLIC)).not.toBeNull();
  });

  it('keeps the news reports it cites private until it is approved, and hides them when it is withdrawn', async () => {
    const news = await document(`A report says ${QUOTE}.`, 'news');
    const seen = async () => (await documentBySlug(news.slug, PUBLIC)) !== null;
    const cites = { 'cite.1.doc': news.slug, 'cite.1.support': 'context' };
    const { id } = await save('citizenship', null, analyst, finding((await person()).slug, cites));
    const other = await save('citizenship', null, analyst, finding((await person()).slug, cites));
    expect(await seen()).toBe(false);
    expect((await listDocuments({ q: news.slug }, PUBLIC)).rows).toHaveLength(0);
    await publish('citizenship', id);
    expect(await seen()).toBe(true);
    await publish('citizenship', other.id);
    await withdraw('citizenship', id, 'The ruling was read wrongly.', editor);
    expect(await seen()).toBe(true);
    await withdraw('citizenship', other.id, 'The ruling was read wrongly.', editor);
    expect(await seen()).toBe(false);
  });

  it('cannot publish while a source it cites is waiting for its own review or was withdrawn', async () => {
    const news = await document('A report.', 'news');
    const { id } = await save('citizenship', null, analyst, finding((await person()).slug, { 'cite.1.doc': news.slug, 'cite.1.support': 'context' }));
    await submitForReview('document', news.id, 'New document', actorOf(analyst));
    expect((await blockers('citizenship', id)).join()).toContain('has its own review');
    await withdraw('document', news.id, 'The article was taken down.', editor);
    expect((await blockers('citizenship', id)).join()).toContain('was withdrawn');
  });

  it('cannot be signed by someone without that duty', async () => {
    const { id } = await save('citizenship', null, analyst, finding((await person()).slug));
    const item = (await openItem('citizenship', id))!;
    expect(await statusOf(sign(item.id, verifier, 'legal_review'))).toBe(403);
    expect(await statusOf(sign(item.id, analyst, 'source_check'))).toBe(403);
    expect(await statusOf(sign(item.id, legal, 'editorial_approval'))).toBe(403);
    expect((await progress(item.id)).remaining).toHaveLength(3);
  });

  it('cannot be signed while a quote is missing from its source', async () => {
    const { id } = await save('citizenship', null, analyst, finding((await person()).slug, { 'cite.0.quote': 'the respondent is a foreign citizen' }));
    expect((await blockers('citizenship', id)).join()).toMatch(/quoted passage was not found/);
    expect(await statusOf(sign((await openItem('citizenship', id))!.id, verifier, 'source_check'))).toBe(422);
  });

  it('cannot be signed without a source', async () => {
    const raw = finding((await person()).slug);
    for (const k of Object.keys(raw).filter((x) => x.startsWith('cite.'))) delete (raw as Record<string, string>)[k];
    const { id } = await save('citizenship', null, analyst, raw);
    expect(await blockers('citizenship', id)).not.toEqual([]);
  });

  it('cannot name a person whose own entry is a draft', async () => {
    const { id: pid } = await save('person', null, analyst, { fullName: unique('Borrador') }, { submit: false });
    const [p] = await db.select().from(t.people).where(eq(t.people.id, pid));
    const { id } = await save('citizenship', null, analyst, finding(p!.slug));
    expect(await statusOf(sign((await openItem('citizenship', id))!.id, verifier, 'source_check'))).toBe(422);
  });

  it('loses its sign-offs when it is edited before publication', async () => {
    const p = await person();
    const { id } = await save('citizenship', null, analyst, finding(p.slug));
    const first = (await openItem('citizenship', id))!;
    await sign(first.id, verifier, 'source_check');
    await save('citizenship', id, analyst, finding(p.slug, { statement: 'A different statement.' }));
    const second = (await openItem('citizenship', id))!;
    expect(second.id).not.toBe(first.id);
    expect((await progress(second.id)).remaining).toHaveLength(3);
  });

  it('publishes once when the last two reviewers sign at the same moment', async () => {
    const { id } = await save('citizenship', null, analyst, finding((await person()).slug));
    const item = (await openItem('citizenship', id))!;
    await sign(item.id, verifier, 'source_check');
    const results = await Promise.all([sign(item.id, legal, 'legal_review'), sign(item.id, editor, 'editorial_approval')]);
    expect(results.filter((r) => r.published)).toHaveLength(1);
    const [row] = await db.select().from(t.citizenshipRecords).where(eq(t.citizenshipRecords.id, id));
    expect(row?.state).toBe('published');
  });

  it('is never signed off in a batch', async () => {
    const { id } = await save('citizenship', null, analyst, finding((await person()).slug));
    const r = await decideMany([(await openItem('citizenship', id))!.id], admin, ['source_check', 'legal_review', 'editorial_approval'], '');
    expect(r).toMatchObject({ signed: 0, published: 0 });
  });
});

describe('approving one’s own work', () => {
  it('is refused to editors and allowed, on the record, to super administrators', async () => {
    const mine = async (by: SessionUser) =>
      (await openItem('organization', (await save('organization', null, by, { name: unique('Org'), kind: 'company' })).id))!.id;
    expect(await statusOf(sign(await mine(editor), editor, 'editorial_approval'))).toBe(403);
    expect(await statusOf(sign(await mine(admin), admin, 'source_check', 'editorial_approval'))).toBeNull();
  });
});

describe('changing a published record', () => {
  it('needs a reason, and readers see the old version until the change is approved', async () => {
    const p = await person();
    const { id } = await save('citizenship', null, analyst, finding(p.slug));
    await publish('citizenship', id);
    const read = async () => (await db.select().from(t.citizenshipRecords).where(eq(t.citizenshipRecords.id, id)))[0]!;
    const before = (await read()).statement;
    const changed = finding(p.slug, { statement: 'New wording.' });

    expect(await statusOf(save('citizenship', id, analyst, changed))).toBe(422);
    expect((await save('citizenship', id, analyst, changed, { reason: 'Clearer wording' })).outcome).toBe('proposed');
    expect(await read()).toMatchObject({ statement: before, state: 'published' });

    await decide((await openItem('citizenship', id))!.id, legal, { decision: 'reject', steps: [], note: 'The old wording is right.' });
    expect(await read()).toMatchObject({ statement: before, state: 'published' });

    await save('citizenship', id, analyst, changed, { reason: 'Clearer wording' });
    await publish('citizenship', id);
    expect((await read()).statement).toBe('New wording.');
    expect((await history('citizenship', id)).length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(await visibleHistory('citizenship', id, false))).toContain('Clearer wording');
  });

  it('refuses to return or reject without an explanation', async () => {
    const { id } = await save('citizenship', null, analyst, finding((await person()).slug));
    const item = (await openItem('citizenship', id))!;
    expect(await statusOf(decide(item.id, legal, { decision: 'reject', steps: [], note: 'no' }))).toBe(422);
  });

  it('can be withdrawn by an editor only, and leaves the public pages', async () => {
    const p = await person();
    const { id } = await save('citizenship', null, analyst, finding(p.slug));
    await publish('citizenship', id);
    expect(await statusOf(withdraw('citizenship', id, 'It was about someone else.', analyst))).toBe(403);
    await withdraw('citizenship', id, 'It was about someone else.', editor);
    expect((await listCitizenship({}, PUBLIC)).some((r) => JSON.stringify(r).includes(id))).toBe(false);
  });
});

describe('cases', () => {
  it('publish with their events, and later events wait for their own review', async () => {
    const p = await person();
    const { id } = await save('case', null, analyst, {
      title: unique('Case'),
      forum: 'Test Court',
      type: 'graft',
      stage: 'investigation',
      stageAsOf: '2026-01-05',
      summary: 'A complaint alleges something.',
      limits: 'No court has ruled.',
      evidence: 'news_report',
      'cite.0.doc': ruling.slug,
      'party.0.ref': `person:${p.slug}`,
      'party.0.role': 'respondent',
    });
    const [c] = await db.select().from(t.cases).where(eq(t.cases.id, id));
    const event = (title: string) => ({
      caseId: c!.slug,
      occurredOn: '2026-01-05',
      precision: 'day',
      kind: 'allegation',
      title,
      evidence: 'news_report',
      'cite.0.doc': ruling.slug,
    });
    const first = await save('case_event', null, analyst, event('First step'));
    expect(await openItem('case_event', first.id)).toBeUndefined();
    await publish('case', id);
    const state = async (e: string) => (await db.select({ s: t.caseEvents.state }).from(t.caseEvents).where(eq(t.caseEvents.id, e)))[0]?.s;
    expect(await state(first.id)).toBe('published');

    const later = await save('case_event', null, analyst, event('Later step'));
    expect(await openItem('case_event', later.id)).toBeDefined();
    expect(await state(later.id)).toBe('pending_review');
    expect(JSON.stringify(await listCases({}, PUBLIC))).toContain(c!.slug);
  });
});

describe('unpublished work', () => {
  it('appears in search and lists only for staff who ask to preview it', async () => {
    const name = unique('Escondida');
    await person(name);
    expect(JSON.stringify(await searchAll(name, PUBLIC))).not.toContain(name.toLowerCase());
    expect(JSON.stringify(await searchAll(name, viewerFor(editor, false)))).not.toContain(name.toLowerCase());
    expect(JSON.stringify(await searchAll(name, viewerFor(editor, true)))).toContain(name.toLowerCase());
  });
});

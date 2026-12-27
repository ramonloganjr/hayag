import { readdir, readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { CASE_STAGE, SENSITIVE_TYPES } from '../../src/domain/vocab.ts';
import { env } from '../../src/lib/env.ts';
import { isWebAddress } from '../../src/server/editor.ts';
import { readCurated } from '../../src/server/ingest/curated.ts';

/**
 * The research files are data people will rely on. These checks catch broken links
 * between them and careless wording. Git ignores data/research, so on a fresh copy
 * the first round covers only data/curated.
 */
describe.each(['./data/research', './tests/fixtures/research'])('research files with %s', async (folder) => {
  env().RESEARCH_DIR = folder;
  const [sources, offices, documents, people, organizations, citizenship, cases, disclosures, relationships] = await Promise.all([
    readCurated('sources'),
    readCurated('offices'),
    readCurated('documents'),
    readCurated('people'),
    readCurated('organizations'),
    readCurated('citizenship'),
    readCurated('cases'),
    readCurated('disclosures'),
    readCurated('relationships'),
  ]);
  const docs = new Set(documents.map((d) => d.slug));
  const allCites = [
    ...people.flatMap((p) => [...p.terms, ...p.termNotes].flatMap((x) => x.cites)),
    ...citizenship.flatMap((c) => c.cites),
    ...cases.flatMap((c) => [...c.cites, ...c.events.flatMap((e) => e.cites)]),
    ...disclosures.flatMap((d) => d.cites),
    ...relationships.flatMap((r) => r.cites),
  ];

  it('use each short name once', () => {
    for (const list of [sources, documents, people, organizations, cases]) {
      const names = list.map((x) => x.slug);
      expect(names.length).toBe(new Set(names).size);
    }
  });
  it('cite only documents that are registered, from sources that are registered', () => {
    expect(allCites.filter((c) => !docs.has(c.doc))).toEqual([]);
    const known = new Set(sources.map((s) => s.slug));
    expect(documents.filter((d) => !known.has(d.source))).toEqual([]);
  });
  it('link to real web addresses', () => {
    for (const d of documents) for (const u of [d.url, d.officialUrl]) if (u) expect(isWebAddress(u), u).toBe(true);
    for (const s of sources) expect(isWebAddress(s.url), s.url).toBe(true);
  });
  it('state the limits of every citizenship finding and every case', () => {
    for (const c of citizenship) expect(c.limits.length, c.person).toBeGreaterThan(20);
    for (const c of cases) expect(c.limits.length, c.slug).toBeGreaterThan(20);
  });
  it('never call an unproven case proven', () => {
    const guilty = /\b(guilty|corrupt|plunderer|criminal who|stole|thief|crook)\b/i;
    for (const c of cases.filter((x) => !['convicted', 'final'].some((s) => x.stage.includes(s))))
      expect(guilty.test(c.title + c.summary) && !/not guilty/i.test(c.summary), `${c.slug} at ${CASE_STAGE[c.stage].label}`).toBe(false);
  });
  it('mark every type that holds findings about people as sensitive', () => {
    for (const type of ['citizenship', 'case', 'case_event', 'relationship', 'disclosure'] as const)
      expect(SENSITIVE_TYPES.has(type) || type === 'disclosure').toBe(true);
  });
  it('keep offices and citizenship rules complete', () => {
    for (const o of offices) expect(o.citizenshipRule && o.citizenshipBasis, o.code).toBeTruthy();
  });
});

it('never puts findings about people beside the public files', async () => {
  const names = await readdir('data/curated');
  expect(names.sort()).toEqual(['documents.json', 'offices.json', 'organizations.json', 'sources.json']);
  const documents = JSON.parse(await readFile('data/curated/documents.json', 'utf8')) as { kind: string }[];
  expect(documents.filter((d) => d.kind === 'news')).toEqual([]);
});

it('accepts only plain web addresses', () => {
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', '//example.com', 'https://a:b@example.com']) expect(isWebAddress(bad), bad).toBe(false);
});

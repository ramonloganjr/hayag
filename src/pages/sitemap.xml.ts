import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { asc, inArray } from 'drizzle-orm';
import { db, t } from '../db/client.ts';
import { PUBLIC_STATES } from '../domain/vocab.ts';
import { env } from '../lib/env.ts';
import { listDatasets } from '../server/queries/datasets.ts';

const STATIC = [
  '/',
  '/officials',
  '/citizenship',
  '/finances',
  '/contracts',
  '/contractors',
  '/cases',
  '/documents',
  '/datasets',
  '/connections',
  '/overview',
  '/sources',
  '/methodology',
  '/about',
  '/developers',
  '/corrections',
];

/** Published records only. Single contracts are left out: there are too many, and each repeats one dataset row. */
export const GET: APIRoute = async () => {
  const open = [...PUBLIC_STATES];
  const [people, cases, docs, datasets, guides, policies] = await Promise.all([
    db.select({ slug: t.people.slug, at: t.people.updatedAt }).from(t.people).where(inArray(t.people.state, open)).orderBy(asc(t.people.slug)),
    db.select({ slug: t.cases.slug, at: t.cases.updatedAt }).from(t.cases).where(inArray(t.cases.state, open)),
    db.select({ slug: t.documents.slug, at: t.documents.updatedAt }).from(t.documents).where(inArray(t.documents.state, open)),
    listDatasets(),
    getCollection('guides'),
    getCollection('policies'),
  ]);
  const urls: [string, Date?][] = [
    ...STATIC.map((p): [string] => [p]),
    ...guides.map((g): [string, Date] => [`/guides/${g.id}`, g.data.updated]),
    ...policies.map((g): [string, Date] => [`/policies/${g.id}`, g.data.updated]),
    ...people.map((r): [string, Date] => [`/officials/${r.slug}`, r.at]),
    ...cases.map((r): [string, Date] => [`/cases/${r.slug}`, r.at]),
    ...docs.map((r): [string, Date] => [`/documents/${r.slug}`, r.at]),
    ...datasets.map((r): [string] => [`/datasets/${r.dataset.slug}`]),
  ];
  const body = urls
    .map(([path, at]) => `<url><loc>${new URL(path, env().SITE_URL).href}</loc>${at ? `<lastmod>${at.toISOString().slice(0, 10)}</lastmod>` : ''}</url>`)
    .join('\n');
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`, {
    headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' },
  });
};

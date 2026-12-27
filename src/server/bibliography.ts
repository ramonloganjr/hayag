import type { DocumentKind } from '../domain/vocab.ts';
import { SITE } from '../config/site.ts';
import { formatDate, formatStamp } from '../lib/format.ts';

/** Source lists in the formats that reference managers read. */
export type Reference = {
  slug: string;
  title: string;
  kind: DocumentKind;
  url: string;
  docketNo: string | null;
  documentDate: string | null;
  publishedOn: string | null;
  retrievedAt: Date | null;
  publisher: string;
};

const dateOf = (r: Reference) => r.documentDate ?? r.publishedOn;

export const asText = (r: Reference) =>
  [
    r.publisher,
    `${r.title}${r.docketNo && !r.title.includes(r.docketNo) ? `, ${r.docketNo}` : ''}`,
    dateOf(r) ? formatDate(dateOf(r)) : 'No date stated',
    r.url,
    r.retrievedAt ? `Read ${formatStamp(r.retrievedAt)}` : null,
  ]
    .filter(Boolean)
    .join('. ') + '.';

// Every character that has a meaning in BibTeX.
const tex = (s: string) =>
  s
    .replace(/[\\{}]/g, '')
    .replace(/[&%$#_]/g, (c) => `\\${c}`)
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}');

export const asBibtex = (r: Reference) => {
  const fields: [string, string | null | undefined][] = [
    ['title', `{${tex(r.title)}}`],
    ['author', `{${tex(r.publisher)}}`],
    ['year', dateOf(r)?.slice(0, 4)],
    ['month', dateOf(r)?.slice(5, 7)],
    ['number', r.docketNo && tex(r.docketNo)],
    ['url', r.url],
    ['urldate', r.retrievedAt?.toISOString().slice(0, 10)],
    ['note', `Found through ${SITE.name}`],
  ];
  return `@misc{${r.slug},\n${fields
    .filter(([, v]) => v)
    .map(([k, v]) => `  ${k} = {${v}}`)
    .join(',\n')}\n}`;
};

const RIS_TYPE: Partial<Record<DocumentKind, string>> = {
  decision: 'CASE',
  statute: 'STAT',
  constitution: 'STAT',
  issuance: 'STAT',
  news: 'NEWS',
  audit: 'RPRT',
  research: 'RPRT',
  legislative: 'HEAR',
  dataset: 'DATA',
};
const line = (s: string) => s.replace(/[\r\n]+/g, ' ');

export const asRis = (r: Reference) =>
  [
    ['TY', RIS_TYPE[r.kind] ?? 'GEN'],
    ['TI', r.title],
    ['AU', `${r.publisher},`],
    ['DA', dateOf(r)?.replaceAll('-', '/')],
    ['PY', dateOf(r)?.slice(0, 4)],
    ['M1', r.docketNo],
    ['UR', r.url],
    ['Y2', r.retrievedAt?.toISOString().slice(0, 10).replaceAll('-', '/')],
    ['ER', ''],
  ]
    .filter(([k, v]) => v || k === 'ER')
    .map(([k, v]) => `${k}  - ${line(v ?? '')}`)
    .join('\r\n');

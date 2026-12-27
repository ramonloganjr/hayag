import { createHash } from 'node:crypto';

export const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

export const unaccent = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '');

export const slugify = (s: string) =>
  unaccent(s)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’.]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);

export const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Folds typography so a quote matches its source despite curly quotes, dashes or odd spacing. */
export const foldForQuote = (s: string) =>
  unaccent(s)
    .replace(/[\u2018\u2019\u201A\u2032`´]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u00A0\u2000-\u200B\u202F\uFEFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:)])/g, '$1')
    .toLowerCase()
    .trim();

/** Is `quote` present word for word in `text`? An ellipsis joins passages that must appear in order. */
export function quoteAppearsIn(quote: string, text: string): boolean {
  const hay = foldForQuote(text);
  const parts = foldForQuote(quote.replace(/\u2026|\[\.\.\.\]|\[…\]/g, '...'))
    .split('...')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return false;
  let from = 0;
  for (const part of parts) {
    const i = hay.indexOf(part, from);
    if (i < 0) return false;
    from = i + part.length;
  }
  return true;
}

/** Finds the first passage of a quote in a text and returns it with the words on either side. */
export function passageAround(text: string, quote: string, reach = 420) {
  // Fold word by word and remember where each word sits, so the original text can be shown.
  const words = [...text.matchAll(/\S+/g)]
    .map((m) => ({ at: m.index, end: m.index + m[0].length, key: foldForQuote(m[0]).replace(/[^a-z0-9]/g, '') }))
    .filter((w) => w.key);
  const first =
    quote
      .split(/\u2026|\.\.\.|\[…\]/)
      .map((p) => p.trim())
      .find(Boolean) ?? '';
  const wanted = first
    .split(/\s+/)
    .map((w) => foldForQuote(w).replace(/[^a-z0-9]/g, ''))
    .filter(Boolean);
  if (!wanted.length) return null;
  for (let i = 0; i + wanted.length <= words.length; i++) {
    if (!wanted.every((w, j) => words[i + j]!.key === w)) continue;
    const from = words[i]!.at;
    const to = words[i + wanted.length - 1]!.end;
    return {
      before: from <= reach ? text.slice(0, from) : text.slice(from - reach, from).replace(/^\S*\s/, ''),
      match: text.slice(from, to),
      after: to + reach >= text.length ? text.slice(to) : text.slice(to, to + reach).replace(/\s\S*$/, ''),
    };
  }
  return null;
}

const SUFFIX = /\b(jr|sr|ii|iii|iv|v)\b\.?/gi;

/** Key used only to propose matches between names. A person always confirms the match. */
export const nameKey = (s: string) =>
  unaccent(s)
    .toLowerCase()
    .replace(/[“”"'‘’(][^“”"'‘’)]*[“”"'‘’)]/g, ' ')
    .replace(SUFFIX, ' ')
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1)
    .sort()
    .join(' ');

export function trigramSimilarity(a: string, b: string): number {
  const grams = (s: string) => {
    const p = `  ${unaccent(s).toLowerCase()} `;
    const set = new Set<string>();
    for (let i = 0; i < p.length - 2; i++) set.add(p.slice(i, i + 3));
    return set;
  };
  const A = grams(a);
  const B = grams(b);
  let shared = 0;
  for (const g of A) if (B.has(g)) shared++;
  return shared / (A.size + B.size - shared || 1);
}

/** A label as it reads inside a sentence: “Philippine citizenship upheld” keeps its capital, “Dual citizen by birth” does not. */
export const inSentence = (label: string) =>
  label
    .toLowerCase()
    .replace(/\b(philippines?|filipinos?|supreme court|house of representatives|saln)\b/g, (w) =>
      w === 'saln' ? 'SALN' : w.replace(/\b(?!of\b)[a-z]/g, (c) => c.toUpperCase()),
    );

import { unaccent } from '../lib/text.ts';

const PART = 14_000;

/** Splits a long document into reading parts at paragraph breaks. */
export function partsOf(text: string): string[] {
  const parts: string[] = [];
  let from = 0;
  while (from < text.length) {
    let to = Math.min(text.length, from + PART);
    if (to < text.length) {
      const gap = text.lastIndexOf('\n', to);
      if (gap > from + PART / 2) to = gap;
    }
    parts.push(text.slice(from, to).trim());
    from = to;
  }
  return parts.filter(Boolean);
}

/** Some older pages print the code for a blank space instead of the space itself. */
const tidy = (s: string) => s.replace(/(?:&nbsp;?\s*)+/gi, ' ').trim();

export const paragraphs = (part: string) => part.split(/\n+/).map(tidy).filter(Boolean);

export type Hit = { part: number; before: string; match: string; after: string };

/** Finds words in a document without regard to case or accents. */
export function findIn(parts: string[], needle: string, limit = 60): { hits: Hit[]; total: number } {
  const n = unaccent(needle).toLowerCase().trim();
  const hits: Hit[] = [];
  let total = 0;
  if (n.length < 2) return { hits, total };
  parts.forEach((p, i) => {
    // NFC text folds to the same length letter by letter, so positions still line up.
    const text = p.normalize('NFC');
    const hay = [...text].map((c) => unaccent(c).toLowerCase()[0] ?? c).join('');
    const chars = [...text];
    for (let at = hay.indexOf(n); at >= 0; at = hay.indexOf(n, at + n.length)) {
      total++;
      if (hits.length < limit)
        hits.push({
          part: i + 1,
          before: chars
            .slice(Math.max(0, at - 90), at)
            .join('')
            .replace(/^\S*\s/, ''),
          match: chars.slice(at, at + n.length).join(''),
          after: chars
            .slice(at + n.length, at + n.length + 110)
            .join('')
            .replace(/\s\S*$/, ''),
        });
    }
  });
  return { hits, total };
}

/** Splits text around matches so a page can wrap them in <mark> without raw HTML. */
export function marked(text: string, open = '⟦', close = '⟧'): { text: string; on: boolean }[] {
  return text.split(open).flatMap((chunk, i) => {
    if (i === 0) return chunk ? [{ text: chunk, on: false }] : [];
    const at = chunk.indexOf(close);
    return at < 0
      ? [{ text: chunk, on: false }]
      : [
          { text: chunk.slice(0, at), on: true },
          { text: chunk.slice(at + 1), on: false },
        ];
  });
}

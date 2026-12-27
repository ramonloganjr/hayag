import { collapse } from '../../lib/text.ts';

/** A small reader for MediaWiki tables: enough for rosters, including row spans. */
export type WikiCell = { raw: string; text: string };

const stripRefs = (s: string) =>
  s
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<ref[\s\S]*?<\/ref>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

/** Finds the end of a {{template}} that starts at `i`, allowing nesting. */
function templateEnd(s: string, i: number) {
  let depth = 0;
  for (let k = i; k < s.length - 1; k++) {
    if (s[k] === '{' && s[k + 1] === '{') {
      depth++;
      k++;
    } else if (s[k] === '}' && s[k + 1] === '}') {
      depth--;
      k++;
      if (depth === 0) return k + 1;
    }
  }
  return s.length;
}

export function templates(s: string, name: RegExp): string[][] {
  const out: string[][] = [];
  for (let i = s.indexOf('{{'); i >= 0; i = s.indexOf('{{', i + 2)) {
    const end = templateEnd(s, i);
    const parts = splitTop(s.slice(i + 2, end - 2));
    if (name.test(parts[0]?.trim() ?? '')) out.push(parts.map((p) => p.trim()));
  }
  return out;
}

/** Splits on | but not inside [[links]] or nested {{templates}}. */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const two = s.slice(i, i + 2);
    if (two === '{{' || two === '[[') {
      depth++;
      cur += two;
      i++;
    } else if (two === '}}' || two === ']]') {
      depth--;
      cur += two;
      i++;
    } else if (s[i] === '|' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += s[i];
  }
  return [...out, cur];
}

export function plain(raw: string): string {
  let s = stripRefs(raw).replace(/\[\[(?:File|Image):[^\]]*(?:\[\[[^\]]*\]\][^\]]*)*\]\]/gi, '');
  for (let guard = 0; guard < 200; guard++) {
    const i = s.lastIndexOf('{{');
    if (i < 0) break;
    const end = templateEnd(s, i);
    const p = splitTop(s.slice(i + 2, end - 2)).map((x) => x.trim());
    const n = (p[0] ?? '').toLowerCase();
    const pos = p.slice(1).filter((x) => !/^[\w ]+=/.test(x));
    const value = /^sortname/.test(n)
      ? `${pos[0] ?? ''} ${pos[1] ?? ''}`
      : /^(dts|date table sorting|start date|birth date)/.test(n)
        ? pos.slice(0, 3).join('-')
        : /^(abbr|small|nowrap|sort|party name)/.test(n)
          ? (pos[n.startsWith('sort') ? 1 : 0] ?? pos[0] ?? '')
          : '';
    s = s.slice(0, i) + value + s.slice(end);
  }
  return collapse(
    s
      .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1')
      .replace(/\[https?:\S+ ([^\]]*)\]/g, '$1')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<hr\s*\/?>/gi, '; ')
      .replace(/<[^>]+>/g, '')
      .replace(/'{2,}/g, '')
      .replace(/&nbsp;/g, ' '),
  );
}

export const links = (raw: string): { target: string; label: string }[] =>
  [...stripRefs(raw).matchAll(/\[\[([^|\]#]+)(?:#[^|\]]*)?(?:\|([^\]]*))?\]\]/g)]
    .filter((m) => !/^(File|Image|Category):/i.test(m[1]!))
    .map((m) => ({ target: m[1]!.trim(), label: (m[2] ?? m[1]!).trim() }));

/** Returns the section text under a heading, up to the next heading of the same or higher level. */
export function section(wikitext: string, heading: RegExp): string {
  const lines = wikitext.split('\n');
  const at = lines.findIndex((l) => /^=+[^=].*=+\s*$/.test(l) && heading.test(l.replace(/=/g, '').trim()));
  if (at < 0) return '';
  const level = /^=+/.exec(lines[at]!)![0].length;
  const end = lines.findIndex((l, i) => i > at && /^=+[^=]/.test(l) && /^=+/.exec(l)![0].length <= level);
  return lines.slice(at + 1, end < 0 ? undefined : end).join('\n');
}

/** Reads every table in the text into rows of cells, copying spanned cells into each row they cover. */
export function tables(wikitext: string): WikiCell[][][] {
  const out: WikiCell[][][] = [];
  const chunks = wikitext.split(/^\{\|/m).slice(1);
  for (const chunk of chunks) {
    const body = chunk.split(/^\|\}/m)[0]!;
    const rows = body.split(/^\|-.*$/m).slice(0);
    const grid: WikiCell[][] = [];
    let carry: { cell: WikiCell; left: number }[] = [];
    rows.forEach((rowText, index) => {
      const src = index === 0 ? rowText.split('\n').slice(1).join('\n') : rowText;
      const cells: { cell: WikiCell; row: number; col: number }[] = [];
      let cur = null as string | null;
      const push = () => {
        if (cur === null) return;
        const parts = splitTop(cur);
        const hasAttr = parts.length > 1 && /^[^[{]*\b(?:rowspan|colspan|style|align|valign|bgcolor|class|scope|width|data-[\w-]+)\s*=/i.test(parts[0]!);
        // A template can supply the separator itself, as in `colspan="9" {{CNone|Vacant}}`.
        const attr = hasAttr ? parts[0]! : (/^(?:\s*[\w-]+\s*=\s*"[^"]*")+(?=\s*\{\{)/.exec(cur)?.[0] ?? '');
        const raw = (hasAttr ? parts.slice(1).join('|') : cur).trim();
        const span = (n: string) => Number(new RegExp(`${n}\\s*=\\s*"?(\\d+)`, 'i').exec(attr)?.[1] ?? 1);
        cells.push({ cell: { raw, text: plain(raw) }, row: span('rowspan'), col: span('colspan') });
        cur = null;
      };
      let depth = 0;
      for (const line of src.split('\n')) {
        const starts = depth <= 0 && /^[|!]/.test(line) && !/^\|[-}+]/.test(line);
        if (starts) {
          push();
          const pieces = splitCells(line.slice(1), line[0] === '!');
          pieces.forEach((piece, i) => {
            if (i > 0) push();
            cur = piece;
          });
        } else if (cur !== null) cur += `\n${line}`;
        depth += (line.match(/\{\{/g)?.length ?? 0) - (line.match(/\}\}/g)?.length ?? 0);
      }
      push();
      if (cells.length === 0 && carry.every((c) => !c || c.left <= 0)) return;
      if (cells.length === 0) return;
      const row: WikiCell[] = [];
      const next: typeof carry = [];
      let c = 0;
      const queue = [...cells];
      while (queue.length > 0 || (carry[c]?.left ?? 0) > 0) {
        const held = carry[c];
        if (held && held.left > 0) {
          row[c] = held.cell;
          next[c] = { cell: held.cell, left: held.left - 1 };
          c++;
          continue;
        }
        const item = queue.shift()!;
        for (let k = 0; k < item.col; k++) {
          row[c] = item.cell;
          next[c] = { cell: item.cell, left: item.row - 1 };
          c++;
        }
      }
      for (let k = c; k < carry.length; k++) if (carry[k] && carry[k]!.left > 0) next[k] = { ...carry[k]!, left: carry[k]!.left - 1 };
      carry = next;
      grid.push(row);
    });
    out.push(grid);
  }
  return out;
}

function splitCells(line: string, header: boolean): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < line.length; i++) {
    const two = line.slice(i, i + 2);
    if (two === '{{' || two === '[[') depth++;
    if (two === '}}' || two === ']]') depth--;
    if (depth === 0 && (two === '||' || (header && two === '!!'))) {
      out.push(cur);
      cur = '';
      i++;
    } else if (two === '{{' || two === '[[' || two === '}}' || two === ']]') {
      cur += two;
      i++;
    } else cur += line[i];
  }
  return [...out, cur];
}

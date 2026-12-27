import type { ColumnProfile, QualityIssue } from '../../db/schema.ts';
import { share } from '../../lib/format.ts';
import { sha256 } from '../../lib/text.ts';
import type { Cell, Row } from './parse.ts';

const INT = /^-?\d{1,3}(?:,\d{3})+$|^-?\d+$/;
const DEC = /^(?:₱|PHP|P)?\s?-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/i;
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/;
const SLASH = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/;
const WORDY = /^(?:\d{1,2}\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(?:\d{1,2},?\s+)?\d{4}$/i;
const BOOL = /^(true|false|yes|no)$/i;

export const toNumber = (v: Cell | undefined): number | null => {
  if (v === null || v === undefined || typeof v === 'boolean') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = v.trim();
  if (!DEC.test(s)) return null;
  const n = Number(s.replace(/[₱,\s]|PHP|^P/gi, ''));
  return Number.isFinite(n) ? n : null;
};

/** Returns an ISO date, or null when the text is not a date or is ambiguous (04/05/2024). */
export const toIsoDate = (v: Cell | undefined): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  const iso = ISO.exec(s);
  if (iso) return valid(+iso[1]!, +iso[2]!, +iso[3]!);
  const sl = SLASH.exec(s);
  if (sl) {
    const [a, b, y] = [+sl[1]!, +sl[2]!, +sl[3]!];
    if (a > 12) return valid(y, b, a);
    if (b > 12) return valid(y, a, b);
    return a === b ? valid(y, a, b) : null;
  }
  if (WORDY.test(s)) {
    const d = new Date(`${s} UTC`);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  return null;
};
const valid = (y: number, m: number, d: number) => {
  const x = new Date(Date.UTC(y, m - 1, d));
  return x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? x.toISOString().slice(0, 10) : null;
};

/** What a column seems to hold, judged by its name. A person confirms this before it is used. */
const ROLES: [string, RegExp][] = [
  ['contract number', /contract.?(id|no|num)|^ref(erence)?.?(id|no)/i],
  ['contractor', /contractor|supplier|awardee|bidder/i],
  ['person name', /^(full.?)?name$|official|candidate|senator|representative|mayor|governor/i],
  ['net worth', /net.?worth/i],
  ['amount', /amount|budget|cost|price|abc\b|value|total|assets|liabilit/i],
  ['date', /date|^(started|completed|filed|awarded)/i],
  ['year', /year|fy\b/i],
  ['region', /region/i],
  ['province', /province/i],
  ['city or municipality', /municipal|city|town/i],
  ['latitude', /^lat/i],
  ['longitude', /^(lng|lon)/i],
  ['status', /status|stage/i],
  ['party', /party/i],
  ['description', /desc|title|project|purpose/i],
];
export const guessRole = (name: string) => ROLES.find(([, re]) => re.test(name))?.[0] ?? null;

export const columnKey = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '') || 'column';

const DISTINCT_CAP = 5000;

type Tally = {
  name: string;
  filled: number;
  missing: number;
  int: number;
  dec: number;
  date: number;
  bool: number;
  ambiguousDate: number;
  distinct: Set<string>;
  capped: boolean;
  minN: number;
  maxN: number;
  minD: string;
  maxD: string;
  samples: string[];
};

/** Reads rows once and describes every column, without holding the rows in memory. */
export class Profiler {
  private cols = new Map<string, Tally>();
  private hashes = new Set<string>();
  rows = 0;
  duplicateRows = 0;

  add(row: Row): string {
    this.rows++;
    for (const name of Object.keys(row)) if (!this.cols.has(name)) this.cols.set(name, blank(name, this.rows - 1));
    for (const [name, c] of this.cols) {
      const v = row[name] ?? null;
      if (v === null || (typeof v === 'string' && v.trim() === '')) {
        c.missing++;
        continue;
      }
      c.filled++;
      const s = String(v).trim();
      if (c.samples.length < 3 && !c.samples.includes(s)) c.samples.push(s.slice(0, 120));
      if (!c.capped) {
        c.distinct.add(s);
        if (c.distinct.size > DISTINCT_CAP) c.capped = true;
      }
      if (typeof v === 'boolean' || BOOL.test(s)) c.bool++;
      const n = toNumber(v);
      if (n !== null) {
        if (Number.isInteger(n) && (typeof v === 'number' || INT.test(s))) c.int++;
        c.dec++;
        if (n < c.minN) c.minN = n;
        if (n > c.maxN) c.maxN = n;
      } else {
        const d = toIsoDate(v);
        if (d) {
          c.date++;
          if (d < c.minD) c.minD = d;
          if (d > c.maxD) c.maxD = d;
        } else if (SLASH.test(s)) c.ambiguousDate++;
      }
    }
    const hash = rowHash(row);
    if (this.hashes.has(hash)) this.duplicateRows++;
    else this.hashes.add(hash);
    return hash;
  }

  columns(): ColumnProfile[] {
    return [...this.cols.values()].map((c) => {
      const type = typeOf(c);
      return {
        name: c.name,
        key: columnKey(c.name),
        type,
        role: guessRole(c.name),
        filled: c.filled,
        missing: c.missing,
        distinct: c.capped ? null : c.distinct.size,
        min: type === 'integer' || type === 'decimal' ? String(c.minN) : type === 'date' ? c.minD : null,
        max: type === 'integer' || type === 'decimal' ? String(c.maxN) : type === 'date' ? c.maxD : null,
        samples: c.samples,
      };
    });
  }

  issues(): QualityIssue[] {
    const out: QualityIssue[] = [];
    if (this.rows === 0) out.push({ code: 'empty', severity: 'error', message: 'The file has no data rows.', rows: 0 });
    if (this.duplicateRows)
      out.push({
        code: 'duplicate_rows',
        severity: 'warning',
        message: 'Rows that repeat an earlier row exactly. They are kept, and marked.',
        rows: this.duplicateRows,
      });
    for (const c of this.cols.values()) {
      if (c.filled === 0) out.push({ code: 'empty_column', severity: 'info', message: `“${c.name}” has no values.`, rows: this.rows });
      else if (c.missing / this.rows > 0.2)
        out.push({
          code: 'missing_values',
          severity: 'warning',
          message: `“${c.name}” is blank in ${share(c.missing, this.rows).toLowerCase()} of rows.`,
          rows: c.missing,
        });
      if (c.ambiguousDate)
        out.push({
          code: 'ambiguous_dates',
          severity: 'warning',
          message: `“${c.name}” has dates like 04/05/2024 that could be read two ways. They stay as text.`,
          rows: c.ambiguousDate,
        });
      const mixed = c.filled - Math.max(c.dec, c.date, c.bool);
      if (typeOf(c) === 'text' && Math.max(c.dec, c.date) / c.filled > 0.8)
        out.push({
          code: 'mixed_types',
          severity: 'warning',
          message: `“${c.name}” looks like ${c.dec > c.date ? 'numbers' : 'dates'}, but some rows hold text.`,
          rows: mixed,
        });
    }
    return out;
  }
}

const blank = (name: string, missing: number): Tally => ({
  name,
  filled: 0,
  missing,
  int: 0,
  dec: 0,
  date: 0,
  bool: 0,
  ambiguousDate: 0,
  distinct: new Set(),
  capped: false,
  minN: Infinity,
  maxN: -Infinity,
  minD: '9999',
  maxD: '0000',
  samples: [],
});

const typeOf = (c: Tally): ColumnProfile['type'] =>
  c.filled === 0
    ? 'empty'
    : c.bool === c.filled
      ? 'boolean'
      : c.int === c.filled
        ? 'integer'
        : c.dec === c.filled
          ? 'decimal'
          : c.date === c.filled
            ? 'date'
            : 'text';

export const rowHash = (row: Row) =>
  sha256(
    Object.keys(row)
      .sort()
      .map((k) => `${k}=${row[k] ?? ''}`)
      .join('\u0001'),
  ).slice(0, 32);

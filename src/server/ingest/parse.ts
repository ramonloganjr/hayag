import { Readable } from 'node:stream';
import { parse as parseCsv } from 'csv-parse';
import { XMLParser } from 'fast-xml-parser';
import { AppError } from '../errors.ts';
import { decodeBytes } from './extract.ts';

export type Cell = string | number | boolean | null;
export type Row = Record<string, Cell>;
export type Format = 'csv' | 'tsv' | 'xlsx' | 'xls' | 'json' | 'jsonl' | 'xml' | 'parquet';
export const FORMATS: readonly Format[] = ['csv', 'tsv', 'xlsx', 'xls', 'json', 'jsonl', 'xml', 'parquet'];

/** Decides the format from the bytes first and the file name second. */
export function detectFormat(bytes: Uint8Array, name: string): Format {
  const head = Buffer.from(bytes.subarray(0, 8)).toString('latin1');
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (head.startsWith('PAR1')) return 'parquet';
  if (head.startsWith('PK')) return 'xlsx';
  if (head.startsWith('\xD0\xCF\x11\xE0')) return 'xls';
  const text = decodeBytes(bytes.subarray(0, 20_000))
    .replace(/^\uFEFF/, '')
    .trimStart();
  if (text.startsWith('<')) return 'xml';
  if (text.startsWith('[')) return 'json';
  if (text.startsWith('{')) {
    const [first = '', second = ''] = text.split(/\r?\n/);
    try {
      JSON.parse(first);
      if (second.trim().startsWith('{') || ext === 'jsonl' || ext === 'ndjson') return 'jsonl';
    } catch {
      /* a pretty-printed object */
    }
    return 'json';
  }
  if (ext === 'tsv' || (text.split('\n')[0]?.split('\t').length ?? 0) > (text.split('\n')[0]?.split(',').length ?? 0)) return 'tsv';
  if (['csv', 'txt', ''].includes(ext)) return 'csv';
  throw new AppError(415, 'This file type is not supported. Use CSV, XLSX, XLS, JSON, JSONL, XML or Parquet.');
}

/** PostgreSQL cannot store the null character, which some exports use as padding. */
const clean = (s: string) => s.replace(/\0/g, '');

const flatten = (value: unknown, prefix = '', out: Row = {}): Row => {
  if (value instanceof Date) out[prefix] = Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  else if (typeof value === 'bigint') out[prefix] = Number(value);
  else if (Array.isArray(value)) out[prefix] = value.map((v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v))).join('; ');
  else if (value !== null && typeof value === 'object') for (const [k, v] of Object.entries(value)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  else out[prefix] = value === undefined ? null : typeof value === 'string' ? clean(value) : (value as Cell);
  return out;
};

/** Finds the list of records inside a JSON or XML document: the longest array of objects. */
function findRecords(root: unknown): unknown[] {
  if (Array.isArray(root)) return root;
  let best: unknown[] = [];
  const walk = (node: unknown, depth: number) => {
    if (depth > 6 || node === null || typeof node !== 'object') return;
    for (const v of Object.values(node)) {
      if (Array.isArray(v) && v.length > best.length && typeof v[0] === 'object') best = v;
      walk(v, depth + 1);
    }
  };
  walk(root, 0);
  return best.length ? best : [root];
}

/** Yields rows one at a time. CSV, TSV, JSONL and Parquet are streamed. */
export async function* readRows(bytes: Uint8Array, format: Format): AsyncGenerator<Row> {
  switch (format) {
    case 'csv':
    case 'tsv': {
      const parser = Readable.from([Buffer.from(decodeBytes(bytes), 'utf8')]).pipe(
        parseCsv({
          bom: true,
          columns: (header: string[]) => uniqueHeaders(header),
          delimiter: format === 'tsv' ? '\t' : [',', ';', '|'],
          relax_column_count: true,
          skip_empty_lines: true,
          trim: true,
        }),
      );
      for await (const row of parser) yield blankToNull(row as Record<string, string>);
      return;
    }
    case 'jsonl': {
      let line = 0;
      for (const raw of decodeBytes(bytes).split(/\r?\n/)) {
        line++;
        if (!raw.trim()) continue;
        try {
          yield flatten(JSON.parse(raw));
        } catch {
          throw new AppError(422, `Line ${line} is not valid JSON.`);
        }
      }
      return;
    }
    case 'json': {
      let root: unknown;
      try {
        root = JSON.parse(decodeBytes(bytes).replace(/^\uFEFF/, ''));
      } catch {
        throw new AppError(422, 'This file is not valid JSON.');
      }
      for (const r of findRecords(root)) yield flatten(r);
      return;
    }
    case 'xml': {
      const root: unknown = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: '',
        processEntities: false,
        parseTagValue: false,
      }).parse(decodeBytes(bytes));
      for (const r of findRecords(root)) yield flatten(r);
      return;
    }
    case 'xlsx':
    case 'xls': {
      const XLSX = await import('xlsx');
      const book = XLSX.read(bytes, { cellDates: true, dense: true });
      const [name] = book.SheetNames;
      const sheet = name ? book.Sheets[name] : undefined;
      if (!sheet) throw new AppError(422, 'This workbook has no sheets.');
      const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: null, blankrows: false });
      // Government spreadsheets often open with title rows. The header is the first mostly-full row of text.
      const width = Math.max(...grid.slice(0, 50).map((r) => r.filter((c) => c !== null).length), 0);
      const at = grid.findIndex((r) => r.filter((c) => typeof c === 'string' && c.trim()).length >= Math.max(1, Math.ceil(width * 0.6)));
      if (at < 0) throw new AppError(422, 'No header row was found in the first sheet.');
      const headers = uniqueHeaders(grid[at]!.map((c) => String(c ?? '')));
      for (const r of grid.slice(at + 1)) {
        const row: Row = {};
        headers.forEach((h, i) => Object.assign(row, flatten(r[i] ?? null, h)));
        yield row;
      }
      return;
    }
    case 'parquet': {
      const { parquetMetadataAsync, parquetReadObjects } = await import('hyparquet');
      const { compressors } = await import('hyparquet-compressors');
      const file = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const total = Number((await parquetMetadataAsync(file)).num_rows);
      const step = 25_000;
      for (let start = 0; start < total; start += step) {
        const rows = await parquetReadObjects({ file, compressors, rowStart: start, rowEnd: Math.min(start + step, total) });
        for (const r of rows) yield flatten(r);
      }
    }
  }
}

function uniqueHeaders(header: string[]): string[] {
  const seen = new Map<string, number>();
  return header.map((h, i) => {
    const base = h.trim() || `Column ${i + 1}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base} (${n})`;
  });
}

const BLANK = /^(?:|n\/?a|null|none|-+|—|nil|\.)$/i;
const blankToNull = (row: Record<string, string>): Row => Object.fromEntries(Object.entries(row).map(([k, v]) => [clean(k), BLANK.test(v) ? null : clean(v)]));

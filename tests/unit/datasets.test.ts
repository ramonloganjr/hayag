import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { mapColumns, parseContractors, workTypeOf } from '../../src/server/ingest/contracts.ts';
import { detectFormat, readRows, type Format, type Row } from '../../src/server/ingest/parse.ts';
import { columnKey, guessRole, Profiler, rowHash, toIsoDate, toNumber } from '../../src/server/ingest/profile.ts';

const bytes = (s: string) => new TextEncoder().encode(s);
const all = async (data: Uint8Array, format: Format) => {
  const rows: Row[] = [];
  for await (const r of readRows(data, format)) rows.push(r);
  return rows;
};

describe('format detection', () => {
  it('reads the bytes before the file name', () => {
    expect(detectFormat(bytes('<r><i/></r>'), 'data.csv')).toBe('xml');
    expect(detectFormat(bytes('{"a":1}\n{"a":2}'), 'data.json')).toBe('jsonl');
    expect(detectFormat(bytes('{\n "rows": []\n}'), 'data.json')).toBe('json');
    expect(detectFormat(bytes('a\tb\n1\t2'), 'data.txt')).toBe('tsv');
    expect(detectFormat(bytes('PAR1....'), 'x')).toBe('parquet');
  });
  it('refuses a type it cannot read', () => {
    expect(() => detectFormat(bytes('plain words'), 'photo.gif')).toThrow(/not supported/);
  });
});

describe('reading rows', () => {
  it('keeps blanks as missing and quoted commas as data', async () => {
    expect(await all(bytes('name,amount\n"Cruz, Ana","1,200.50"\nBen,\n'), 'csv')).toEqual([
      { name: 'Cruz, Ana', amount: '1,200.50' },
      { name: 'Ben', amount: null },
    ]);
  });
  it('names repeated headers apart instead of losing a column', async () => {
    const [row] = await all(bytes('a,a\n1,2\n'), 'csv');
    expect(Object.values(row!)).toEqual(['1', '2']);
  });
  it('finds the records inside JSON and XML', async () => {
    expect(await all(bytes('{"meta":{"n":2},"data":[{"a":{"b":1}},{"a":{"b":2}}]}'), 'json')).toEqual([{ 'a.b': 1 }, { 'a.b': 2 }]);
    expect(await all(bytes('<r><i><n>One</n></i><i><n>Two</n></i></r>'), 'xml')).toEqual([{ n: 'One' }, { n: 'Two' }]);
  });
  it('does not expand XML entities', async () => {
    const bomb = '<!DOCTYPE r [<!ENTITY a "boom">]><r><i><n>&a;</n></i><i><n>x</n></i></r>';
    expect(JSON.stringify(await all(bytes(bomb), 'xml'))).not.toContain('boom');
  });
  it('names the line of a broken JSONL record', async () => {
    await expect(all(bytes('{"a":1}\n{oops\n'), 'jsonl')).rejects.toThrow(/Line 2/);
  });
  it('skips title rows above a spreadsheet’s header', async () => {
    const sheet = XLSX.utils.aoa_to_sheet([['Republic of the Philippines'], [], ['Name', 'Amount', 'Year'], ['Ana', 5, 2024]]);
    const book = XLSX.utils.book_new(sheet, 'S');
    const data = new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
    expect(await all(data, 'xlsx')).toEqual([{ Name: 'Ana', Amount: 5, Year: 2024 }]);
  });
});

describe('values', () => {
  it('reads peso amounts and refuses near misses', () => {
    expect(toNumber('₱1,234.50')).toBe(1234.5);
    expect(toNumber('PHP 20')).toBe(20);
    for (const v of ['1,23', 'N/A', '12 units', '']) expect(toNumber(v), v).toBeNull();
  });
  it('refuses dates that could be read two ways or do not exist', () => {
    expect(toIsoDate('04/05/2024')).toBeNull();
    expect(toIsoDate('2024-02-30')).toBeNull();
    expect(toIsoDate('25/12/2024')).toBe('2024-12-25');
    expect(toIsoDate('12/25/2024')).toBe('2024-12-25');
    expect(toIsoDate('January 5, 2024')).toBe('2024-01-05');
  });
  it('guesses what a column holds', () => {
    expect(guessRole('Approved Budget')).toBe('amount');
    expect(guessRole('Contractor')).toBe('contractor');
    expect(guessRole('zzz')).toBeNull();
    expect(columnKey('netWorth (PHP)')).toBe('net_worth_php');
  });
});

describe('quality report', () => {
  const p = new Profiler();
  const rows: Row[] = [
    { id: 1, when: '04/05/2024', note: null, amt: '5' },
    { id: 2, when: '04/05/2024', note: null, amt: '7.5' },
    { id: 2, when: '04/05/2024', note: null, amt: '7.5' },
  ];
  rows.forEach((r) => p.add(r));
  it('counts repeats, empty columns and unclear dates', () => {
    const codes = p.issues().map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(['duplicate_rows', 'empty_column', 'ambiguous_dates']));
  });
  it('infers types and ranges', () => {
    const col = Object.fromEntries(p.columns().map((c) => [c.name, c]));
    expect(col['id']).toMatchObject({ type: 'integer', min: '1', max: '2', distinct: 2 });
    expect(col['amt']).toMatchObject({ type: 'decimal', max: '7.5' });
    expect(col['when']?.type).toBe('text');
    expect(col['note']?.type).toBe('empty');
  });
  it('gives the same row the same mark whatever the column order', () => {
    expect(rowHash({ a: 1, b: 2 })).toBe(rowHash({ b: 2, a: 1 }));
    expect(rowHash({ a: 1, b: 2 })).not.toBe(rowHash({ a: 2, b: 1 }));
  });
});

describe('public works contracts', () => {
  it('splits joint ventures and keeps former names and license numbers', () => {
    expect(parseContractors('SUNWEST, INC. (FORMERLY: SUNWEST CONSTRUCTION) (12345) / QM BUILDERS ([REVOKED] 678)')).toMatchObject([
      { key: 'lic:12345', name: 'SUNWEST, INC.', formerName: 'SUNWEST CONSTRUCTION' },
      { key: 'lic:678', name: 'QM BUILDERS', licenseFlag: 'REVOKED' },
    ]);
    expect(parseContractors(null)).toEqual([]);
  });
  it('does not guess a work type the source did not give', () => {
    expect(workTypeOf('Flood Control and Drainage')).toBe('Flood control and drainage');
    expect(workTypeOf('GAA 2025 SSP')).toBe('Not classified by source');
    expect(workTypeOf(null)).toBe('Not classified by source');
  });
  it('matches headers whatever their case', () => {
    expect(mapColumns(['ContractId', 'Description'])).toMatchObject({ contractNo: 'ContractId', description: 'Description' });
  });
});

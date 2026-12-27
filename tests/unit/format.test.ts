import { describe, expect, it } from 'vitest';
import { formatBytes, formatDate, formatPeso, formatPesoShort, formatStamp, plural, share } from '../../src/lib/format.ts';

describe('dates', () => {
  it('writes only the precision the source gives', () => {
    expect(formatDate('2026-12-17')).toBe('December 17, 2026');
    expect(formatDate('2026-12-01', 'month')).toBe('December 2026');
    expect(formatDate('2026-01-01', 'year')).toBe('2026');
  });
  it('says so when there is no date', () => {
    expect(formatDate(null)).toBe('Date not recorded');
    expect(formatDate('not a date')).toBe('Date not recorded');
    expect(formatStamp(null)).toBe('Not recorded');
  });
  it('uses the Philippine day, not the server’s', () => {
    expect(formatStamp('2026-12-26T17:00:00Z')).toBe('December 27, 2026');
  });
});

describe('money', () => {
  it('never shows a missing amount as zero', () => {
    for (const empty of [null, undefined, '']) {
      expect(formatPeso(empty)).toBe('Not stated');
      expect(formatPesoShort(empty)).toBe('Not stated');
    }
    expect(formatPeso(0)).toBe('₱0.00');
  });
  it('shortens large amounts', () => {
    expect(formatPesoShort('289500000')).toBe('₱289.5 million');
    expect(formatPesoShort(6_379_000_000_000)).toBe('₱6.38 trillion');
    expect(formatPesoShort(950)).toBe('₱950');
  });
});

describe('share', () => {
  it('does not round a gap away', () => {
    expect(share(248_036, 248_220)).toBe('Over 99%');
    expect(share(1, 1000)).toBe('Under 1%');
  });
  it('keeps the true ends', () => {
    expect(share(10, 10)).toBe('100%');
    expect(share(0, 10)).toBe('0%');
    expect(share(0, 0)).toBe('0%');
    expect(share(1, 3, 1)).toBe('33.3%');
  });
});

it('counts and sizes read naturally', () => {
  expect(plural(1, 'record')).toBe('1 record');
  expect(plural(1200, 'record')).toBe('1,200 records');
  expect(formatBytes(24_326_111)).toBe('23.2 MB');
});

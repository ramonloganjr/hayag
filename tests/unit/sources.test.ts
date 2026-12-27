import { describe, expect, it } from 'vitest';
import { regionCodeOf, regionOfPlace } from '../../src/domain/regions.ts';
import { checkDisclosure } from '../../src/server/disclosures.ts';
import { decodeBytes, htmlToText } from '../../src/server/ingest/extract.ts';
import { assertPublicUrl, waitAsked } from '../../src/server/ingest/fetch.ts';
import { readDepartures, sortNameOf } from '../../src/server/ingest/rosters.ts';
import { plain, section, tables, templates } from '../../src/server/ingest/wikitable.ts';

describe('addresses staff may ask the server to read', () => {
  it.each([
    'http://127.0.0.1/',
    'http://localhost:5432/',
    'http://10.0.0.8/',
    'http://169.254.169.254/latest/meta-data',
    'http://192.168.1.1',
    'http://[::1]/',
    'http://[::ffff:10.0.0.1]/',
    'http://[fd00::1]/',
    'http://100.64.0.1/',
    'http://2130706433/',
    'http://[64:ff9b::a00:1]/',
    'http://0x7f.1/',
    'file:///etc/passwd',
    'ftp://example.com/x',
    'https://user:secret@example.com/',
    'not an address',
  ])('refuses %s', async (url) => {
    await expect(assertPublicUrl(url)).rejects.toThrow();
  });
  it('allows a public address', async () => {
    expect((await assertPublicUrl('https://93.184.216.34/page')).pathname).toBe('/page');
  });
});

describe('page text', () => {
  it('drops scripts and markup and keeps words apart', () => {
    const out = htmlToText('<html><script>evil()</script><p>One &amp; two</p><p>Three</p></html>');
    expect(out).not.toContain('evil');
    expect(out).toMatch(/One & two\s+Three/);
  });
  it('reads the older encoding used by law sites', () => {
    expect(decodeBytes(new Uint8Array([0x50, 0x65, 0xf1, 0x61]), 'text/html; charset=iso-8859-1')).toBe('Peña');
  });
});

describe('statements of assets', () => {
  it('accepts figures that add up', () => {
    expect(checkDisclosure({ totalAssets: '100.00', totalLiabilities: '40.00', netWorth: '60.00' })).toEqual([]);
  });
  it('asks about figures that do not, without changing them', () => {
    const [issue] = checkDisclosure({ totalAssets: '100.00', totalLiabilities: '40.00', netWorth: '75.00' });
    expect(issue?.code).toBe('arithmetic');
    expect(issue?.message).toContain('shown unchanged');
  });
  it('says when it cannot check', () => {
    expect(checkDisclosure({ totalAssets: null, totalLiabilities: null, netWorth: '5.00' })[0]?.code).toBe('partial');
  });
});

describe('rosters', () => {
  const table = `== Members ==
{| class="wikitable"
! District !! Name !! Party
|-
| rowspan="2" | Abra || [[Jane Cruz|Jane Cruz]]<ref>x</ref> || {{Abbr|LP|Liberal}}
|-
| [[Juan Reyes (politician)|Juan Reyes]] || ''none''
|}
== Notes ==
later`;
  it('copies spanned cells into every row they cover', () => {
    const [grid] = tables(section(table, /^Members$/));
    expect(grid?.map((r) => r.map((c) => c.text))).toEqual([
      ['District', 'Name', 'Party'],
      ['Abra', 'Jane Cruz', 'LP'],
      ['Abra', 'Juan Reyes', 'none'],
    ]);
  });
  it('reads nested templates', () => {
    expect(templates('{{a|{{b|1}}|2}}', /^a$/)).toEqual([['a', '{{b|1}}', '2']]);
    expect(plain('{{sortname|Ana|Cruz}} [[X|Y]]')).toBe('Ana Cruz Y');
  });
  it('does not count a suspension as leaving office', () => {
    const w = `== Changes in membership ==
{| class="wikitable"
! Date !! Member !! Reason
|-
| March 1, 2026 || [[Ana Cruz]] || Suspended for 60 days
|-
| April 2, 2026 || [[Ben Reyes]] || Resigned
|}`;
    const left = readDepartures(w);
    expect(left.has('Ana Cruz')).toBe(false);
    expect(left.get('Ben Reyes')).toEqual({ on: '2026-04-02', reason: 'Resigned' });
  });
  it('files family names with their particles and suffixes', () => {
    expect(sortNameOf('Ana dela Cruz')).toBe('dela Cruz, Ana');
    expect(sortNameOf('Ana Uy')).toBe('Uy, Ana');
    expect(sortNameOf('Ben Bong Reyes Jr.')).toBe('Reyes Jr., Ben Bong');
  });
});

describe('regions', () => {
  it('uses the 2024 Negros Island Region', () => {
    expect(regionOfPlace('Negros Occidental')).toBe('18');
    expect(regionOfPlace('Siquijor')).toBe('18');
  });
  it('knows region labels and admits what it does not know', () => {
    expect(regionCodeOf('Central Office')).toBe('00');
    expect(regionCodeOf('Region IV-B')).toBe('17');
    expect(regionCodeOf('Atlantis')).toBeNull();
    expect(regionOfPlace('Atlantis')).toBeNull();
  });
});

describe('a site that asks us to slow down', () => {
  it('is given the time it asked for, in seconds or as a date', () => {
    expect(waitAsked('30')).toBe(30_000);
    expect(waitAsked('Sun, 27 Dec 2026 00:01:00 GMT', Date.parse('2026-12-27T00:00:00Z'))).toBe(60_000);
    expect(waitAsked('Sun, 27 Dec 2026 00:00:00 GMT', Date.parse('2026-12-27T00:01:00Z'))).toBe(0);
    expect(waitAsked(null)).toBe(0);
    expect(waitAsked('soon')).toBe(0);
  });
});

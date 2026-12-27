import { describe, expect, it } from 'vitest';
import { nameKey, passageAround, quoteAppearsIn, slugify, trigramSimilarity, inSentence } from '../../src/lib/text.ts';

const text = `The Court holds that  the petitioner is a
natural-born citizen of the “Philippines”. The petition is, therefore, GRANTED.`;

describe('quotes', () => {
  it('accepts exact words despite spacing, line breaks and quote styles', () => {
    expect(quoteAppearsIn('petitioner is a natural-born citizen of the "Philippines"', text)).toBe(true);
  });
  it('refuses changed or invented words', () => {
    expect(quoteAppearsIn('petitioner is not a natural-born citizen', text)).toBe(false);
    expect(quoteAppearsIn('', text)).toBe(false);
  });
  it('needs passages joined by an ellipsis to be in order', () => {
    expect(quoteAppearsIn('The Court holds … petition is', text)).toBe(true);
    expect(quoteAppearsIn('petition is … The Court holds', text)).toBe(false);
  });
  it('shows a quote in its place, in the original wording', () => {
    const p = passageAround(text, 'natural-born citizen of the Philippines');
    expect(p?.match).toBe('natural-born citizen of the “Philippines”.');
    expect(p?.before).toContain('petitioner');
    expect(p?.after).toContain('GRANTED');
    expect(passageAround(text, 'words that are absent')).toBeNull();
  });
});

describe('names', () => {
  it('makes readable addresses', () => {
    expect(slugify('Joel Peña  Jr.')).toBe('joel-pena-jr');
  });
  it('proposes a match despite suffixes, nicknames and order', () => {
    expect(nameKey('Carmelo Lazatin Jr.')).toBe(nameKey('Lazatin, Carmelo II'));
    expect(nameKey('Rodrigo “Roddy” Santos')).toBe(nameKey('Rodrigo Santos'));
  });
  it('scores similar names higher than different ones', () => {
    expect(trigramSimilarity('Jay Khonghun', 'Jaq Khonghun')).toBeGreaterThan(0.6);
    expect(trigramSimilarity('Jay Khonghun', 'Maria Reyes')).toBeLessThan(0.1);
  });
});

describe('a label inside a sentence', () => {
  it('keeps proper names capitalized', () => {
    expect(inSentence('Ruled not a Philippine citizen at the time')).toBe('ruled not a Philippine citizen at the time');
    expect(inSentence('Dual citizen by birth')).toBe('dual citizen by birth');
    expect(inSentence('Supreme Court justice')).toBe('Supreme Court justice');
  });
});

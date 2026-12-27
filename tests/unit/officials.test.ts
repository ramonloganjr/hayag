import { describe, expect, it } from 'vitest';
import { heldReasons, mixedCase, personName } from '../../src/server/ingest/officials.ts';

describe('names on an uploaded list', () => {
  it.each([
    ['DELA CRUZ, JUAN M. JR.', '', 'Juan M. Dela Cruz Jr.'],
    ['DELA CRUZ, JUAN JR. M.', '', 'Juan M. Dela Cruz Jr.'],
    ['Santos', 'Maria Clara', 'Maria Clara Santos'],
    ['Juan Cruz, Jr.', '', 'Juan Cruz Jr.'],
    ['Hon. Pedro Reyes III', '', 'Pedro Reyes III'],
    ['Maria McCoy-Tan', '', 'Maria McCoy-Tan'],
    ["PEÑAFRANCIA, JOSÉ O'NEIL", '', "José O'Neil Peñafrancia"],
    ['JUAN DE LEON', '', 'Juan de Leon'],
  ])('%s %s', (raw, given, out) => expect(personName(raw, given)).toBe(out));

  it.each(['', '  ', 'VACANT', 'N/A', '(Vacant)', '-', '123'])('is not a name: “%s”', (raw) => expect(personName(raw)).toBeNull());

  it('leaves mixed case alone', () => {
    expect(mixedCase('LANAO DEL SUR')).toBe('Lanao del Sur');
    expect(mixedCase('Lanao Del Sur')).toBe('Lanao Del Sur');
    expect(mixedCase('NCR')).toBe('Ncr');
  });
  it('groups alike reasons', () => {
    const held = ['Ana', 'Ben'].map((name, row) => ({ row, name, reason: `${name} is on file for this seat.` }));
    expect(heldReasons(held)).toEqual([['Someone else is on file for this seat.', 2]]);
  });
});

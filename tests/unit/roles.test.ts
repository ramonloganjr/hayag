import { describe, expect, it } from 'vitest';
import { can, REVIEW_STEP, REVIEW_STEP_KEYS, ROLE_KEYS, stepsFor } from '../../src/domain/roles.ts';
import { PUBLIC_STATES, SENSITIVE_TYPES } from '../../src/domain/vocab.ts';
import { PUBLIC, statesFor, viewerFor } from '../../src/server/viewer.ts';

describe('separation of duties', () => {
  it('gives no role but super administrator every sign-off', () => {
    for (const role of ROLE_KEYS.filter((r) => r !== 'super_admin'))
      expect(
        REVIEW_STEP_KEYS.every((s) => can(role, REVIEW_STEP[s].permission)),
        role,
      ).toBe(false);
  });
  it('requires a legal review for every kind of record about a person’s conduct', () => {
    for (const type of ['citizenship', 'case', 'case_event', 'relationship'] as const) expect(SENSITIVE_TYPES.has(type), type).toBe(true);
    expect(stepsFor(true)).toContain('legal_review');
  });
  it('lets only super administrators manage accounts', () => {
    expect(ROLE_KEYS.filter((r) => can(r, 'users.manage'))).toEqual(['super_admin']);
  });
  it('gives signed-out visitors nothing', () => {
    expect(can(null, 'workspace.use')).toBe(false);
    expect(can('contributor', 'staff.view')).toBe(false);
  });
});

describe('what a viewer may see', () => {
  const user = (role: 'editor' | 'contributor') => ({ id: 'x', name: 'X', email: 'x@x.test', role });
  it('shows the public only published and disputed records', () => {
    expect(statesFor(PUBLIC)).toEqual([...PUBLIC_STATES]);
  });
  it('ignores a preview request from anyone who is not staff', () => {
    expect(viewerFor(user('contributor'), true).preview).toBe(false);
    expect(viewerFor(null, true).preview).toBe(false);
    expect(statesFor(viewerFor(user('editor'), true))).toContain('pending_review');
  });
});

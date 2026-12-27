import { inArray } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { can } from '../domain/roles.ts';
import { PUBLIC_STATES, type RecordState } from '../domain/vocab.ts';
import type { SessionUser } from './auth.ts';

/**
 * Who is looking. Every query that returns publishable records takes a viewer,
 * so unpublished material can only appear for staff who asked to preview it.
 */
export type Viewer = { user: SessionUser | null; preview: boolean };
export const PUBLIC: Viewer = { user: null, preview: false };

export const viewerFor = (user: SessionUser | null, wantsPreview: boolean): Viewer => ({
  user,
  preview: wantsPreview && can(user?.role, 'staff.view'),
});

export const statesFor = (v: Viewer): RecordState[] => (v.preview ? [...PUBLIC_STATES, 'pending_review', 'draft'] : [...PUBLIC_STATES]);

export const visible = (state: PgColumn, v: Viewer) => inArray(state, statesFor(v));

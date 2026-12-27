import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { db, t } from '../../src/db/client.ts';
import { SYSTEM } from '../../src/server/audit.ts';
import type { SessionUser } from '../../src/server/auth.ts';
import { addVersion } from '../../src/server/ingest/documents.ts';
import { PUBLIC, viewerFor } from '../../src/server/viewer.ts';
import {
  addEntry,
  createCollection,
  deleteCollection,
  getCollection,
  itemsOf,
  listCollections,
  saveItem,
  timelineOf,
  updateCollection,
} from '../../src/server/workspace.ts';
import { document, save, statusOf, user } from './helpers.ts';

let owner: SessionUser, other: SessionUser, admin: SessionUser, staff: SessionUser;
beforeAll(async () => {
  [owner, other, admin, staff] = await Promise.all([user('contributor'), user('contributor'), user('super_admin'), user('research_analyst')]);
});

describe('private collections', () => {
  it('are invisible to everyone else, administrators included', async () => {
    const id = await createCollection(owner, { title: 'My notes' });
    for (const who of [other, admin, staff]) {
      expect(await statusOf(getCollection(id, who))).toBe(404);
      expect((await listCollections(who)).some((c) => c.id === id)).toBe(false);
      expect(await statusOf(deleteCollection(id, who))).toBe(404);
    }
    expect((await getCollection(id, owner)).mine).toBe(true);
  });
  it('can be shared with the team by staff only, and stay read-only for the team', async () => {
    const mine = await createCollection(owner, { title: 'Public contributor' });
    expect(await statusOf(updateCollection(mine, owner, { title: 'x', visibility: 'team' }))).toBe(403);
    const shared = await createCollection(staff, { title: 'Team work' });
    await updateCollection(shared, staff, { title: 'Team work', visibility: 'team' });
    expect((await getCollection(shared, admin)).mine).toBe(false);
    expect(await statusOf(updateCollection(shared, admin, { title: 'Taken over' }))).toBe(403);
    expect(await statusOf(getCollection(shared, other))).toBe(404);
  });
});

describe('saved records', () => {
  it('must be ones the person can see', async () => {
    const id = await createCollection(owner, { title: 'Saving' });
    const hidden = await save('organization', null, staff, { name: 'Unpublished Org For Saving', kind: 'company' });
    expect(await statusOf(saveItem(id, owner, PUBLIC, { type: 'organization', id: hidden.id }))).not.toBeNull();
    const doc = await document('Visible words.');
    await saveItem(id, owner, PUBLIC, { type: 'document', id: doc.id });
    await saveItem(id, owner, PUBLIC, { type: 'document', id: doc.id });
    expect((await itemsOf(id, PUBLIC)).items).toHaveLength(1);
  });
  it('disappear from view, with a notice, when the record is taken down', async () => {
    const id = await createCollection(owner, { title: 'Taken down' });
    const doc = await document('Words that will go.');
    await saveItem(id, owner, PUBLIC, { type: 'document', id: doc.id });
    await db.update(t.documents).set({ state: 'withdrawn' }).where(eq(t.documents.id, doc.id));
    const { items, gone } = await itemsOf(id, PUBLIC);
    expect(items).toHaveLength(0);
    expect(gone).toHaveLength(1);
  });
  it('build a timeline in which every entry has a source', async () => {
    const id = await createCollection(owner, { title: 'Timeline' });
    const doc = await document('Dated words.');
    await addEntry(id, owner, PUBLIC, { occurredOn: '2024-03-01', title: 'Second', documentId: doc.id });
    await addEntry(id, owner, PUBLIC, { occurredOn: '2020-03-01', title: 'First', documentId: doc.id });
    expect(
      await statusOf(addEntry(id, owner, PUBLIC, { occurredOn: '2020-03-01', title: 'No source', documentId: '00000000-0000-4000-8000-000000000000' })),
    ).not.toBeNull();
    const rows = await timelineOf(id, [], viewerFor(owner, false));
    expect(rows.map((r) => r.title)).toEqual(['First', 'Second']);
  });
});

it('a document read twice without change stays one version', async () => {
  const doc = await document('Same words.');
  const bytes = new TextEncoder().encode('<html><body><p>Same words.</p></body></html>');
  expect((await addVersion(doc.id, { bytes, contentType: 'text/html', from: 'test' }, SYSTEM)).isNew).toBe(false);
  const next = new TextEncoder().encode('<html><body><p>Other words.</p></body></html>');
  expect(await addVersion(doc.id, { bytes: next, contentType: 'text/html', from: 'test' }, SYSTEM)).toMatchObject({ isNew: true, version: 2 });
});

import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { db, pg, t } from '../../src/db/client.ts';
import { getFile, pathOf, putFile } from '../../src/lib/storage.ts';
import { writeFile } from 'node:fs/promises';
import { verifyAudit } from '../../src/server/admin.ts';
import { audit, SYSTEM } from '../../src/server/audit.ts';
import { listSources } from '../../src/server/manage.ts';
import { document, save, user } from './helpers.ts';

const refused = (run: Promise<unknown>) => expect(run).rejects.toThrow();

describe('history that cannot be rewritten', () => {
  it('refuses to change or delete stored documents, versions, sign-offs and log entries', async () => {
    await document('Some words.');
    await save('organization', null, await user('research_analyst'), { name: 'History Test Org', kind: 'company' });
    await audit(SYSTEM, 'test.entry');
    await refused(pg`update document_versions set text = 'changed'`);
    await refused(pg`delete from document_versions`);
    await refused(pg`update record_versions set change_note = 'changed'`);
    await refused(pg`delete from record_versions`);
    await refused(pg`update audit_log set actor_label = 'Nobody'`);
    await refused(pg`delete from audit_log`);
  });

  it('notices when someone with database access alters the log anyway', async () => {
    for (let i = 0; i < 5; i++) await audit(SYSTEM, 'test.chain', null, { i });
    expect(await verifyAudit()).toBeNull();
    const [row] = await db
      .select({ id: t.auditLog.id })
      .from(t.auditLog)
      .where(sql`action = 'test.chain' and detail->>'i' = '2'`);
    const tamper = (label: string) =>
      pg.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`update audit_log set actor_label = ${label} where id = ${row!.id}`;
      });
    await tamper('Someone else');
    expect(await verifyAudit()).toBe(Number(row!.id));
    await tamper(SYSTEM.label);
    expect(await verifyAudit()).toBeNull();
  });

  it('keeps the chain whole when many entries arrive at once', async () => {
    await Promise.all(Array.from({ length: 40 }, (_, i) => audit(SYSTEM, 'test.parallel', null, { i })));
    expect(await verifyAudit()).toBeNull();
  });
});

describe('staff lists', () => {
  it('counts the documents of each source', async () => {
    const { id } = await document('Counted once.');
    const [doc] = await db.select().from(t.documents).where(eq(t.documents.id, id));
    expect((await listSources()).find((x) => x.source.id === doc!.sourceId)?.documents).toBe(1);
  });
});

describe('stored files', () => {
  it('are found by their own fingerprint, and a changed file is not served', async () => {
    const { key } = await putFile(new TextEncoder().encode('original'));
    expect((await getFile(key)).toString()).toBe('original');
    await writeFile(pathOf(key), 'altered');
    await expect(getFile(key)).rejects.toThrow(/does not match/);
  });
  it('cannot be reached through a crafted key', () => {
    for (const key of ['../../etc/passwd', '/etc/passwd', 'aa/../../x', '']) expect(() => pathOf(key)).toThrow();
  });
});

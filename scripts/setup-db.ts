import { eq } from 'drizzle-orm';
import { closeDb, db, t } from '../src/db/client.ts';
import type { Role } from '../src/domain/roles.ts';
import { ROLE } from '../src/domain/roles.ts';
import { env } from '../src/lib/env.ts';
import { SYSTEM } from '../src/server/audit.ts';
import { createUser } from '../src/server/auth.ts';
import { loadReference } from '../src/server/ingest/curated.ts';

/** Fills reference tables and schedules. Safe to run again. */
await loadReference();

const DAY = 24;
const schedules = [
  { kind: 'sources.check', label: 'Check that sources answer', everyHours: DAY },
  { kind: 'privacy.cleanup', label: 'Delete personal details that are past their time', everyHours: DAY },
  { kind: 'rosters.sync', label: 'Update rosters of sitting officials', everyHours: 7 * DAY },
  { kind: 'documents.refresh', label: 'Re-read laws and decisions for changes', everyHours: 30 * DAY },
  { kind: 'quotes.recheck', label: 'Re-check quotes against stored documents', everyHours: 7 * DAY },
];
for (const s of schedules)
  await db
    .insert(t.schedules)
    .values({ ...s, nextRunAt: new Date(Date.now() + s.everyHours * 3_600_000) })
    .onConflictDoNothing();

const password = process.env['DEV_SEED_PASSWORD'];
if (env().NODE_ENV !== 'production' && password) {
  const staff: [Role, string][] = [
    ['super_admin', 'admin'],
    ['research_admin', 'research'],
    ['research_analyst', 'analyst'],
    ['legal_reviewer', 'legal'],
    ['data_verifier', 'verifier'],
    ['editor', 'editor'],
    ['contributor', 'contributor'],
  ];
  for (const [role, local] of staff) {
    const email = `${local}@hayag.test`;
    const [has] = await db.select({ id: t.users.id }).from(t.users).where(eq(t.users.email, email));
    if (!has) await createUser({ email, name: `Local ${ROLE[role].toLowerCase()}`, role, password }, SYSTEM);
  }
  console.log('Local staff accounts are ready: <role>@hayag.test. The password is DEV_SEED_PASSWORD in .env.');
}
console.log('Reference data and schedules are ready.');
await closeDb();

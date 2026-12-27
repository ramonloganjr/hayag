import { eq } from 'drizzle-orm';
import { db, t } from '../../db/client.ts';
import type { AccessStatus } from '../../domain/vocab.ts';
import { AppError } from '../errors.ts';
import { politeFetch } from './fetch.ts';

/** Asks a source for its front page and records honestly how it answered. */
export async function checkSource(sourceId: string) {
  const [s] = await db.select().from(t.sources).where(eq(t.sources.id, sourceId));
  if (!s) throw new AppError(404, 'That source does not exist.');
  let outcome: AccessStatus = 'unreachable';
  let httpStatus: number | null = null;
  let latencyMs: number | null = null;
  let note: string | null = null;
  try {
    const got = await politeFetch(s.url, { timeoutMs: 25_000, maxBytes: 20_000_000 });
    httpStatus = got.status;
    latencyMs = got.latencyMs;
    outcome = got.refused ? 'blocked' : got.ok ? 'open' : 'unreachable';
    if (got.refused) note = `The site answered ${got.status} and refused an automated reader.`;
  } catch (e) {
    note = e instanceof Error ? e.message.slice(0, 200) : 'No answer.';
  }
  await db.insert(t.sourceChecks).values({ sourceId, outcome, httpStatus, latencyMs, note });
  // A site can open its front page and still refuse its documents. Keep that known limit.
  const documentsRefused = s.accessNote?.startsWith('Documents refused') && outcome === 'open';
  await db
    .update(t.sources)
    .set({ accessStatus: documentsRefused ? 'blocked' : outcome, lastCheckedAt: new Date() })
    .where(eq(t.sources.id, sourceId));
  return { outcome, httpStatus };
}

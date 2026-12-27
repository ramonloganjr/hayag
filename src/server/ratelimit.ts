import { lt, sql } from 'drizzle-orm';
import { db, t } from '../db/client.ts';
import { AppError } from './errors.ts';

/** Fixed-window limiter kept in PostgreSQL, so it holds across several app instances. */
export async function hit(key: string, limit: number, windowSeconds: number) {
  const windowStart = new Date(Math.floor(Date.now() / (windowSeconds * 1000)) * windowSeconds * 1000);
  const [row] = await db
    .insert(t.rateLimits)
    .values({ key, windowStart, hits: 1 })
    .onConflictDoUpdate({
      target: [t.rateLimits.key, t.rateLimits.windowStart],
      set: { hits: sql`${t.rateLimits.hits} + 1` },
    })
    .returning({ hits: t.rateLimits.hits });
  if (Math.random() < 0.01) {
    await db.delete(t.rateLimits).where(lt(t.rateLimits.windowStart, new Date(Date.now() - 86_400_000)));
  }
  if ((row?.hits ?? 0) > limit) {
    const minutes = Math.max(1, Math.ceil((windowStart.getTime() + windowSeconds * 1000 - Date.now()) / 60_000));
    throw new AppError(429, `Too many attempts. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`);
  }
}

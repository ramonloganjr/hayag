import type { APIRoute } from 'astro';
import { sql } from 'drizzle-orm';
import { db } from '../db/client.ts';

/** For load balancers and container checks: answers 200 only when the database answers. */
export const GET: APIRoute = async () => {
  const ok = await db.execute(sql`select 1`).then(
    () => true,
    () => false,
  );
  return new Response(ok ? 'ok' : 'database unavailable', { status: ok ? 200 : 503, headers: { 'cache-control': 'no-store' } });
};

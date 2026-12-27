import { Q } from '../../../server/api-catalog.ts';
import { endpoint, json } from '../../../server/api.ts';
import { AppError } from '../../../server/errors.ts';
import { neighbours } from '../../../server/queries/relationships.ts';

export const GET = endpoint(Q.connections, async ({ focus }, ctx) => {
  // Staff who turned on preview see the same graph the page shows them. It is never cached.
  const data = await neighbours(focus, ctx.locals.viewer);
  if (!data) throw new AppError(404, 'Nothing published matches that reference.');
  return json({ data }, ctx.locals.viewer.preview ? { headers: { 'cache-control': 'private, no-store' } } : {});
});

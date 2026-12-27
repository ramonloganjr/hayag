import type { APIRoute } from 'astro';
import { z } from 'zod';
import { isoDay } from '../../../lib/format.ts';
import { exportAudit } from '../../../server/admin.ts';
import { csv } from '../../../server/api.ts';
import { audit } from '../../../server/audit.ts';
import { actorOf } from '../../../server/auth.ts';
import { readQuery, requireUser, text } from '../../../server/http.ts';

export const GET: APIRoute = async ({ locals, url }) => {
  const user = requireUser(locals, 'audit.view');
  const q = readQuery(url, z.object({ q: text, action: text }));
  const rows = await exportAudit(q);
  await audit(actorOf(user), 'audit.exported', null, { rows: rows.length, ...q });
  return csv(rows, ['id', 'at', 'actor', 'action', 'target_type', 'target_id', 'detail', 'hash'], `audit-log-${isoDay(new Date())}`);
};

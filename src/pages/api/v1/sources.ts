import { csv, endpoint, json } from '../../../server/api.ts';
import { Q } from '../../../server/api-catalog.ts';
import { listSources } from '../../../server/queries/documents.ts';

export const GET = endpoint(Q.sources, async ({ format }) => {
  const rows = (await listSources()).map((s) => ({
    slug: s.slug,
    name: s.name,
    organization: s.organization,
    kind: s.kind,
    url: s.url,
    holds: s.holds,
    access: s.accessStatus,
    accessNote: s.accessNote,
    limitations: s.limitations,
    license: s.license,
    lastCheckedAt: s.lastCheckedAt,
  }));
  if (format === 'csv') return csv(rows, Object.keys(rows[0] ?? {}), 'sources');
  return json({ data: rows, meta: { total: rows.length } });
});

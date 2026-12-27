import { csv, endpoint, json, listMeta } from '../../../../server/api.ts';
import { Q } from '../../../../server/api-catalog.ts';
import { listOfficials } from '../../../../server/queries/officials.ts';
import { PUBLIC } from '../../../../server/viewer.ts';

const COLUMNS = ['slug', 'name', 'office', 'officeCode', 'place', 'region', 'district', 'party', 'startedOn', 'endedOn', 'isCurrent', 'verification'];

export const GET = endpoint(Q.officials, async ({ format, ...f }) => {
  const r = await listOfficials(f, PUBLIC);
  if (format === 'csv') return csv(r.rows, COLUMNS, 'officials');
  return json({ data: r.rows, meta: listMeta(r) });
});

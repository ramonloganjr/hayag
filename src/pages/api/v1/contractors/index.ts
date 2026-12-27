import { csv, endpoint, json, listMeta } from '../../../../server/api.ts';
import { Q } from '../../../../server/api-catalog.ts';
import { listContractors } from '../../../../server/queries/contracts.ts';

const COLUMNS = ['key', 'name', 'formerName', 'licenseNo', 'licenseFlag', 'nameVariants', 'contractCount', 'soloValue', 'jointValue', 'firstYear', 'lastYear'];

export const GET = endpoint(Q.contractors, async ({ format, ...f }) => {
  const r = await listContractors(f);
  if (format === 'csv') return csv(r.rows, COLUMNS, 'contractors');
  return json({ data: r.rows, meta: { ...listMeta(r), note: 'soloValue counts contracts held alone. jointValue counts whole contracts shared with others.' } });
});

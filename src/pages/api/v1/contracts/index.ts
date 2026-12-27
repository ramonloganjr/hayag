import { csv, endpoint, json, listMeta } from '../../../../server/api.ts';
import { Q } from '../../../../server/api-catalog.ts';
import { AppError } from '../../../../server/errors.ts';
import { contractsVersion, listContracts } from '../../../../server/queries/contracts.ts';

const COLUMNS = [
  'contractNo',
  'description',
  'category',
  'workType',
  'status',
  'budget',
  'progress',
  'office',
  'regionCode',
  'contractorRaw',
  'startedOn',
  'completedOn',
  'year',
  'lat',
  'lng',
  'flags',
];
const NOTE = 'Budgets are not payments. Flags name problems found in the source row.';

export const GET = endpoint(Q.contracts, async ({ format, ...f }) => {
  const v = await contractsVersion();
  if (!v) throw new AppError(404, 'No contracts dataset is loaded.');
  const r = await listContracts(v.version.id, f);
  if (format === 'csv') return csv(r.rows, COLUMNS, 'contracts', NOTE);
  return json({
    data: r.rows.map(({ id: _i, ...c }) => c),
    meta: { ...listMeta(r), budgetTotal: r.budget, withBudget: r.withBudget, dataset: v.dataset.slug, datasetVersion: v.version.version, note: NOTE },
  });
});

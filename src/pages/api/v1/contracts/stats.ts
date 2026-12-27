import { csv, endpoint, json } from '../../../../server/api.ts';
import { Q } from '../../../../server/api-catalog.ts';
import { AppError } from '../../../../server/errors.ts';
import { regionLabel } from '../../../../domain/regions.ts';
import { contractsVersion, statsBy } from '../../../../server/queries/contracts.ts';

export const GET = endpoint(Q.contractStats, async ({ by, format, ...f }) => {
  const v = await contractsVersion();
  if (!v) throw new AppError(404, 'No contracts dataset is loaded.');
  const rows = (await statsBy(v.version.id, by === 'region' ? 'regionCode' : by, f)).map((r) => ({
    [by]: r.key,
    ...(by === 'region' ? { name: regionLabel(r.key) } : {}),
    contracts: r.contracts,
    withBudget: r.withBudget,
    budget: r.budget,
  }));
  if (format === 'csv') return csv(rows, [by, ...(by === 'region' ? ['name'] : []), 'contracts', 'withBudget', 'budget'], `contracts-by-${by.toLowerCase()}`);
  return json({
    data: rows,
    meta: {
      dataset: v.dataset.slug,
      datasetVersion: v.version.version,
      note: 'Budgets are not payments. A key of 0 or an empty key means the source gives none.',
    },
  });
});

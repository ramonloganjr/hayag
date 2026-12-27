import { endpoint, json } from '../../../../server/api.ts';
import { Q } from '../../../../server/api-catalog.ts';
import { pathParam } from '../../../../server/http.ts';
import { AppError } from '../../../../server/errors.ts';
import { contractByNo, contractsVersion } from '../../../../server/queries/contracts.ts';

export const GET = endpoint(Q.one, async (_q, { params }) => {
  const v = await contractsVersion();
  if (!v) throw new AppError(404, 'No contracts dataset is loaded.');
  const found = await contractByNo(v.version.id, pathParam(params['no']));
  if (!found) throw new AppError(404, 'No contract has that number.');
  const { id: _i, versionId: _v, ...contract } = found.contract;
  return json({
    data: { ...contract, contractors: found.contractors.map((c) => ({ key: c.contractor.key, name: c.contractor.name })) },
    meta: { dataset: v.dataset.slug, datasetVersion: v.version.version, note: 'The budget is not a payment.' },
  });
});

import { endpoint, json } from '../../../../server/api.ts';
import { Q } from '../../../../server/api-catalog.ts';
import { pathParam } from '../../../../server/http.ts';
import { AppError } from '../../../../server/errors.ts';
import { contractorBreakdown, contractorByKey, contractsVersion, jointPartners } from '../../../../server/queries/contracts.ts';

export const GET = endpoint(Q.one, async (_q, { params }) => {
  const [contractor, v] = await Promise.all([contractorByKey(pathParam(params['key'])), contractsVersion()]);
  if (!contractor || !v) throw new AppError(404, 'No contractor has that key.');
  const [breakdown, partners] = await Promise.all([contractorBreakdown(v.version.id, contractor.key), jointPartners(contractor.key)]);
  return json({ data: { ...contractor, breakdown, partners }, meta: { note: 'Winning a contract is not evidence of wrongdoing.' } });
});

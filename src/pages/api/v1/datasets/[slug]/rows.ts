import { csv, endpoint, json, listMeta } from '../../../../../server/api.ts';
import { Q } from '../../../../../server/api-catalog.ts';
import { AppError } from '../../../../../server/errors.ts';
import { versionsOf } from '../../../../../server/ingest/datasets.ts';
import { datasetBySlug, datasetRows } from '../../../../../server/queries/datasets.ts';

export const GET = endpoint(Q.datasetRows, async ({ v, format, ...f }, { params }) => {
  const found = await datasetBySlug(params['slug']!);
  if (!found) throw new AppError(404, 'No public dataset has that slug.');
  if (found.dataset.target === 'contracts') throw new AppError(422, 'These rows are at /api/v1/contracts.');
  const version = (await versionsOf(found.dataset.id)).find((x) => x.state === 'loaded' && (v === undefined || x.version === v));
  if (!version) throw new AppError(404, 'That version does not exist or did not load.');
  const r = await datasetRows(version.id, f);
  if (format === 'csv')
    return csv(
      r.rows.map((x) => x.data),
      version.columns.map((c) => c.name),
      found.dataset.slug,
    );
  return json({ data: r.rows.map((x) => ({ row: x.rowNumber, ...x.data })), meta: { ...listMeta(r), version: version.version } });
});

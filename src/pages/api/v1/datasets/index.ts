import { endpoint, json } from '../../../../server/api.ts';
import { Q } from '../../../../server/api-catalog.ts';
import { listDatasets } from '../../../../server/queries/datasets.ts';

export const GET = endpoint(Q.datasets, async () => {
  const rows = await listDatasets();
  return json({
    data: rows.map((r) => ({
      slug: r.dataset.slug,
      title: r.dataset.title,
      description: r.dataset.description,
      license: r.dataset.license,
      source: r.source,
      versions: r.versions,
      latest: r.latest && {
        version: r.latest.version,
        rows: r.latest.rowCount,
        format: r.latest.format,
        sha256: r.latest.sha256,
        retrievedAt: r.latest.retrievedAt,
      },
    })),
    meta: { total: rows.length },
  });
});

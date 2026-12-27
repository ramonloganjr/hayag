import { endpoint, json } from '../../../../../server/api.ts';
import { Q } from '../../../../../server/api-catalog.ts';
import { AppError } from '../../../../../server/errors.ts';
import { stepsOf, versionsOf } from '../../../../../server/ingest/datasets.ts';
import { datasetBySlug } from '../../../../../server/queries/datasets.ts';

export const GET = endpoint(Q.one, async (_q, { params }) => {
  const found = await datasetBySlug(params['slug']!);
  if (!found) throw new AppError(404, 'No public dataset has that slug.');
  const versions = await versionsOf(found.dataset.id);
  const latest = versions.find((v) => v.state === 'loaded');
  return json({
    data: {
      ...found.dataset,
      source: { slug: found.source.slug, name: found.source.name },
      columns: latest?.columns ?? [],
      quality: latest?.quality ?? [],
      steps: latest ? (await stepsOf(latest.id)).map((s) => ({ step: s.step, name: s.name, detail: s.detail, rowsIn: s.rowsIn, rowsOut: s.rowsOut })) : [],
      versions: versions.map((v) => ({
        version: v.version,
        state: v.state,
        rows: v.rowCount,
        format: v.format,
        byteSize: v.byteSize,
        sha256: v.sha256,
        retrievedFrom: v.retrievedFrom,
        retrievedAt: v.retrievedAt,
      })),
    },
  });
});

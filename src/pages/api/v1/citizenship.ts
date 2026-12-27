import { csv, endpoint, json } from '../../../server/api.ts';
import { Q } from '../../../server/api-catalog.ts';
import { withSources } from '../../../server/api-records.ts';
import { listCitizenship } from '../../../server/queries/findings.ts';
import { PUBLIC } from '../../../server/viewer.ts';

export const GET = endpoint(Q.citizenship, async ({ format, ...f }) => {
  const rows = await listCitizenship(f, PUBLIC);
  if (format === 'csv')
    return csv(
      rows.map((r) => ({ ...r.record, official: r.person.name, slug: r.person.slug })),
      [
        'official',
        'slug',
        'finding',
        'country',
        'statement',
        'officeSought',
        'decidedOn',
        'legalEffect',
        'limits',
        'evidence',
        'verification',
        'lastVerifiedAt',
      ],
      'citizenship-records',
    );
  return json({
    data: await withSources(
      'citizenship',
      rows.map((r) => ({ ...r.record, official: { slug: r.person.slug, name: r.person.name } })),
    ),
    meta: { total: rows.length },
  });
});

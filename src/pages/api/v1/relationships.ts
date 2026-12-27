import { csv, endpoint, json } from '../../../server/api.ts';
import { Q } from '../../../server/api-catalog.ts';
import { withSources } from '../../../server/api-records.ts';
import { listRelationships } from '../../../server/queries/relationships.ts';
import { PUBLIC } from '../../../server/viewer.ts';

export const GET = endpoint(Q.relationships, async ({ format }) => {
  const rows = (await listRelationships(PUBLIC)).map(({ subject, object, ...r }) => ({
    ...r,
    subject: subject?.name ?? null,
    subjectRef: subject?.focus ?? null,
    object: object?.name ?? null,
    objectRef: object?.focus ?? null,
  }));
  if (format === 'csv')
    return csv(
      rows,
      ['subject', 'subjectRef', 'kind', 'object', 'objectRef', 'basis', 'statement', 'startedOn', 'endedOn', 'evidence', 'verification'],
      'relationships',
    );
  return json({ data: await withSources('relationship', rows), meta: { total: rows.length, note: 'A relationship is not evidence of wrongdoing.' } });
});

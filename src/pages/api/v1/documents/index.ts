import { csv, endpoint, json, listMeta } from '../../../../server/api.ts';
import { Q } from '../../../../server/api-catalog.ts';
import { listDocuments } from '../../../../server/queries/documents.ts';
import { PUBLIC } from '../../../../server/viewer.ts';

const COLUMNS = [
  'slug',
  'title',
  'kind',
  'docketNo',
  'documentDate',
  'publishedOn',
  'source',
  'url',
  'rights',
  'topics',
  'summary',
  'retrievedAt',
  'verification',
];

export const GET = endpoint(Q.documents, async ({ format, ...f }) => {
  const r = await listDocuments(f, PUBLIC);
  const rows = r.rows.map(({ total: _t, excerpt, ...d }) => ({ ...d, excerpt: excerpt?.replace(/[⟦⟧]/g, '') ?? null }));
  if (format === 'csv') return csv(rows, COLUMNS, 'documents');
  return json({ data: rows, meta: listMeta(r) });
});

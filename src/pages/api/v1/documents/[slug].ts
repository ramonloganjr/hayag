import { endpoint, json } from '../../../../server/api.ts';
import { Q } from '../../../../server/api-catalog.ts';
import { strip } from '../../../../server/api-records.ts';
import { AppError } from '../../../../server/errors.ts';
import { documentBySlug, documentText, isReadable } from '../../../../server/queries/documents.ts';
import { PUBLIC } from '../../../../server/viewer.ts';

export const GET = endpoint(Q.one, async (_q, { params }) => {
  const found = await documentBySlug(params['slug']!, PUBLIC);
  if (!found) throw new AppError(404, 'No published document has that slug.');
  const { document, source, versions } = found;
  const readable = isReadable(document);
  return json({
    data: {
      ...strip(document),
      source: { slug: source.slug, name: source.name, organization: source.organization },
      versions: versions.map((v) => ({
        version: v.version,
        sha256: v.sha256,
        byteSize: v.byteSize,
        mime: v.mime,
        retrievedFrom: v.retrievedFrom,
        retrievedAt: v.retrievedAt,
        extractor: v.extractor,
        pageCount: v.pageCount,
      })),
      text: readable && versions[0]?.hasText ? await documentText(versions[0].id) : null,
    },
    ...(readable ? {} : { meta: { note: 'We may not share the text of this document. Use its url.' } }),
  });
});

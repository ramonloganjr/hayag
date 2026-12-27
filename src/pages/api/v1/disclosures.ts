import { csv, endpoint, json } from '../../../server/api.ts';
import { Q } from '../../../server/api-catalog.ts';
import { withSources } from '../../../server/api-records.ts';
import { listDisclosures } from '../../../server/queries/findings.ts';
import { PUBLIC } from '../../../server/viewer.ts';

const NOTE = 'Republic Act No. 6713, Section 8(D) limits how these statements may be used. Figures are as declared by the official.';

export const GET = endpoint(Q.disclosures, async ({ format, ...f }) => {
  const rows = await listDisclosures(f, PUBLIC);
  if (format === 'csv')
    return csv(
      rows.map((r) => ({ ...r.record, official: r.person.name, slug: r.person.slug })),
      ['official', 'slug', 'asOf', 'totalAssets', 'totalLiabilities', 'netWorth', 'isJoint', 'interests', 'note', 'evidence', 'verification', 'lastVerifiedAt'],
      'financial-disclosures',
      NOTE,
    );
  return json({
    data: await withSources(
      'disclosure',
      rows.map((r) => ({ ...r.record, official: { slug: r.person.slug, name: r.person.name } })),
    ),
    meta: { total: rows.length, note: NOTE },
  });
});

import { csv, endpoint, json, listMeta } from '../../../../server/api.ts';
import { Q } from '../../../../server/api-catalog.ts';
import { PRESUMPTION, strip } from '../../../../server/api-records.ts';
import { listCases } from '../../../../server/queries/findings.ts';
import { PUBLIC } from '../../../../server/viewer.ts';

export const GET = endpoint(Q.cases, async ({ format, ...f }) => {
  const r = await listCases(f, PUBLIC);
  const rows = r.rows.map(({ parties, ...c }) => ({
    ...strip(c),
    parties: parties.map((p) => ({ name: p.personName ?? p.orgName, slug: p.personSlug ?? p.orgSlug, role: p.role, stage: p.stage })),
  }));
  if (format === 'csv')
    return csv(
      rows.map((c) => ({ ...c, parties: c.parties.map((p) => `${p.name} (${p.role})`) })),
      ['slug', 'title', 'docketNo', 'forum', 'type', 'stage', 'stageAsOf', 'summary', 'limits', 'parties', 'evidence', 'verification', 'lastVerifiedAt'],
      'cases',
      PRESUMPTION,
    );
  return json({ data: rows, meta: { ...listMeta(r), note: PRESUMPTION } });
});

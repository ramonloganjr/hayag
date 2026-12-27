import { endpoint, json } from '../../../../server/api.ts';
import { Q } from '../../../../server/api-catalog.ts';
import { PRESUMPTION, withSources } from '../../../../server/api-records.ts';
import { AppError } from '../../../../server/errors.ts';
import { caseBySlug } from '../../../../server/queries/findings.ts';
import { PUBLIC } from '../../../../server/viewer.ts';

export const GET = endpoint(Q.one, async (_q, { params }) => {
  const found = await caseBySlug(params['slug']!, PUBLIC);
  if (!found) throw new AppError(404, 'No published case has that slug.');
  const [record] = await withSources('case', [found.record]);
  return json({
    data: {
      ...record,
      events: await withSources('case_event', found.events),
      parties: found.parties.map((p) => ({
        name: p.personName ?? p.orgName,
        slug: p.personSlug ?? p.orgSlug,
        kind: p.personId ? 'person' : 'organization',
        role: p.role,
        stage: p.stage,
        note: p.note,
      })),
    },
    meta: { note: PRESUMPTION },
  });
});

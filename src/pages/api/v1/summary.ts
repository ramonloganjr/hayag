import { endpoint, json } from '../../../server/api.ts';
import { Q } from '../../../server/api-catalog.ts';
import { coverage, overview } from '../../../server/queries/overview.ts';
import { PUBLIC } from '../../../server/viewer.ts';

export const GET = endpoint(Q.summary, async () => {
  const [o, c] = await Promise.all([overview(PUBLIC), coverage(PUBLIC)]);
  return json({
    data: {
      published: {
        officials: o.people,
        officialsWithCitizenshipRecord: o.citizenship,
        disclosures: o.disclosures,
        cases: o.cases,
        relationships: o.relationships,
        documents: o.documents,
        contracts: o.contracts,
      },
      waitingForReview: o.waiting,
      seats: c.sitting.map((s) => ({ office: s.code, onFile: s.n, total: s.seats })),
      sources: o.sources.map((s) => ({ access: s.status, count: s.n })),
    },
    meta: { note: 'Counts of waiting records never identify who they are about.' },
  });
});

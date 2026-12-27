import { Q } from '../../../server/api-catalog.ts';
import { endpoint, json } from '../../../server/api.ts';
import { searchAll } from '../../../server/queries/search.ts';
import { PUBLIC } from '../../../server/viewer.ts';
import { formatDate, formatPesoShort, plural } from '../../../lib/format.ts';
import { CASE_STAGE, DOCUMENT_KIND } from '../../../domain/vocab.ts';

export const GET = endpoint(Q.search, async ({ q, view }) => {
  const r = await searchAll(q, PUBLIC, view === 'suggest' ? 4 : 10);
  if (view === 'suggest')
    return json({
      data: [
        {
          title: 'Officials',
          hits: r.officials.rows.map((o) => ({
            label: o.name,
            detail: [o.isCurrent ? o.office : o.office && `Former ${o.office.toLowerCase()}`, o.place].filter(Boolean).join(', '),
            href: `/officials/${o.slug}`,
          })),
        },
        { title: 'Cases', hits: r.cases.rows.map((c) => ({ label: c.title, detail: CASE_STAGE[c.stage].label, href: `/cases/${c.slug}` })) },
        {
          title: 'Documents',
          hits: r.documents.rows.map((d) => ({
            label: d.title,
            detail: [DOCUMENT_KIND[d.kind], formatDate(d.documentDate ?? d.publishedOn)].join(', '),
            href: `/documents/${d.slug}`,
          })),
        },
        {
          title: 'Contractors',
          hits: r.contractors.rows.map((c) => ({
            label: c.name,
            detail: `${plural(c.contractCount, 'contract')}, ${formatPesoShort(c.soloValue)} on its own`,
            href: `/contractors/${encodeURIComponent(c.key)}`,
          })),
        },
      ],
    });
  const list = <T>(p: { rows: T[]; total: number } | null) => ({ total: p?.total ?? 0, rows: p?.rows ?? [] });
  return json({
    data: {
      officials: list(r.officials),
      cases: list(r.cases),
      documents: list(r.documents),
      contractors: list(r.contractors),
      contracts: list(r.contracts),
    },
  });
});

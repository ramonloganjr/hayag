import { endpoint, json } from '../../../../server/api.ts';
import { Q } from '../../../../server/api-catalog.ts';
import { PRESUMPTION, strip, withSources } from '../../../../server/api-records.ts';
import { AppError } from '../../../../server/errors.ts';
import { casesOfPerson, listCitizenship, listDisclosures } from '../../../../server/queries/findings.ts';
import { officialBySlug } from '../../../../server/queries/officials.ts';
import { PUBLIC } from '../../../../server/viewer.ts';

export const GET = endpoint(Q.one, async (_q, { params }) => {
  const found = await officialBySlug(params['slug']!, PUBLIC);
  if (!found) throw new AppError(404, 'No published official has that slug.');
  const { person, terms } = found;
  const [citizenship, disclosures, cases] = await Promise.all([
    listCitizenship({ personId: person.id }, PUBLIC),
    listDisclosures({ personId: person.id }, PUBLIC),
    casesOfPerson(person.id, PUBLIC),
  ]);
  return json({
    data: {
      ...strip(person),
      terms: terms.map((x) => ({
        office: x.office.title,
        officeCode: x.office.code,
        place: x.place?.name ?? null,
        region: x.place?.regionCode ?? null,
        district: x.term.district,
        party: x.term.party,
        startedOn: x.term.startedOn,
        endedOn: x.term.endedOn,
        isCurrent: x.term.isCurrent,
        verification: x.term.verification,
      })),
      citizenship: await withSources(
        'citizenship',
        citizenship.map((c) => c.record),
      ),
      disclosures: await withSources(
        'disclosure',
        disclosures.map((d) => d.record),
      ),
      cases: cases.map((c) => ({ slug: c.record.slug, title: c.record.title, role: c.party.role, stage: c.party.stage })),
    },
    meta: { note: PRESUMPTION },
  });
});

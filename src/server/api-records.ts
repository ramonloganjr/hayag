import { SITE } from '../config/site.ts';
import type { RecordType } from '../domain/vocab.ts';
import { citationsFor } from './citations.ts';
import { publicReviewHistory } from './review.ts';

/** Fields that describe our own workflow or staff and mean nothing outside it. */
const INTERNAL = new Set(['createdBy', 'search', 'wikidataId']);
export const strip = <T extends Record<string, unknown>>(row: T) => Object.fromEntries(Object.entries(row).filter(([k]) => !INTERNAL.has(k)));

/** Adds sources and review history to published records, as the API promises for each of them. */
export async function withSources(type: RecordType, rows: (Record<string, unknown> & { id: string })[]) {
  const refs = rows.map((r) => ({ type, id: r.id }));
  const [cites, reviews] = await Promise.all([citationsFor(refs), publicReviewHistory(refs)]);
  return rows.map((r) => ({
    ...strip(r),
    review: reviews.get(r.id) ?? null,
    sources: cites
      .filter((c) => c.recordId === r.id)
      .map((c) => ({
        title: c.document.title,
        organization: c.source.organization,
        publisher: c.source.name,
        url: c.document.url,
        officialUrl: c.document.officialUrl,
        documentDate: c.document.documentDate,
        publishedOn: c.document.publishedOn,
        retrievedAt: c.document.retrievedAt,
        support: c.support,
        locator: c.locator,
        quote: c.quote,
      })),
  }));
}

export const PRESUMPTION = SITE.presumption;

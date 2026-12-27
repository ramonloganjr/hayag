import { eq } from 'drizzle-orm';
import { db, t } from '../../db/client.ts';

/** Datasets the platform knows how to fetch by itself. Staff can add others by upload. */
export async function registerDatasets() {
  const [source] = await db.select({ id: t.sources.id }).from(t.sources).where(eq(t.sources.slug, 'bettergov'));
  if (!source) throw new Error('Load the reference data first.');
  const slug = 'dpwh-contracts';
  const values = {
    title: 'DPWH infrastructure contracts',
    description:
      'Contracts of the Department of Public Works and Highways as shown on its transparency portal: what each one is for, the contractor, budget, status, dates and location.',
    sourceId: source.id,
    url: 'https://huggingface.co/datasets/bettergovph/dpwh-transparency-data/resolve/main/dpwh_transparency_data.parquet',
    target: 'contracts',
    license: 'CC0 1.0 (public domain dedication)',
    population: 'Contracts listed on the DPWH transparency portal, infrastructure years 2016 to 2026',
    limitations:
      'This is a copy made by volunteers, not an official release. DPWH’s own portal refuses automated readers, so we could not compare the two. Budgets are the amounts shown on the portal, not amounts paid. Every payment figure in the file is zero, so payments are shown as not stated. Some rows have no budget, contractor or location. The file has no contracts for the Bangsamoro region.',
    isPublic: true,
  } as const;
  await db
    .insert(t.datasets)
    .values({ slug, ...values })
    .onConflictDoUpdate({ target: t.datasets.slug, set: values });
}

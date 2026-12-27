import { eq } from 'drizzle-orm';
import { closeDb, db, t } from '../src/db/client.ts';
import { SYSTEM } from '../src/server/audit.ts';
import { loadDocuments, loadFindings, loadReference } from '../src/server/ingest/curated.ts';
import { registerDatasets } from '../src/server/ingest/catalog.ts';
import { processVersion, pull } from '../src/server/ingest/datasets.ts';
import { JOB_KINDS } from '../src/server/ingest/jobs.ts';

/** Runs ingestion by hand. Order matters: findings refer to people and documents loaded before them. */
const steps = {
  reference: () => loadReference(),
  sources: () => JOB_KINDS['sources.check'].run(),
  rosters: () => JOB_KINDS['rosters.sync'].run({}, SYSTEM),
  documents: () => loadDocuments(SYSTEM, (line) => console.log(`  ${line}`)),
  findings: () => loadFindings(SYSTEM),
  contracts: async () => {
    await registerDatasets();
    const [d] = await db.select().from(t.datasets).where(eq(t.datasets.slug, 'dpwh-contracts'));
    const { versionId } = await pull(d!.id, SYSTEM);
    return processVersion(versionId, SYSTEM);
  },
};
type Step = keyof typeof steps;
const asked = process.argv[2] ?? 'all';
const run = asked === 'all' ? (Object.keys(steps) as Step[]) : Object.hasOwn(steps, asked) ? [asked as Step] : null;
if (!run) {
  console.error(`Usage: npm run ingest -- <all | ${Object.keys(steps).join(' | ')}>`);
  process.exit(1);
}
for (const step of run) {
  const started = Date.now();
  console.log(`${step} …`);
  try {
    const result = await steps[step]();
    const failed = result && 'failed' in result && Array.isArray(result.failed) ? result.failed : [];
    console.log(`${step} done in ${((Date.now() - started) / 1000).toFixed(1)} s`, result ? JSON.stringify(result, null, 1) : '');
    if (failed.length) {
      console.error(`${step}: ${failed.length} could not be read. Run “npm run ingest -- ${step}” again later. What is already loaded stays.`);
      process.exitCode = 1;
      // Findings name people from the rosters, so they cannot load without them.
      if (step === 'rosters') break;
    }
  } catch (e) {
    console.error(`${step} failed:`, e instanceof Error ? e.message : e);
    process.exitCode = 1;
  }
}
await closeDb();

import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { db, t } from '../../db/client.ts';
import { getFile, putFile } from '../../lib/storage.ts';
import { audit, type Actor } from '../audit.ts';
import { AppError } from '../errors.ts';
import { loadContracts } from './contracts.ts';
import { politeFetch } from './fetch.ts';
import { detectFormat, readRows, type Row } from './parse.ts';
import { Profiler, rowHash } from './profile.ts';

export const MAX_GENERIC_ROWS = 200_000;

/** Stores the received bytes untouched. The same file twice is the same version. */
export async function receive(
  datasetId: string,
  file: { bytes: Uint8Array; name: string; from: string; at?: Date },
  by: Actor,
): Promise<{ versionId: string; isNew: boolean }> {
  if (file.bytes.byteLength === 0) throw new AppError(422, 'The file is empty.');
  const format = detectFormat(file.bytes, file.name);
  const stored = await putFile(file.bytes);
  return db.transaction(async (tx) => {
    const [same] = await tx
      .select({ id: t.datasetVersions.id })
      .from(t.datasetVersions)
      .where(and(eq(t.datasetVersions.datasetId, datasetId), eq(t.datasetVersions.sha256, stored.sha256)));
    if (same) return { versionId: same.id, isNew: false };
    await tx.select().from(t.datasets).where(eq(t.datasets.id, datasetId)).for('update');
    const [last] = await tx
      .select({ v: sql<number>`coalesce(max(${t.datasetVersions.version}),0)::int` })
      .from(t.datasetVersions)
      .where(eq(t.datasetVersions.datasetId, datasetId));
    const [row] = await tx
      .insert(t.datasetVersions)
      .values({
        datasetId,
        version: (last?.v ?? 0) + 1,
        sha256: stored.sha256,
        byteSize: stored.byteSize,
        format,
        storageKey: stored.key,
        originalName: file.name.slice(0, 200),
        retrievedFrom: file.from,
        retrievedAt: file.at ?? new Date(),
        createdBy: by.id,
      })
      .returning({ id: t.datasetVersions.id });
    await audit(by, 'dataset.received', { type: 'dataset', id: datasetId }, { sha256: stored.sha256, format }, tx);
    return { versionId: row!.id, isNew: true };
  });
}

/** Downloads a dataset's registered address and stores it as a new version if it changed. */
export async function pull(datasetId: string, by: Actor) {
  const [d] = await db.select().from(t.datasets).where(eq(t.datasets.id, datasetId));
  if (!d?.url) throw new AppError(422, 'This dataset has no download address. Upload a file instead.');
  const got = await politeFetch(d.url, { timeoutMs: 300_000 });
  if (!got.ok)
    throw new AppError(
      422,
      got.refused
        ? 'The publisher refuses automated downloads. Download the file in a browser and upload it here.'
        : `The publisher answered with status ${got.status}.`,
    );
  const name = decodeURIComponent(new URL(d.url).pathname.split('/').pop() || 'download');
  return receive(datasetId, { bytes: got.bytes, name, from: d.url }, by);
}

/** Reads a stored version, describes it, and loads it into the right table. */
export async function processVersion(versionId: string, by: Actor) {
  const [v] = await db
    .select({ version: t.datasetVersions, dataset: t.datasets })
    .from(t.datasetVersions)
    .innerJoin(t.datasets, eq(t.datasets.id, t.datasetVersions.datasetId))
    .where(eq(t.datasetVersions.id, versionId));
  if (!v) throw new AppError(404, 'That dataset version does not exist.');
  const { version, dataset } = v;
  const format = detectFormat(await getFile(version.storageKey), version.originalName);

  try {
    const bytes = await getFile(version.storageKey);
    const profiler = new Profiler();
    for await (const row of readRows(bytes, format)) profiler.add(row);
    const columns = profiler.columns();
    const quality = profiler.issues();
    await db
      .update(t.datasetVersions)
      .set({ state: 'profiled', rowCount: profiler.rows, columns, quality, error: null })
      .where(eq(t.datasetVersions.id, versionId));
    await db.delete(t.datasetSteps).where(eq(t.datasetSteps.versionId, versionId));

    const steps: { name: string; detail: string; rowsIn: number | null; rowsOut: number | null }[] = [
      {
        name: 'Read the original file',
        detail: `${format.toUpperCase()} file, ${columns.length} columns. The file itself is stored unchanged.`,
        rowsIn: null,
        rowsOut: profiler.rows,
      },
    ];

    if (dataset.target === 'contracts') {
      const load = await loadContracts(
        versionId,
        readRows(bytes, format),
        columns.map((c) => c.name),
      );
      steps.push(...load.steps);
      quality.push(...load.issues);
    } else {
      const kept = await loadGeneric(versionId, readRows(bytes, format));
      steps.push({
        name: 'Store each row as read',
        detail:
          profiler.rows > MAX_GENERIC_ROWS
            ? `Only the first ${MAX_GENERIC_ROWS} rows are browsable. The original file has them all.`
            : 'Values are kept as they appear in the file. Blank markers such as N/A become empty.',
        rowsIn: profiler.rows,
        rowsOut: kept,
      });
    }
    await db.transaction(async (tx) => {
      await tx.insert(t.datasetSteps).values(steps.map((s, i) => ({ versionId, step: i + 1, ...s })));
      await tx.update(t.datasetVersions).set({ state: 'loaded', quality }).where(eq(t.datasetVersions.id, versionId));
      await audit(by, 'dataset.loaded', { type: 'dataset', id: dataset.id }, { versionId, rows: profiler.rows }, tx);
    });
    return { rows: profiler.rows, issues: quality.length };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await db.update(t.datasetVersions).set({ state: 'failed', error: message }).where(eq(t.datasetVersions.id, versionId));
    throw e;
  }
}

async function loadGeneric(versionId: string, rows: AsyncIterable<Row>) {
  await db.delete(t.datasetRows).where(eq(t.datasetRows.versionId, versionId));
  let n = 0;
  let batch: (typeof t.datasetRows.$inferInsert)[] = [];
  for await (const data of rows) {
    if (n >= MAX_GENERIC_ROWS) break;
    batch.push({ versionId, rowNumber: ++n, rowHash: rowHash(data), data });
    if (batch.length === 1000) {
      await db.insert(t.datasetRows).values(batch);
      batch = [];
    }
  }
  if (batch.length) await db.insert(t.datasetRows).values(batch);
  return n;
}

export const versionsOf = (datasetId: string) =>
  db.select().from(t.datasetVersions).where(eq(t.datasetVersions.datasetId, datasetId)).orderBy(desc(t.datasetVersions.version));

export const stepsOf = (versionId: string) => db.select().from(t.datasetSteps).where(eq(t.datasetSteps.versionId, versionId)).orderBy(asc(t.datasetSteps.step));

/** Row-level comparison of two versions: what was added, what disappeared, what stayed. */
export async function compareVersions(fromId: string, toId: string) {
  const [r] = await db.execute<{ added: number; removed: number; same: number }>(sql`
    WITH a AS (SELECT DISTINCT row_hash FROM dataset_rows WHERE version_id = ${fromId}),
         b AS (SELECT DISTINCT row_hash FROM dataset_rows WHERE version_id = ${toId})
    SELECT (SELECT count(*) FROM b WHERE row_hash NOT IN (SELECT row_hash FROM a))::int AS added,
           (SELECT count(*) FROM a WHERE row_hash NOT IN (SELECT row_hash FROM b))::int AS removed,
           (SELECT count(*) FROM a JOIN b USING (row_hash))::int AS same`);
  const sample = (left: string, right: string) =>
    db.execute<{ row_number: number; data: Row }>(sql`
      SELECT row_number, data FROM dataset_rows x WHERE version_id = ${left}
        AND NOT EXISTS (SELECT 1 FROM dataset_rows y WHERE y.version_id = ${right} AND y.row_hash = x.row_hash)
      ORDER BY row_number LIMIT 25`);
  return { ...r!, addedRows: await sample(toId, fromId), removedRows: await sample(fromId, toId) };
}

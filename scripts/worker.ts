import os from 'node:os';
import { closeDb } from '../src/db/client.ts';
import { runNext, tick } from '../src/server/ingest/jobs.ts';

const name = `${os.hostname()}:${process.pid}`;
const once = process.argv.includes('--once');
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => (stopping = true));

console.log(`Worker ${name} started.`);
while (!stopping) {
  try {
    await tick();
    const worked = await runNext(name);
    if (worked) continue;
    if (once) break;
  } catch (e) {
    // A lost database connection should not end the worker. Wait and try again.
    console.error('Worker error:', e instanceof Error ? e.message : e);
    if (once) process.exitCode = 1;
    if (once) break;
  }
  await new Promise((r) => setTimeout(r, 5000));
}
await closeDb();
console.log('Worker stopped.');

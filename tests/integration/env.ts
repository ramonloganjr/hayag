import os from 'node:os';
import path from 'node:path';

/** Points every module at the test database and a throwaway file store. */
export function useTestEnv() {
  const url = process.env['TEST_DATABASE_URL'] ?? 'postgres://localhost:5432/hayag_test';
  const name = new URL(url).pathname.slice(1);
  if (!name.endsWith('_test')) throw new Error(`Refusing to run: tests wipe their database, and “${name}” does not end in _test.`);
  process.env['DATABASE_URL'] = url;
  process.env['NODE_ENV'] = 'test';
  process.env['STORAGE_DIR'] = process.env['STORAGE_DIR']?.includes('.e2e') ? process.env['STORAGE_DIR'] : path.join(os.tmpdir(), 'hayag-test-storage');
  return url;
}

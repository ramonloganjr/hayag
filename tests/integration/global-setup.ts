import { rm } from 'node:fs/promises';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { useTestEnv } from './env.ts';

/** Rebuilds the test database from the migrations, so every run also proves that they apply to an empty database. */
export default async function setup() {
  const url = useTestEnv();
  await rm(process.env['STORAGE_DIR']!, { recursive: true, force: true });
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  await sql`drop schema if exists drizzle cascade`;
  await sql`drop schema if exists public cascade`;
  await sql`create schema public`;
  await migrate(drizzle(sql), { migrationsFolder: './drizzle' });
  await sql.end();
}

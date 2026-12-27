import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { env } from '../lib/env.ts';
import * as schema from './schema.ts';

type Bundle = { sql: postgres.Sql; db: ReturnType<typeof make> };
const make = (sql: postgres.Sql) => drizzle(sql, { schema });

// Astro reloads modules in development. Keep one pool across reloads.
const store = globalThis as unknown as { __hayagDb?: Bundle };

function open(): Bundle {
  const sql = postgres(env().DATABASE_URL, {
    max: 10,
    idle_timeout: 30,
    connect_timeout: 10,
    onnotice: () => {},
  });
  return { sql, db: make(sql) };
}

store.__hayagDb ??= open();

export const pg = store.__hayagDb.sql;
export const db = store.__hayagDb.db;
export type Db = typeof db;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** Accepts the pool or an open transaction, so services compose. */
export type Conn = Db | Tx;

export const closeDb = () => pg.end({ timeout: 5 });
export * as t from './schema.ts';

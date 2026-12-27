import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { closeDb, db } from '../src/db/client.ts';

await migrate(db, { migrationsFolder: './drizzle' });
console.log('Database is up to date.');
await closeDb();

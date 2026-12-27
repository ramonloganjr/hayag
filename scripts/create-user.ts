import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { closeDb } from '../src/db/client.ts';
import { ROLE, ROLE_KEYS, type Role } from '../src/domain/roles.ts';
import { SYSTEM } from '../src/server/audit.ts';
import { createUser } from '../src/server/auth.ts';

/** Creates a staff account. The password is typed, never passed as an argument, so it stays out of shell history. */
const [email, name, role = 'super_admin'] = process.argv.slice(2);
if (!email || !name || !ROLE_KEYS.includes(role as Role)) {
  console.error(`Usage: npm run admin:create -- <email> "<full name>" [role]\nRoles: ${ROLE_KEYS.join(', ')}`);
  process.exit(1);
}
const hidden = new Writable({ write: (_chunk, _encoding, done) => done() });
const rl = createInterface({ input: process.stdin, output: hidden, terminal: process.stdin.isTTY });
const ask = async (question: string) => {
  process.stdout.write(question);
  const answer = await rl.question('');
  process.stdout.write('\n');
  return answer;
};
const password = await ask('Password, 12 characters or more (it stays hidden): ');
const same = !process.stdin.isTTY || (await ask('Type it again: ')) === password;
rl.close();
if (!same) {
  console.error('The two passwords differ. No account was created.');
  await closeDb();
  process.exit(1);
}
try {
  await createUser({ email, name, password, role: role as Role }, SYSTEM);
  console.log(`${ROLE[role as Role]} account created for ${name}.`);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
await closeDb();

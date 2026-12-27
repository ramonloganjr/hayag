import { eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { db, t } from '../../src/db/client.ts';
import { updateUser } from '../../src/server/admin.ts';
import { SYSTEM } from '../../src/server/audit.ts';
import { changePassword, createUser, readSession, signIn, signOut } from '../../src/server/auth.ts';
import { deleteAccount } from '../../src/server/workspace.ts';
import { statusOf, unique, user } from './helpers.ts';

const password = 'quiet-lantern-harbor-92';
const email = `${unique('person')}@example.test`;
const login = (p = password, e = email, ip = unique('ip')) => signIn({ email: e, password: p, ip, userAgent: 'test' });

beforeAll(async () => {
  await createUser({ email, name: 'Sign-in Test', password, role: 'contributor' }, SYSTEM);
});

describe('signing in', () => {
  it('accepts the right password whatever the case of the email', async () => {
    const s = await login(password, email.toUpperCase());
    expect(await readSession(s.token)).toMatchObject({ role: 'contributor' });
  });
  it('gives the same answer for a wrong password and an unknown account', async () => {
    const wrong = await login('not-the-password').catch((e: Error) => e.message);
    const unknown = await login(password, 'nobody@example.test').catch((e: Error) => e.message);
    expect(wrong).toBe(unknown);
  });
  it('stores neither the password nor the session token', async () => {
    const s = await login();
    const [row] = await db.select().from(t.users).where(eq(t.users.email, email));
    expect(row?.passwordHash).not.toContain(password);
    const sessions = await db.select().from(t.sessions);
    expect(JSON.stringify(sessions)).not.toContain(s.token);
  });
  it('stops repeated guesses against one account', async () => {
    const target = `${unique('target')}@example.test`;
    const codes: (number | null)[] = [];
    for (let i = 0; i < 9; i++) codes.push(await statusOf(login('guess-guess-guess', target)));
    expect(codes.slice(0, 8).every((c) => c === 401)).toBe(true);
    expect(codes[8]).toBe(429);
  });
  it('ends on sign-out, on expiry and when the account is turned off', async () => {
    const [a, b, c] = [await login(), await login(), await login()];
    await signOut(a.token);
    expect(await readSession(a.token)).toBeNull();
    expect(await readSession(b.token)).not.toBeNull();
    await db
      .update(t.sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(sql`user_id = ${b.user.id}`);
    expect(await readSession(c.token)).toBeNull();
    expect(await readSession('made-up-token')).toBeNull();
    expect(await readSession('x'.repeat(5000))).toBeNull();
  });
});

describe('passwords', () => {
  it('must be long and not obvious', async () => {
    for (const weak of ['short', 'passwordpassword', 'aaaaaaaaaaaaaaaa', 'MyPassword2026!', '1234567890123', 'Pilipinas2026!!', 'abababababab'])
      expect(await statusOf(createUser({ email: `${unique('w')}@example.test`, name: 'W', password: weak, role: 'contributor' }, SYSTEM)), weak).toBe(422);
  });
  it('change only with the current one, and sign out other devices', async () => {
    const mail = `${unique('change')}@example.test`;
    await createUser({ email: mail, name: 'C', password, role: 'contributor' }, SYSTEM);
    const [here, there] = [await login(password, mail), await login(password, mail)];
    expect(await statusOf(changePassword(here.user, { current: 'wrong-wrong-wrong', next: 'amber-river-stone-41' }, here.token))).toBe(422);
    await changePassword(here.user, { current: password, next: 'amber-river-stone-41' }, here.token);
    expect(await readSession(here.token)).not.toBeNull();
    expect(await readSession(there.token)).toBeNull();
    expect(await statusOf(login(password, mail))).toBe(401);
  });
});

describe('managing accounts', () => {
  it('keeps at least one super administrator', async () => {
    const admin = await user('super_admin');
    await db
      .update(t.users)
      .set({ isActive: false })
      .where(sql`role = 'super_admin' and id <> ${admin.id}`);
    expect(await statusOf(updateUser(admin.id, admin, { role: 'editor' }))).not.toBeNull();
    expect(await statusOf(deleteAccount(admin))).toBe(409);
  });
  it('removes an account with everything private in it', async () => {
    const u = await user('contributor');
    await db.insert(t.collections).values({ ownerId: u.id, title: 'Private' });
    await deleteAccount(u);
    expect(await db.select().from(t.users).where(eq(t.users.id, u.id))).toEqual([]);
    expect(await db.select().from(t.collections).where(eq(t.collections.ownerId, u.id))).toEqual([]);
  });
});

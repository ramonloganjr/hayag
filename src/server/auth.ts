import { randomBytes, scrypt, timingSafeEqual, createHmac } from 'node:crypto';
import { and, eq, gt, lt, ne, sql } from 'drizzle-orm';
import { db, t } from '../db/client.ts';
import type { Role } from '../domain/roles.ts';
import { appSecret } from '../lib/env.ts';
import { sha256 } from '../lib/text.ts';
import { audit, type Actor } from './audit.ts';
import { AppError } from './errors.ts';
import { hit } from './ratelimit.ts';

export const SESSION_COOKIE = 'hayag_session';
const SESSION_HOURS = 12;

/* Password hashing: scrypt, 128 MB per guess. */
const N = 2 ** 17;
const r = 8;
const p = 1;
const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, 32, { N, r, p, maxmem: 256 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key))),
  );

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return `scrypt$${N}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, n, salt, key] = stored.split('$');
  if (scheme !== 'scrypt' || Number(n) !== N || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64');
  const actual = await derive(password, Buffer.from(salt, 'base64'));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Words and runs that guessing tools try first. They add nothing to a password. */
const GUESSED_FIRST =
  /passw[o0]rd|qwerty(?:uiop)?|asdfgh(?:jkl)?|zxcvbnm?|letmein|iloveyou|mahalkita|welcome|administrator|admin|pilipinas|philippines|hayag|abcdef\w*|123\d*/gi;

export function passwordProblem(password: string): string | null {
  if (password.length < 12) return 'Use at least 12 characters.';
  if (password.length > 200) return 'Use 200 characters or fewer.';
  const rest = password.replace(GUESSED_FIRST, '');
  if (rest.length < 8 || new Set(rest).size < 5) return 'That is easy to guess. Use several unrelated words.';
  return null;
}

/** Lets us count attempts per address without keeping the address itself. */
export const pseudonym = (value: string) => createHmac('sha256', appSecret()).update(value).digest('hex').slice(0, 24);

export type SessionUser = { id: string; name: string; email: string; role: Role };
export const actorOf = (user: SessionUser): Actor => ({ id: user.id, label: user.name, role: user.role });

let decoy: string | undefined;

export async function signIn(input: {
  email: string;
  password: string;
  ip: string;
  userAgent: string | null;
}): Promise<{ token: string; expiresAt: Date; user: SessionUser }> {
  const email = input.email.trim().toLowerCase();
  const wrong = new AppError(401, 'That email and password do not match an active account.');

  await hit(`login:ip:${pseudonym(input.ip)}`, 20, 900);
  await hit(`login:email:${pseudonym(email)}`, 8, 900);

  const [user] = await db
    .select()
    .from(t.users)
    .where(eq(sql`lower(${t.users.email})`, email))
    .limit(1);

  // Always do the same work, so response time does not reveal which emails exist.
  decoy ??= await hashPassword(randomBytes(16).toString('hex'));
  const ok = await verifyPassword(input.password, user?.passwordHash ?? decoy);
  if (!user || !ok || !user.isActive) {
    await audit({ id: null, label: 'Sign-in', role: null }, 'auth.failed', null, {
      email: pseudonym(email),
    });
    throw wrong;
  }

  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 3_600_000);
  await db.transaction(async (tx) => {
    await tx.delete(t.sessions).where(lt(t.sessions.expiresAt, new Date()));
    await tx.insert(t.sessions).values({
      tokenHash: sha256(token),
      userId: user.id,
      expiresAt,
      userAgent: input.userAgent?.slice(0, 300) ?? null,
    });
    await tx.update(t.users).set({ lastLoginAt: new Date() }).where(eq(t.users.id, user.id));
    await audit({ id: user.id, label: user.name, role: user.role }, 'auth.signed_in', null, {}, tx);
  });
  return { token, expiresAt, user: { id: user.id, name: user.name, email: user.email, role: user.role } };
}

export async function readSession(token: string | undefined): Promise<SessionUser | null> {
  if (!token || token.length > 100) return null;
  const [row] = await db
    .select({
      id: t.users.id,
      name: t.users.name,
      email: t.users.email,
      role: t.users.role,
    })
    .from(t.sessions)
    .innerJoin(t.users, eq(t.users.id, t.sessions.userId))
    .where(and(eq(t.sessions.tokenHash, sha256(token)), gt(t.sessions.expiresAt, new Date()), eq(t.users.isActive, true)))
    .limit(1);
  return row ?? null;
}

export async function signOut(token: string | undefined) {
  if (token) await db.delete(t.sessions).where(eq(t.sessions.tokenHash, sha256(token)));
}

export async function createUser(input: { email: string; name: string; password: string; role: Role }, by: Actor) {
  const problem = passwordProblem(input.password);
  if (problem) throw new AppError(422, problem, { password: problem });
  const passwordHash = await hashPassword(input.password);
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: t.users.id })
      .from(t.users)
      .where(eq(sql`lower(${t.users.email})`, input.email.trim().toLowerCase()));
    if (existing) throw new AppError(409, 'An account with that email already exists.', { email: 'Already in use.' });
    const [user] = await tx
      .insert(t.users)
      .values({ email: input.email.trim(), name: input.name.trim(), role: input.role, passwordHash })
      .returning({ id: t.users.id });
    await audit(by, 'user.created', { type: 'user', id: user!.id }, { role: input.role }, tx);
    return user!.id;
  });
}

/** Changes a password and signs out every other device. */
export async function changePassword(user: SessionUser, input: { current: string; next: string }, keepToken: string | undefined) {
  await hit(`password:${user.id}`, 8, 900);
  const [row] = await db.select({ hash: t.users.passwordHash }).from(t.users).where(eq(t.users.id, user.id));
  if (!row || !(await verifyPassword(input.current, row.hash)))
    throw new AppError(422, 'That is not your current password.', { current: 'Check your current password.' });
  const problem = passwordProblem(input.next);
  if (problem) throw new AppError(422, problem, { next: problem });
  const passwordHash = await hashPassword(input.next);
  await db.transaction(async (tx) => {
    await tx.update(t.users).set({ passwordHash }).where(eq(t.users.id, user.id));
    await tx.delete(t.sessions).where(and(eq(t.sessions.userId, user.id), ne(t.sessions.tokenHash, sha256(keepToken ?? ''))));
    await audit(actorOf(user), 'user.password_changed', { type: 'user', id: user.id }, {}, tx);
  });
}

export async function confirmPassword(user: SessionUser, password: string) {
  await hit(`password:${user.id}`, 8, 900);
  const [row] = await db.select({ hash: t.users.passwordHash }).from(t.users).where(eq(t.users.id, user.id));
  return Boolean(row) && verifyPassword(password, row!.hash);
}

export const sessionsOf = (userId: string) =>
  db
    .select({ hash: t.sessions.tokenHash, createdAt: t.sessions.createdAt, userAgent: t.sessions.userAgent })
    .from(t.sessions)
    .where(and(eq(t.sessions.userId, userId), gt(t.sessions.expiresAt, new Date())))
    .orderBy(t.sessions.createdAt);

export const signOutOthers = (userId: string, keepToken: string | undefined) =>
  db.delete(t.sessions).where(and(eq(t.sessions.userId, userId), ne(t.sessions.tokenHash, sha256(keepToken ?? ''))));

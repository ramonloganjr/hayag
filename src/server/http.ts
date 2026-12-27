import type { APIContext, AstroGlobal } from 'astro';
import { z } from 'zod';
import type { Permission } from '../domain/roles.ts';
import { can } from '../domain/roles.ts';
import type { SessionUser } from './auth.ts';
import { AppError } from './errors.ts';

type Ctx = Pick<APIContext, 'locals' | 'cookies' | 'request' | 'url' | 'redirect'> | AstroGlobal;

const FLASH = 'hayag_flash';

/** A one-time message shown on the next page. */
export function flash(ctx: Ctx, message: string, kind: 'ok' | 'error' = 'ok') {
  ctx.cookies.set(FLASH, JSON.stringify({ kind, message: message.slice(0, 400) }), {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 60,
  });
}

export function takeFlash(cookies: APIContext['cookies']): App.Locals['flash'] {
  const raw = cookies.get(FLASH)?.value;
  if (!raw) return null;
  cookies.delete(FLASH, { path: '/' });
  try {
    const v = JSON.parse(raw) as { kind?: unknown; message?: unknown };
    return typeof v.message === 'string' ? { kind: v.kind === 'error' ? 'error' : 'ok', message: v.message } : null;
  } catch {
    return null;
  }
}

export function requireUser(locals: App.Locals, permission: Permission): SessionUser {
  if (!locals.user) throw new AppError(401, 'Sign in to continue.');
  if (!can(locals.user.role, permission)) throw new AppError(403, 'Your role does not allow this.');
  return locals.user;
}

/** Turns a submitted form into a plain object. Repeated names become arrays. */
export function formObject(form: FormData): Record<string, string | string[] | File> {
  const out: Record<string, string | string[] | File> = {};
  for (const key of new Set(form.keys())) {
    const all = form.getAll(key).map((v) => (typeof v === 'string' ? v.replace(/\0/g, '') : v));
    const files = all.filter((v): v is File => v instanceof File);
    if (files.length) out[key] = files[0]!;
    else out[key] = all.length > 1 ? (all as string[]) : (all[0] as string);
  }
  return out;
}

export type FormState = { values: Record<string, string>; errors: Record<string, string>; message: string | null };
export const emptyForm = (): FormState => ({ values: {}, errors: {}, message: null });

/** Runs a form action and turns expected failures into messages beside the fields. */
export async function handleForm<S extends z.ZodType>(
  request: Request,
  schema: S,
  run: (data: z.infer<S>) => Promise<Response | void>,
): Promise<{ response: Response | null; state: FormState }> {
  const state = emptyForm();
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return { response: null, state: { ...state, message: 'The form could not be read. Try again.' } };
  }
  const raw = formObject(form);
  for (const [k, v] of Object.entries(raw)) if (typeof v === 'string') state.values[k] = v;
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) state.errors[String(issue.path[0] ?? 'form')] ??= issue.message;
    state.message = 'Some answers need attention.';
    return { response: null, state };
  }
  try {
    return { response: (await run(parsed.data)) ?? null, state };
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    Object.assign(state.errors, e.fields ?? {});
    state.message = e.message;
    return { response: null, state };
  }
}

/** Only same-site paths may be used as a return address. */
export const safeNext = (v: string | null | undefined, fallback: string) => (v && /^\/(?![/\\])/.test(v) && !/[\r\n]/.test(v) ? v : fallback);

/**
 * Reads one part of the address. Astro leaves reserved characters encoded, so a
 * contractor key such as lic:15906 arrives as lic%3A15906.
 */
export function pathParam(v: string | undefined): string {
  try {
    return decodeURIComponent(v ?? '');
  } catch {
    return v ?? '';
  }
}

/* --------------------------------------------------------- Query parameters */

export const text = z
  .string()
  .trim()
  .max(200)
  .optional()
  .transform((v) => v || undefined);
export const intParam = z.coerce.number().int().min(1).max(100_000).optional().catch(undefined);

/** Reads query parameters leniently for pages: a bad value is ignored, not an error. */
export function readQuery<S extends z.ZodObject>(url: URL, schema: S): z.infer<S> {
  const raw = Object.fromEntries([...url.searchParams].filter(([, v]) => v !== ''));
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  for (const issue of parsed.error.issues) delete raw[String(issue.path[0])];
  return schema.parse(raw);
}

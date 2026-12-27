import { defineMiddleware } from 'astro:middleware';
import { can } from './domain/roles.ts';
import { appSecret, env } from './lib/env.ts';
import { readSession, SESSION_COOKIE } from './server/auth.ts';
import { AppError } from './server/errors.ts';
import { takeFlash } from './server/http.ts';
import { PUBLIC, viewerFor } from './server/viewer.ts';

export const PREVIEW_COOKIE = 'hayag_preview';

/** Forms are small. Only signed-in staff may send files, and only so large. */
const FORM_LIMIT = 1_000_000;
export const UPLOAD_LIMIT = 200_000_000;

/** Paths that must never be cached or indexed. */
const PRIVATE = /^\/(admin|workspace|signin|signup|session|corrections)(\/|$)/;

export const onRequest = defineMiddleware(async (ctx, next) => {
  if (ctx.isPrerendered) {
    ctx.locals.user = null;
    ctx.locals.viewer = PUBLIC;
    ctx.locals.flash = null;
    return next();
  }

  // A server without its secret should fail every check at once, not at the first sign-in.
  appSecret();
  const { pathname } = ctx.url;
  // PostgreSQL cannot store this character, and no real address contains it.
  if (/%00/.test(pathname + ctx.url.search)) return new Response('That address is not valid.', { status: 400 });
  const forwarded = env().TRUST_PROXY ? ctx.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() : undefined;
  ctx.locals.ip = forwarded || ctx.clientAddress;
  ctx.locals.user = await readSession(ctx.cookies.get(SESSION_COOKIE)?.value);
  ctx.locals.viewer = viewerFor(ctx.locals.user, ctx.cookies.get(PREVIEW_COOKIE)?.value === '1');
  ctx.locals.flash = null;

  if (ctx.request.body) {
    const size = Number(ctx.request.headers.get('content-length') ?? Number.NaN);
    const staff = pathname.startsWith('/admin/') && can(ctx.locals.user?.role, 'staff.view');
    if (Number.isNaN(size)) return new Response('Length required.', { status: 411 });
    if (size > (staff ? UPLOAD_LIMIT : FORM_LIMIT)) return new Response('That is too large to send.', { status: 413 });
  }

  const area = /^\/(admin|workspace)(\/|$)/.exec(pathname)?.[1];
  let response: Response;
  if (area && !ctx.locals.user) {
    response = ctx.redirect(`/signin?next=${encodeURIComponent(pathname + ctx.url.search)}`);
  } else if (area === 'admin' && !can(ctx.locals.user?.role, 'staff.view')) {
    response = await ctx.rewrite('/403');
  } else {
    if (ctx.request.headers.get('accept')?.includes('text/html')) ctx.locals.flash = takeFlash(ctx.cookies);
    try {
      response = await next();
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      response = e.status === 401 ? ctx.redirect(`/signin?next=${encodeURIComponent(pathname)}`) : await ctx.rewrite(e.status === 403 ? '/403' : '/404');
    }
  }

  const h = response.headers;
  const isPrivate = PRIVATE.test(pathname) || ctx.locals.user !== null;
  if (!h.has('cache-control'))
    h.set(
      'cache-control',
      isPrivate || ctx.request.method !== 'GET' || response.status >= 400 ? 'private, no-store' : 'public, max-age=0, s-maxage=120, stale-while-revalidate=600',
    );
  h.append('vary', 'Cookie');
  if (PRIVATE.test(pathname)) h.set('x-robots-tag', 'noindex, nofollow');
  h.set('x-content-type-options', 'nosniff');
  h.set('x-frame-options', 'DENY');
  h.set('referrer-policy', 'strict-origin-when-cross-origin');
  h.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  h.set('cross-origin-opener-policy', 'same-origin');
  if (ctx.url.protocol === 'https:') h.set('strict-transport-security', 'max-age=31536000');

  // Charts and tables set element widths through style attributes. Style sheets
  // and scripts stay limited to our own files and the hashes Astro adds.
  const csp = h.get('content-security-policy');
  if (csp && !csp.includes('style-src-attr'))
    h.set('content-security-policy', `${csp.replace(/;?\s*$/, '')}; style-src-attr 'unsafe-inline'; frame-ancestors 'none'`);
  return response;
});

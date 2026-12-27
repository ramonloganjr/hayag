import type { APIRoute } from 'astro';
import { PREVIEW_COOKIE } from '../../middleware.ts';
import { requireUser, safeNext } from '../../server/http.ts';

/** Lets staff switch unpublished records on or off while they browse the public pages. */
export const POST: APIRoute = async (ctx) => {
  requireUser(ctx.locals, 'staff.view');
  const form = await ctx.request.formData();
  if (form.get('on') === '1')
    ctx.cookies.set(PREVIEW_COOKIE, '1', { path: '/', httpOnly: true, sameSite: 'lax', secure: ctx.url.protocol === 'https:', maxAge: 43_200 });
  else ctx.cookies.delete(PREVIEW_COOKIE, { path: '/' });
  return ctx.redirect(safeNext(form.get('next')?.toString(), '/'), 303);
};

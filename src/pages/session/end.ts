import type { APIRoute } from 'astro';
import { SESSION_COOKIE, signOut } from '../../server/auth.ts';
import { flash } from '../../server/http.ts';

export const POST: APIRoute = async (ctx) => {
  await signOut(ctx.cookies.get(SESSION_COOKIE)?.value);
  ctx.cookies.delete(SESSION_COOKIE, { path: '/' });
  ctx.cookies.delete('hayag_preview', { path: '/' });
  flash(ctx, 'You are signed out.');
  return ctx.redirect('/', 303);
};

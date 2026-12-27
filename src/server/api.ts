import type { APIContext, APIRoute } from 'astro';
import { z } from 'zod';
import { AppError } from './errors.ts';
import { pseudonym } from './auth.ts';
import { hit } from './ratelimit.ts';
import type { Paged } from './queries/page.ts';

const JSON_TYPE = 'application/json; charset=utf-8';

export function json(body: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('content-type', JSON_TYPE);
  return new Response(JSON.stringify(body), { ...init, headers });
}

export const problem = (status: number, title: string, errors?: Record<string, string>) =>
  new Response(JSON.stringify({ type: 'about:blank', title, status, ...(errors ? { errors } : {}) }), {
    status,
    headers: { 'content-type': 'application/problem+json; charset=utf-8' },
  });

const PER_MINUTE = 120;

/**
 * Wraps a public read-only endpoint: rate limit, strict query validation, one
 * error format, open CORS. Public endpoints always answer as the public sees
 * the site, whoever is signed in, except where a route says otherwise.
 */
export function endpoint<S extends z.ZodObject>(schema: S, run: (q: z.infer<S>, ctx: APIContext) => Promise<Response>): APIRoute {
  return async (ctx) => {
    try {
      await hit(`api:${pseudonym(ctx.locals.ip)}`, PER_MINUTE, 60);
      const parsed = schema.strict().safeParse(Object.fromEntries(ctx.url.searchParams));
      if (!parsed.success)
        return problem(
          400,
          'Some query parameters are not valid.',
          Object.fromEntries(
            parsed.error.issues.map((i) => [
              i.code === 'unrecognized_keys' ? i.keys.join(', ') : i.path.join('.'),
              i.code === 'unrecognized_keys' ? 'Unknown parameter.' : i.message,
            ]),
          ),
        );
      const res = await run(parsed.data as z.infer<S>, ctx);
      res.headers.set('access-control-allow-origin', '*');
      if (!res.headers.has('cache-control')) res.headers.set('cache-control', 'public, max-age=60, s-maxage=120');
      return res;
    } catch (e) {
      if (e instanceof AppError) {
        const res = problem(e.status, e.message, e.fields);
        // The limit counts whole minutes, so it lifts when the next one starts.
        if (e.status === 429) res.headers.set('retry-after', String(60 - (Math.floor(Date.now() / 1000) % 60)));
        return res;
      }
      console.error('API error', ctx.url.pathname, e);
      return problem(500, 'Something went wrong on our side. Try again in a moment.');
    }
  };
}

export const listMeta = (p: Paged<unknown>) => ({ total: p.total, page: p.page, per: p.per, pages: p.pages });

/** Spreadsheet programs run cells that start with these characters as formulas, so they are defused. */
const cell = (v: unknown) => {
  if (v === null || v === undefined) return '';
  let s = Array.isArray(v) ? v.join('; ') : v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function csv(rows: Record<string, unknown>[], columns: string[], name: string, note?: string) {
  const lines = [columns.join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))];
  return new Response(`\uFEFF${lines.join('\r\n')}\r\n`, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${name}.csv"`,
      ...(note ? { 'x-data-note': encodeURIComponent(note) } : {}),
    },
  });
}

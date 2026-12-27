import type { APIRoute } from 'astro';
import { env } from '../lib/env.ts';

export const GET: APIRoute = () =>
  new Response(
    `User-agent: *
Disallow: /admin
Disallow: /workspace
Disallow: /signin
Disallow: /signup
Disallow: /session
Disallow: /corrections/track
Disallow: /api/
Disallow: /search
Disallow: /history/

Sitemap: ${new URL('/sitemap.xml', env().SITE_URL).href}
`,
    { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } },
  );

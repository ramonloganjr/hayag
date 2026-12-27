import type { APIRoute } from 'astro';
import { json } from '../../../server/api.ts';
import { openapi } from '../../../server/api-catalog.ts';
import { env } from '../../../lib/env.ts';

export const GET: APIRoute = () =>
  json(openapi(new URL(env().SITE_URL).origin), { headers: { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=3600' } });

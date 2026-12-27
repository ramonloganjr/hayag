import { z } from 'zod';

const Env = z.object({
  DATABASE_URL: z.string().min(1).default('postgres://localhost:5432/hayag'),
  SITE_URL: z.url().default('http://localhost:4321'),
  APP_SECRET: z.string().default(''),
  STORAGE_DIR: z.string().default('./storage'),
  /** Findings waiting for review. Kept apart from the code because the code is public. */
  RESEARCH_DIR: z.string().default('./data/research'),
  /** Short name of the case shown on the home page once reviewers have published it. */
  FEATURED_CASE: z.string().default(''),
  INGEST_USER_AGENT: z.string().default('HayagResearchBot/0.1'),
  TRUST_PROXY: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  OPEN_SIGNUP: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
  NODE_ENV: z.string().default('development'),
});

let cached: z.infer<typeof Env> | undefined;

export const env = () => (cached ??= Env.parse(process.env));

/**
 * Turns IP addresses into codes that cannot be read back. Production must set
 * its own. Checked here and not in env(), because building the site needs no secret.
 */
export function appSecret() {
  const { APP_SECRET, NODE_ENV } = env();
  if (NODE_ENV === 'production' && APP_SECRET.length < 32)
    throw new Error('APP_SECRET must be at least 32 characters in production. Run: openssl rand -hex 32');
  return APP_SECRET || 'development-only';
}

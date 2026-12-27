import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';

const site = process.env['SITE_URL'] ?? 'http://localhost:4321';

/** The theme script runs before first paint, so it is inline and allowed by its hash. */
const themeBoot = readFileSync(new URL('./src/scripts/theme-boot.js', import.meta.url), 'utf8');
const themeHash = `sha256-${createHash('sha256').update(themeBoot).digest('base64')}` as const;

export default defineConfig({
  site,
  output: 'server',
  adapter: node({ mode: 'standalone', bodySizeLimit: 200_000_000 }),
  integrations: [react()],
  trailingSlash: 'never',
  prefetch: { defaultStrategy: 'hover', prefetchAll: false },
  build: { inlineStylesheets: 'auto' },
  security: {
    checkOrigin: true,
    // Forms are accepted only on these hosts. Without this, every form fails in production.
    allowedDomains: [...new Set([new URL(site).hostname, 'localhost', '127.0.0.1'])].map((hostname) => ({ hostname })),
    csp: {
      algorithm: 'SHA-256',
      directives: [
        "default-src 'self'",
        "img-src 'self' data: blob:",
        "font-src 'self'",
        "connect-src 'self'",
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ],
      scriptDirective: { hashes: [themeHash], resources: ["'self'"] },
      styleDirective: { resources: ["'self'"] },
    },
  },
  vite: {
    plugins: [tailwindcss()],
    build: { chunkSizeWarningLimit: 1200 },
    ssr: { external: ['tesseract.js', 'unpdf', 'postgres'] },
  },
});

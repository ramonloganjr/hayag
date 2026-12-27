import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'zod';

const page = z.object({
  title: z.string(),
  description: z.string().max(200),
  lead: z.string(),
  updated: z.coerce.date(),
  order: z.number().default(10),
});

export const collections = {
  guides: defineCollection({ loader: glob({ pattern: '*.md', base: './src/content/guides' }), schema: page }),
  policies: defineCollection({ loader: glob({ pattern: '*.md', base: './src/content/policies' }), schema: page }),
};

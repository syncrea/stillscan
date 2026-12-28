import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

import { GUIDE_GROUPS } from './lib/docs-nav';

/** The guide: one MDX file per page, its file name is its address. */
const guide = defineCollection({
  loader: glob({ pattern: '*.mdx', base: './src/guide' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    group: z.enum(GUIDE_GROUPS),
    order: z.number(),
  }),
});

export const collections = { guide };

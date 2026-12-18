import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';
import { categorySlugs } from './lib/categories';

const entries = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/entries' }),
  schema: z.object({
    title: z.string(),
    category: z.enum(categorySlugs),
    rating: z.number().min(0).max(10).nullish(),
    cover: z.string().nullish(),
    date: z.coerce.date(),
    author: z.string().nullish(),
    year: z.number().nullish(),
    link: z.string().nullish(),
    note: z.string().nullish(),
    description: z.string().nullish(),
  }),
});

export const collections = { entries };

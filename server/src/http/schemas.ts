import { z } from 'zod';

/** Request contracts. Route handlers only ever see parsed, typed values. */

const tags = z
  .array(z.string().trim().toLowerCase().min(1).max(32).regex(/^[\p{L}\p{N} _-]+$/u, 'Tags may use letters, numbers, spaces, - and _'))
  .max(10)
  .default([])
  .transform((t) => [...new Set(t)]);

const title = z.string().trim().max(200).optional();

const httpUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((v) => {
    try {
      const u = new URL(v);
      return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.hostname);
    } catch {
      return false;
    }
  }, 'Must be an absolute http(s) URL');

export const IngestBody = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('note'),
    content: z.string().trim().min(1, 'Note content is required').max(100_000, 'Notes are limited to 100,000 characters'),
    title,
    tags,
  }),
  z.object({ type: z.literal('url'), url: httpUrl, title, tags }),
]);

export const ListItemsQuery = z.object({
  type: z.enum(['note', 'url']).optional(),
  status: z.enum(['pending', 'processing', 'ready', 'failed']).optional(),
  tag: z.string().trim().toLowerCase().max(32).optional(),
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const UpdateItemBody = z
  .object({ title: z.string().trim().min(1).max(200).optional(), tags: tags.optional() })
  .refine((b) => b.title !== undefined || b.tags !== undefined, 'Provide title and/or tags');

export const QueryBody = z.object({
  question: z.string().trim().min(3, 'Question must be at least 3 characters').max(1000),
  topK: z.coerce.number().int().min(1).max(20).optional(),
  itemIds: z.array(z.string().uuid()).max(50).optional(),
});

export const IdParam = z.object({ id: z.string().uuid('Not a valid id') });

export const HistoryQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) });

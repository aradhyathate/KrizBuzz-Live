import { z } from 'zod';

export const askRequestSchema = z.object({
  question: z.string().trim().min(3).max(300),
});
export type AskRequest = z.infer<typeof askRequestSchema>;

export const askResponseSchema = z.object({
  answer: z.string(),
  grounded: z.boolean().optional(),
  refused: z.boolean().optional(),
  sourceSeq: z.number().int().min(0).optional(),
});
export type AskResponse = z.infer<typeof askResponseSchema>;

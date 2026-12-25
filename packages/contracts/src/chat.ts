import { z } from 'zod';

export const chatRequestSchema = z.object({
  text: z.string().trim().min(1).max(500),
});
export type ChatRequest = z.infer<typeof chatRequestSchema>;

export const chatMessageDtoSchema = z.object({
  id: z.string(),
  matchId: z.string(),
  userId: z.string(),
  userName: z.string(),
  text: z.string(),
  createdAt: z.string(),
});
export type ChatMessageDto = z.infer<typeof chatMessageDtoSchema>;

export const chatResponseSchema = z.object({
  message: chatMessageDtoSchema,
});
export type ChatResponse = z.infer<typeof chatResponseSchema>;

export const chatHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: z.string().datetime().optional(),
});
export type ChatHistoryQuery = z.infer<typeof chatHistoryQuerySchema>;

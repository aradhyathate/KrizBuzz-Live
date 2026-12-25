import { z } from 'zod';

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const errorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'INVALID_CREDENTIALS',
  'FORBIDDEN',
  'EMAIL_ALREADY_EXISTS',
  'MATCH_NOT_FOUND',
  'PREDICTION_LOCKED',
  'DUPLICATE_PREDICTION',
  'MESSAGE_BLOCKED',
  'RATE_LIMIT_EXCEEDED',
  'SLOW_CONSUMER',
  'INTERNAL_ERROR',
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const errorResponseSchema = z.object({
  error: errorCodeSchema,
  message: z.string(),
  details: z.record(z.unknown()).optional(),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;

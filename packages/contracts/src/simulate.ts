import { z } from 'zod';

export const simulateActionSchema = z.enum([
  'step',
  'start',
  'pause',
  'reset',
  'complete_over',
  'complete_innings',
]);
export type SimulateAction = z.infer<typeof simulateActionSchema>;

export const simulateOutcomeSchema = z.enum([
  'DOT',
  'ONE',
  'TWO',
  'THREE',
  'FOUR',
  'SIX',
  'WICKET',
  'WIDE',
  'NO_BALL',
  'BYE',
  'LEG_BYE',
]);
export type SimulateOutcome = z.infer<typeof simulateOutcomeSchema>;

export const simulateRequestSchema = z
  .object({
    action: simulateActionSchema.default('step'),
    intervalMs: z.number().int().min(500).max(10000).optional(),
    outcome: simulateOutcomeSchema.optional(),
  })
  .default({ action: 'step' });
export type SimulateRequest = z.infer<typeof simulateRequestSchema>;

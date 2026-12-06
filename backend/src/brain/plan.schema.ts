import { z } from 'zod';
import { STRATEGY_IDS } from '../strategy/strategies.js';

/**
 * What the model must answer when planning. Ranges are not enforced here: the planner clamps
 * every number to the risk limits afterwards and records each change, so a model that asks
 * for too much still gets a safe plan instead of a repair round.
 */
export const planAnswerSchema = z.object({
  strategy: z.enum(STRATEGY_IDS),
  params: z.record(z.string(), z.number()),
  stopAtr: z.number(),
  takeProfitAtr: z.number(),
  sizeFraction: z.number(),
  confidence: z.number(),
  rationale: z.string().min(10).max(2000),
});
export type PlanAnswer = z.infer<typeof planAnswerSchema>;

export const supervisorAnswerSchema = z.object({
  action: z.enum(['KEEP', 'CLOSE']),
  reason: z.string().min(3).max(1000),
});
export type SupervisorAnswer = z.infer<typeof supervisorAnswerSchema>;

/** Hard limits on the plan, whatever the model says. */
export const PLAN_LIMITS = {
  stopAtr: { min: 1, max: 4 },
  takeProfitAtr: { min: 1.5, max: 8 },
  sizeFraction: { min: 0.05, max: 0.5 },
  /** In a volatile regime one entry may use at most this share of the allocation. */
  volatileSizeFraction: 0.25,
  /** A plan whose own backtest lost more than this from peak is replaced by the fallback. */
  maxBacktestDrawdownPct: 35,
} as const;

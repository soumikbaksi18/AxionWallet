import { HttpException, Injectable, Logger } from '@nestjs/common';
import { AiService } from '@nestjs/ai';
import type {
  AgentConfig,
  ModelRef,
  StoredPlan,
} from '../agents/agent.types.js';
import { ModelResolver } from '../llm/model-resolver.service.js';
import { generateJson } from '../llm/json-call.js';
import type { Candle, Timeframe } from '../market/candles.js';
import { checkCandles } from '../market/data-guard.js';
import { MarketService } from '../market/market.service.js';
import type { Headline } from '../sentiment/lexicon.js';
import { SentimentService } from '../sentiment/sentiment.service.js';
import { regimeOf } from '../strategy/regime.js';
import { planAnswerSchema, PLAN_LIMITS } from './plan.schema.js';
import { clampPlan, fallbackPlan, finishPlan, leaderboard } from './planner.js';
import { PLANNER_INSTRUCTIONS, plannerPrompt } from './prompts.js';

export const PLAN_BARS = 500;

/**
 * Plans an agent's trading: backtests every strategy on recent bars, asks the model to choose
 * one with the regime, the leaderboard and news sentiment in front of it, clamps the answer to
 * the risk limits and backtests the result. When the model fails, is out of quota or proposes
 * something that backtests badly, a rule-based plan takes its place and the reason is kept.
 */
@Injectable()
export class PlannerService {
  private readonly logger = new Logger(PlannerService.name);

  constructor(
    private readonly ai: AiService,
    private readonly models: ModelResolver,
    private readonly market: MarketService,
    private readonly sentiment: SentimentService,
  ) {}

  async plan(p: {
    account: string;
    model: ModelRef;
    timeframe: Timeframe;
    config: AgentConfig;
    extraHeadlines?: Headline[];
    candles?: Candle[];
    now?: number;
  }): Promise<StoredPlan> {
    const now = p.now ?? Date.now();
    const candles =
      p.candles ?? (await this.market.candles(p.timeframe, PLAN_BARS, now));
    const data = checkCandles(candles, p.timeframe, now);
    if (!data.ok)
      throw new HttpException(
        `Market data failed checks: ${data.issues.join('; ')}`,
        503,
      );

    const regime = regimeOf(candles, p.timeframe);
    const board = leaderboard(candles, p.timeframe);
    const sentiment = await this.sentiment.snapshot(
      p.extraHeadlines ?? [],
      now,
    );
    const base = { candles, timeframe: p.timeframe, regime, now };

    let label = 'rules';
    try {
      const resolved = await this.models.resolve(p.account, p.model, now);
      label = resolved.label;
      const { value, repaired } = await generateJson(
        this.ai,
        planAnswerSchema,
        {
          model: resolved.model,
          modelLabel: resolved.label,
          instructions: PLANNER_INSTRUCTIONS,
          prompt: plannerPrompt({
            regime,
            leaderboard: board,
            sentiment,
            config: p.config,
          }),
          label: 'agent-plan',
        },
      );
      const { plan, adjustments } = clampPlan(value, regime);
      if (repaired)
        adjustments.unshift(
          'the model needed one repair round to produce valid JSON',
        );
      const stored = finishPlan({
        ...base,
        plan,
        source: 'llm',
        model: label,
        adjustments,
      });
      if (stored.backtest.maxDrawdownPct > PLAN_LIMITS.maxBacktestDrawdownPct) {
        return this.fallback(
          base,
          board,
          label,
          `the model's plan backtested a ${stored.backtest.maxDrawdownPct}% drawdown`,
        );
      }
      return stored;
    } catch (e) {
      const reason =
        e instanceof HttpException
          ? e.message
          : label.startsWith('litellm/')
            ? 'the gateway could not provide a valid plan within its budget'
            : `model call failed: ${(e as Error).message.slice(0, 200)}`;
      this.logger.warn(`Planning fell back to rules: ${reason}`);
      return this.fallback(base, board, label, reason);
    }
  }

  private fallback(
    base: {
      candles: Candle[];
      timeframe: Timeframe;
      regime: ReturnType<typeof regimeOf>;
      now: number;
    },
    board: ReturnType<typeof leaderboard>,
    model: string,
    reason: string,
  ): StoredPlan {
    return finishPlan({
      ...base,
      plan: fallbackPlan(board, base.regime),
      source: 'fallback',
      model,
      adjustments: [],
      fallbackReason: reason,
    });
  }
}

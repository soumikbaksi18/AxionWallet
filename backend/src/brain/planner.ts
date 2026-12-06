import type { StoredPlan, TradingPlan } from '../agents/agent.types.js';
import { backtest } from '../backtest/backtester.js';
import type { Candle, Timeframe } from '../market/candles.js';
import type { Regime } from '../strategy/regime.js';
import {
  clampParams,
  defaultParams,
  positions,
  STRATEGY_IDS,
  type StrategyId,
} from '../strategy/strategies.js';
import { PLAN_LIMITS, type PlanAnswer } from './plan.schema.js';
import type { LeaderboardRow } from './prompts.js';

const DEFAULT_STOPS = { stopAtr: 2, takeProfitAtr: 4 };
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Cuts long text at a word boundary. */
export function shorten(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max / 2))}…`;
}

/** Every strategy on default parameters and default stops, best Sharpe first. */
export function leaderboard(
  candles: Candle[],
  timeframe: Timeframe,
): LeaderboardRow[] {
  return STRATEGY_IDS.map((strategy) => {
    const params = defaultParams(strategy);
    const {
      equity: _e,
      recentTrades: _t,
      bars: _b,
      from: _f,
      to: _to,
      ...stats
    } = backtest(candles, positions(strategy, candles, params), {
      timeframe,
      ...DEFAULT_STOPS,
    });
    return { strategy, params, ...stats };
  }).sort((a, b) => b.sharpe - a.sharpe);
}

function clamp(
  name: string,
  v: number,
  lo: number,
  hi: number,
  changes: string[],
): number {
  const fixed = Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;
  if (fixed !== v) changes.push(`${name}: ${v} → ${fixed}`);
  return fixed;
}

/** The model's answer inside every limit, with each change listed for the owner. */
export function clampPlan(
  answer: PlanAnswer,
  regime: Regime,
): { plan: TradingPlan; adjustments: string[] } {
  const adjustments: string[] = [];
  const { params, changes } = clampParams(answer.strategy, answer.params);
  adjustments.push(...changes);
  const stopAtr = clamp(
    'stopAtr',
    answer.stopAtr,
    PLAN_LIMITS.stopAtr.min,
    PLAN_LIMITS.stopAtr.max,
    adjustments,
  );
  let takeProfitAtr = clamp(
    'takeProfitAtr',
    answer.takeProfitAtr,
    PLAN_LIMITS.takeProfitAtr.min,
    PLAN_LIMITS.takeProfitAtr.max,
    adjustments,
  );
  if (takeProfitAtr < stopAtr) {
    adjustments.push(
      `takeProfitAtr: ${takeProfitAtr} raised to the stop distance ${stopAtr}`,
    );
    takeProfitAtr = stopAtr;
  }
  const maxSize =
    regime.label === 'volatile'
      ? PLAN_LIMITS.volatileSizeFraction
      : PLAN_LIMITS.sizeFraction.max;
  const sizeFraction = clamp(
    'sizeFraction',
    answer.sizeFraction,
    PLAN_LIMITS.sizeFraction.min,
    maxSize,
    adjustments,
  );
  const confidence = clamp('confidence', answer.confidence, 0, 1, adjustments);
  const rationale = shorten(answer.rationale.trim(), 700);
  return {
    plan: {
      strategy: answer.strategy,
      params,
      stopAtr,
      takeProfitAtr,
      sizeFraction,
      confidence: r2(confidence),
      rationale,
    },
    adjustments,
  };
}

/** Without a model: the best default strategy by Sharpe among those that traded, else the EMA cross. */
export function fallbackPlan(
  board: LeaderboardRow[],
  regime: Regime,
): TradingPlan {
  const best = board.find((b) => b.trades >= 3 && b.sharpe > 0);
  const strategy: StrategyId = best?.strategy ?? 'ema_cross';
  const why = best
    ? `${strategy} had the best backtest Sharpe (${best.sharpe}, ${best.trades} trades, drawdown ${best.maxDrawdownPct}%) on default parameters`
    : 'no strategy backtested well, so the agent uses the EMA cross on defaults';
  return {
    strategy,
    params: defaultParams(strategy),
    ...DEFAULT_STOPS,
    sizeFraction: regime.label === 'volatile' ? 0.1 : 0.2,
    confidence: 0.3,
    rationale: `Rule-based plan: ${why}. Regime is ${regime.label} (ADX ${regime.adx}, volatility ${regime.volAnnualPct}%).`,
  };
}

export function finishPlan(p: {
  plan: TradingPlan;
  candles: Candle[];
  timeframe: Timeframe;
  regime: Regime;
  source: StoredPlan['source'];
  model: string;
  adjustments: string[];
  fallbackReason?: string;
  now: number;
}): StoredPlan {
  const { recentTrades: _t, ...result } = backtest(
    p.candles,
    positions(p.plan.strategy, p.candles, p.plan.params),
    {
      timeframe: p.timeframe,
      stopAtr: p.plan.stopAtr,
      takeProfitAtr: p.plan.takeProfitAtr,
    },
  );
  return {
    ...p.plan,
    source: p.source,
    model: p.model,
    adjustments: p.adjustments,
    ...(p.fallbackReason ? { fallbackReason: p.fallbackReason } : {}),
    createdAt: p.now,
    regime: p.regime,
    backtest: result,
    timeframe: p.timeframe,
  };
}

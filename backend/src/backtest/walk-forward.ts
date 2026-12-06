import { createHash } from 'node:crypto';
import type { AgentConfig, TradingPlan } from '../agents/agent.types.js';
import { fallbackPlan, leaderboard } from '../brain/planner.js';
import {
  type Candle,
  type Timeframe,
  TIMEFRAME_MS,
} from '../market/candles.js';
import { MIN_REGIME_BARS, regimeOf } from '../strategy/regime.js';
import { positions } from '../strategy/strategies.js';
import { backtest } from './backtester.js';

type Selection = { plan: TradingPlan; source: string; inferenceUsd?: number };
type Options = {
  lookbackBars: number;
  evaluationBars: number;
  timeframe: Timeframe;
  config: AgentConfig;
  costBps: number;
};

type Select = (closed: Candle[], cutoff: number) => Selection;

export function walkForward(candles: Candle[], opts: Options, select?: Select) {
  const { lookbackBars, evaluationBars, timeframe, config, costBps } = opts;
  const duration = TIMEFRAME_MS[timeframe];
  if (
    !duration ||
    !Number.isSafeInteger(lookbackBars) ||
    !Number.isSafeInteger(evaluationBars) ||
    lookbackBars < MIN_REGIME_BARS ||
    evaluationBars < 2 ||
    candles.length < lookbackBars + evaluationBars
  ) {
    throw new Error(
      'Need a valid timeframe and at least one full selection/evaluation split',
    );
  }
  if (
    candles.some(
      (bar, i) =>
        ![bar.t, bar.o, bar.h, bar.l, bar.c, bar.v].every(Number.isFinite) ||
        bar.l <= 0 ||
        bar.h < Math.max(bar.o, bar.c) ||
        bar.l > Math.min(bar.o, bar.c) ||
        bar.v < 0 ||
        (i > 0 && bar.t !== candles[i - 1].t + duration),
    )
  ) {
    throw new Error('Candles must be valid, ordered and contiguous');
  }
  const digest = createHash('sha256')
    .update(
      JSON.stringify(candles.map(({ t, o, h, l, c, v }) => [t, o, h, l, c, v])),
    )
    .digest('hex');
  const splits = [];
  const chooseRules = (closed: Candle[]): Selection => ({
    plan: fallbackPlan(
      leaderboard(closed, timeframe),
      regimeOf(closed, timeframe),
    ),
    source: 'rules',
  });
  for (
    let from = lookbackBars;
    from + evaluationBars <= candles.length;
    from += evaluationBars
  ) {
    const context = candles.slice(from - lookbackBars, from + evaluationBars);
    const closed = context.slice(0, lookbackBars);
    const cutoff = closed[closed.length - 1].t + duration;
    const selected = select?.(structuredClone(closed), cutoff);
    const rules = chooseRules(closed);
    const assumptions = { timeframe, costBps, firstFill: lookbackBars };
    const replay = (selection: Selection) => {
      const { plan } = selection;
      const signals = positions(plan.strategy, context, plan.params);
      const wallet = { config, sizeFraction: plan.sizeFraction };
      const scenario = {
        ...assumptions,
        stopAtr: plan.stopAtr,
        takeProfitAtr: plan.takeProfitAtr,
        wallet,
      };
      return {
        ...selection,
        gross: backtest(context, signals, { ...scenario, costBps: 0 }),
        net: backtest(context, signals, scenario),
      };
    };
    splits.push({
      selectionFrom: closed[0].t,
      selectionCutoff: cutoff,
      evaluationFrom: context[lookbackBars].t,
      evaluationThrough: context[context.length - 1].t + duration,
      cash: backtest(
        context,
        context.map(() => 0),
        assumptions,
      ),
      buyAndHold: backtest(
        context,
        context.map(() => 1),
        assumptions,
      ),
      rules: replay(rules),
      selected: selected ? replay(selected) : null,
    });
  }
  return { version: 1, candleSha256: digest, assumptions: opts, splits };
}

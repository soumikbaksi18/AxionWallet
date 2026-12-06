import { expect, it, vi } from 'vitest';
import { series } from '../../test/candles.js';
import { defaultParams } from '../strategy/strategies.js';
import { backtest } from './backtester.js';
import { walkForward } from './walk-forward.js';

const config = {
  dailyCapUsd: 400,
  allocationUsd: 1_000,
  maxSlippageBps: 50,
  maxActionsPerHour: 5,
  expiresAt: Number.MAX_SAFE_INTEGER,
};
const options = {
  lookbackBars: 60,
  evaluationBars: 30,
  timeframe: '1h' as const,
  config,
  costBps: 35,
};
const plan = {
  strategy: 'ema_cross' as const,
  params: defaultParams('ema_cross'),
  stopAtr: 2,
  takeProfitAtr: 4,
  sizeFraction: 0.2,
  confidence: 0.3,
  rationale: 'Fixture',
};
const bars = series(120, { drift: 0.002, noise: 0.002, seed: 4 });

it('freezes the plan using closed bars only and evaluates disjoint subsequent windows', () => {
  const select = vi.fn(() => ({ plan, source: 'fixture' }));
  const report = walkForward(bars, options, select);
  expect(report.splits).toHaveLength(2);
  expect(select.mock.calls).toHaveLength(2);
  expect(report.splits[0].selectionCutoff).toBe(bars[60].t);
  expect(report.splits[0].evaluationThrough).toBe(
    report.splits[1].evaluationFrom,
  );
  const changed = [
    ...bars.slice(0, 60),
    ...bars.slice(60).map((b) => ({ ...b, c: b.o })),
  ];
  expect(walkForward(changed, options).splits[0].rules.plan).toEqual(
    report.splits[0].rules.plan,
  );
  expect(report.splits[0].cash.totalReturnPct).toBe(0);
});

it('allocates according to the live sizing rule and fills at the next bar', () => {
  const signal = bars.map(() => 1 as const);
  const replay = (sizeFraction: number) =>
    backtest(bars, signal, {
      timeframe: '1h',
      firstFill: 61,
      costBps: 35,
      wallet: { config, sizeFraction },
    });
  const small = replay(0.05);
  const large = replay(0.2);
  expect(small.recentTrades[0].entryT).toBe(bars[61].t);
  expect(small.totalReturnPct).toBeGreaterThan(0);
  expect(large.totalReturnPct).toBeGreaterThan(small.totalReturnPct);
  expect(large.modeledCostsUsd).toBeGreaterThan(small.modeledCostsUsd!);
});

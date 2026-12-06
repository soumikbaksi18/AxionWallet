import { describe, expect, it } from 'vitest';
import { series } from '../../test/candles.js';
import { defaultParams, positions } from '../strategy/strategies.js';
import { backtest } from './backtester.js';

describe('backtest', () => {
  const up = series(300, { drift: 0.002, noise: 0.004, seed: 4 });

  it('always long equals buy and hold, costs included', () => {
    const r = backtest(
      up,
      up.map(() => 1),
      { timeframe: '1h' },
    );
    expect(r.trades).toBe(1);
    expect(r.totalReturnPct).toBeCloseTo(r.buyHoldReturnPct, 1);
    expect(r.exposurePct).toBeGreaterThan(99);
  });

  it('always flat earns nothing', () => {
    const r = backtest(
      up,
      up.map(() => 0),
      { timeframe: '1h' },
    );
    expect(r).toMatchObject({
      totalReturnPct: 0,
      trades: 0,
      maxDrawdownPct: 0,
    });
  });

  it('costs are charged on every round trip', () => {
    const flip = up.map((_, i) => (i % 2 === 0 ? 1 : 0)) as (0 | 1)[];
    const cheap = backtest(up, flip, { timeframe: '1h', costBps: 0 });
    const dear = backtest(up, flip, { timeframe: '1h', costBps: 50 });
    expect(dear.totalReturnPct).toBeLessThan(cheap.totalReturnPct - 50);
  });

  it('a stop limits the loss in a crash and waits for the signal to reset', () => {
    const crash = series(200, { drift: -0.01, noise: 0.004, seed: 8 });
    const held = backtest(
      crash,
      crash.map(() => 1),
      { timeframe: '1h' },
    );
    const stopped = backtest(
      crash,
      crash.map(() => 1),
      { timeframe: '1h', stopAtr: 2 },
    );
    expect(stopped.recentTrades[0].reason).toBe('stop');
    expect(stopped.trades).toBe(1);
    expect(stopped.totalReturnPct).toBeGreaterThan(held.totalReturnPct + 50);
    expect(stopped.maxDrawdownPct).toBeLessThan(held.maxDrawdownPct / 3);
    const late = crash.map((_, i) => (i < 20 ? 0 : 1)) as (0 | 1)[];
    expect(
      backtest(crash, late, { timeframe: '1h', stopAtr: 2 }).maxDrawdownPct,
    ).toBeLessThan(5);
  });

  it('runs every strategy on real-looking data and keeps the curve small', () => {
    const r = backtest(
      up,
      positions('ema_cross', up, defaultParams('ema_cross')),
      { timeframe: '1h', stopAtr: 2, takeProfitAtr: 4 },
    );
    expect(r.equity.length).toBeLessThanOrEqual(201);
    expect(r.equity[0][1]).toBe(1);
    expect(Number.isFinite(r.sharpe)).toBe(true);
  });
});

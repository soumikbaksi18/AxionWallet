import { describe, expect, it } from 'vitest';
import { range, series } from '../../test/candles.js';
import { regimeOf } from './regime.js';
import {
  clampParams,
  defaultParams,
  explainSignal,
  positions,
  STRATEGY_IDS,
} from './strategies.js';

describe('strategies', () => {
  const trend = series(400, { drift: 0.003, noise: 0.006, seed: 2 });
  const sideways = range(400);

  it.each(STRATEGY_IDS)(
    '%s returns one 0/1 per bar, without looking ahead, and explains itself',
    (id) => {
      const p = defaultParams(id);
      const pos = positions(id, trend, p);
      expect(pos).toHaveLength(trend.length);
      expect(pos.every((x) => x === 0 || x === 1)).toBe(true);
      const tampered = trend.map((b, i) =>
        i >= 300 ? { ...b, c: b.c * 0.5, l: b.l * 0.5 } : b,
      );
      expect(positions(id, tampered, p).slice(0, 300)).toEqual(
        pos.slice(0, 300),
      );
      expect(explainSignal(id, trend, p)).toMatch(/\d/);
    },
  );

  it('trend followers are long at the end of an uptrend', () => {
    for (const id of ['ema_cross', 'supertrend'] as const)
      expect(positions(id, trend, defaultParams(id)).at(-1)).toBe(1);
  });

  it('reversion strategies trade a range', () => {
    const pos = positions(
      'bollinger_reversion',
      sideways,
      defaultParams('bollinger_reversion'),
    );
    const flips = pos.filter((p, i) => i > 0 && p !== pos[i - 1]).length;
    expect(flips).toBeGreaterThan(4);
  });

  it('clamps parameters into range and keeps pairs ordered', () => {
    const { params, changes } = clampParams('ema_cross', {
      fast: 80,
      slow: 20,
      evil: 1,
    });
    expect(params.fast).toBe(50);
    expect(params.slow).toBeGreaterThanOrEqual(params.fast + 5);
    expect(changes.join(' ')).toMatch(/evil/);
    expect(
      clampParams('rsi_reversion', {
        period: 14.4,
        oversold: 50,
        overbought: 55,
      }).params,
    ).toEqual({
      period: 14,
      oversold: 40,
      overbought: 60,
    });
    expect(clampParams('macd', {}).changes).toHaveLength(3);
  });

  it('reads the regime', () => {
    expect(regimeOf(trend, '1h')).toMatchObject({
      trend: 'up',
      label: 'trending',
    });
    expect(
      regimeOf(series(400, { drift: 0, noise: 0.01, seed: 11 }), '1h').label,
    ).toBe('ranging');
  });
});

import { describe, expect, it } from 'vitest';
import { series } from '../../test/candles.js';
import { checkCandles } from './data-guard.js';

describe('checkCandles', () => {
  const bars = series(150, { noise: 0.005 });
  const fresh = bars[bars.length - 1].t + 3_600_000 + 60_000;

  it('accepts clean, recent bars', () => {
    expect(checkCandles(bars, '1h', fresh)).toEqual({ ok: true, issues: [] });
  });

  it('flags gaps, stale data, bad values and too few bars', () => {
    expect(
      checkCandles(
        [...bars.slice(0, 50), ...bars.slice(51)],
        '1h',
        fresh,
      ).issues.join(),
    ).toMatch(/gap/);
    expect(checkCandles(bars, '1h', fresh + 5 * 3_600_000).ok).toBe(false);
    const bad = bars.map((c, i) => (i === 80 ? { ...c, h: c.l / 2 } : c));
    expect(checkCandles(bad, '1h', fresh).issues.join()).toMatch(/bad values/);
    expect(checkCandles(bars.slice(0, 20), '1h', fresh).ok).toBe(false);
  });
});

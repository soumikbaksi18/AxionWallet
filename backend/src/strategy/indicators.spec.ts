import { describe, expect, it } from 'vitest';
import { series } from '../../test/candles.js';
import {
  adx,
  atr,
  bollinger,
  donchian,
  ema,
  macd,
  rsi,
  sma,
  supertrend,
} from './indicators.js';

describe('indicators', () => {
  it('sma and ema', () => {
    expect(sma([1, 2, 3, 4, 5], 3)).toEqual([NaN, NaN, 2, 3, 4]);
    const e = ema([1, 2, 3, 4, 5], 3);
    expect(e.slice(0, 2).every(Number.isNaN)).toBe(true);
    expect(e[2]).toBe(2);
    expect(e[3]).toBe(3);
    expect(e[4]).toBe(4);
  });

  it('rsi is 100 on a straight climb and 0 on a straight fall', () => {
    const up = Array.from({ length: 30 }, (_, i) => 100 + i);
    expect(rsi(up, 14).at(-1)).toBe(100);
    expect(rsi([...up].reverse(), 14).at(-1)).toBe(0);
  });

  it('atr equals a constant range', () => {
    const bars = Array.from({ length: 40 }, (_, i) => ({
      t: i,
      o: 100,
      h: 102,
      l: 98,
      c: 100,
      v: 1,
    }));
    expect(atr(bars, 14).at(-1)).toBeCloseTo(4, 10);
  });

  it('adx is high in a steady trend', () => {
    const trend = series(300, { drift: 0.004, noise: 0.004, seed: 3 });
    const { adx: a, plusDi, minusDi } = adx(trend, 14);
    expect(a.at(-1)!).toBeGreaterThan(30);
    expect(plusDi.at(-1)!).toBeGreaterThan(minusDi.at(-1)!);
  });

  it('bands, channels, macd and supertrend have sane shapes', () => {
    const bars = series(200, { drift: 0.001, seed: 5 });
    const closes = bars.map((b) => b.c);
    const b = bollinger(closes, 20, 2);
    expect(b.upper.at(-1)!).toBeGreaterThan(b.mid.at(-1)!);
    const d = donchian(bars, 20);
    expect(d.upper[19]).toBeNaN();
    expect(d.upper[20]).toBe(Math.max(...bars.slice(0, 20).map((x) => x.h)));
    expect(
      macd(closes).signal.filter((v) => !Number.isNaN(v)).length,
    ).toBeGreaterThan(150);
    expect(supertrend(bars).up.at(-1)).toBeTypeOf('boolean');
  });

  it('never looks ahead: changing future bars leaves past values alone', () => {
    const bars = series(200, { seed: 9 });
    const changed = bars.map((b, i) =>
      i >= 150 ? { ...b, c: b.c * 3, h: b.h * 3 } : b,
    );
    const before = adx(bars).adx.slice(0, 150);
    const after = adx(changed).adx.slice(0, 150);
    expect(after).toEqual(before);
    expect(supertrend(changed).line.slice(0, 150)).toEqual(
      supertrend(bars).line.slice(0, 150),
    );
  });
});

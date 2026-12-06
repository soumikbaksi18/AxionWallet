import { type Candle, type Timeframe, TIMEFRAME_MS } from './candles.js';

export type DataCheck = { ok: boolean; issues: string[] };

/**
 * Refuses data the strategy should not act on: too few bars, missing or out-of-order bars,
 * impossible values, a last bar that is too old, or a jump no market makes in one bar.
 */
export function checkCandles(
  candles: Candle[],
  timeframe: Timeframe,
  now: number,
  minBars = 100,
): DataCheck {
  const issues: string[] = [];
  const step = TIMEFRAME_MS[timeframe];
  if (candles.length < minBars)
    issues.push(`only ${candles.length} bars, need ${minBars}`);
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const values = [c.o, c.h, c.l, c.c];
    if (
      !values.every((v) => Number.isFinite(v) && v > 0) ||
      c.h < Math.max(c.o, c.c) ||
      c.l > Math.min(c.o, c.c)
    ) {
      issues.push(`bad values in bar ${new Date(c.t).toISOString()}`);
      break;
    }
    if (i > 0) {
      const gap = c.t - candles[i - 1].t;
      if (gap !== step) {
        issues.push(
          gap <= 0
            ? 'bars out of order'
            : `gap of ${Math.round(gap / step) - 1} bars before ${new Date(c.t).toISOString()}`,
        );
        break;
      }
      if (Math.abs(c.c / candles[i - 1].c - 1) > 0.25) {
        issues.push(`implausible move at ${new Date(c.t).toISOString()}`);
        break;
      }
    }
  }
  const last = candles.at(-1);
  if (last && now - (last.t + step) > 2 * step)
    issues.push(
      `last bar closed ${Math.round((now - last.t - step) / 60_000)} min ago`,
    );
  if (last && last.t + step > now) issues.push('last bar has not closed');
  return { ok: issues.length === 0, issues };
}

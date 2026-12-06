import type { Candle } from '../market/candles.js';

/**
 * Indicators over closed bars. Every series has the input's length; a value is NaN until
 * enough bars exist. Each value at index i uses bars 0..i only, never later ones.
 */

export function sma(values: number[], period: number): number[] {
  const out = Array.from<number>({ length: values.length }).fill(NaN);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/** Seeded with the SMA of the first `period` values. */
export function ema(values: number[], period: number): number[] {
  const out = Array.from<number>({ length: values.length }).fill(NaN);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder's smoothing (RMA), seeded with the mean of the first `period` defined values. */
function rma(values: number[], period: number, start: number): number[] {
  const out = Array.from<number>({ length: values.length }).fill(NaN);
  if (values.length < start + period) return out;
  let prev = 0;
  for (let i = start; i < start + period; i++) prev += values[i];
  prev /= period;
  out[start + period - 1] = prev;
  for (let i = start + period; i < values.length; i++) {
    prev = (prev * (period - 1) + values[i]) / period;
    out[i] = prev;
  }
  return out;
}

export function rsi(closes: number[], period = 14): number[] {
  const gains = Array.from<number>({ length: closes.length }).fill(0);
  const losses = Array.from<number>({ length: closes.length }).fill(0);
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gains[i] = Math.max(d, 0);
    losses[i] = Math.max(-d, 0);
  }
  const g = rma(gains, period, 1);
  const l = rma(losses, period, 1);
  return g.map((gi, i) => {
    if (Number.isNaN(gi)) return NaN;
    if (l[i] === 0) return gi === 0 ? 50 : 100;
    return 100 - 100 / (1 + gi / l[i]);
  });
}

export function trueRange(candles: Candle[]): number[] {
  return candles.map((c, i) =>
    i === 0
      ? c.h - c.l
      : Math.max(
          c.h - c.l,
          Math.abs(c.h - candles[i - 1].c),
          Math.abs(c.l - candles[i - 1].c),
        ),
  );
}

export function atr(candles: Candle[], period = 14): number[] {
  return rma(trueRange(candles), period, 0);
}

export function adx(
  candles: Candle[],
  period = 14,
): { adx: number[]; plusDi: number[]; minusDi: number[] } {
  const n = candles.length;
  const plusDm = Array.from<number>({ length: n }).fill(0);
  const minusDm = Array.from<number>({ length: n }).fill(0);
  for (let i = 1; i < n; i++) {
    const up = candles[i].h - candles[i - 1].h;
    const down = candles[i - 1].l - candles[i].l;
    plusDm[i] = up > down && up > 0 ? up : 0;
    minusDm[i] = down > up && down > 0 ? down : 0;
  }
  const tr = rma(trueRange(candles), period, 1);
  const pdm = rma(plusDm, period, 1);
  const mdm = rma(minusDm, period, 1);
  const plusDi = tr.map((t, i) => (t > 0 ? (100 * pdm[i]) / t : NaN));
  const minusDi = tr.map((t, i) => (t > 0 ? (100 * mdm[i]) / t : NaN));
  const dx = plusDi.map((p, i) => {
    const s = p + minusDi[i];
    return Number.isNaN(s)
      ? NaN
      : s === 0
        ? 0
        : (100 * Math.abs(p - minusDi[i])) / s;
  });
  const first = dx.findIndex((v) => !Number.isNaN(v));
  return {
    adx: first < 0 ? dx.map(() => NaN) : rma(dx, period, first),
    plusDi,
    minusDi,
  };
}

export function macd(
  closes: number[],
  fast = 12,
  slow = 26,
  signal = 9,
): { macd: number[]; signal: number[]; hist: number[] } {
  const f = ema(closes, fast);
  const s = ema(closes, slow);
  const line = f.map((v, i) => v - s[i]);
  const first = line.findIndex((v) => !Number.isNaN(v));
  const sig = Array.from<number>({ length: closes.length }).fill(NaN);
  if (first >= 0) {
    const tail = ema(line.slice(first), signal);
    tail.forEach((v, i) => (sig[first + i] = v));
  }
  return { macd: line, signal: sig, hist: line.map((v, i) => v - sig[i]) };
}

export function stdev(values: number[], period: number): number[] {
  const mean = sma(values, period);
  return values.map((_, i) => {
    if (i < period - 1) return NaN;
    let s = 0;
    for (let j = i - period + 1; j <= i; j++) s += (values[j] - mean[i]) ** 2;
    return Math.sqrt(s / period);
  });
}

export function bollinger(
  closes: number[],
  period = 20,
  k = 2,
): { mid: number[]; upper: number[]; lower: number[] } {
  const mid = sma(closes, period);
  const sd = stdev(closes, period);
  return {
    mid,
    upper: mid.map((m, i) => m + k * sd[i]),
    lower: mid.map((m, i) => m - k * sd[i]),
  };
}

/** Highest high and lowest low of the `period` bars before bar i (bar i itself excluded). */
export function donchian(
  candles: Candle[],
  period: number,
): { upper: number[]; lower: number[] } {
  const upper = Array.from<number>({ length: candles.length }).fill(NaN);
  const lower = Array.from<number>({ length: candles.length }).fill(NaN);
  for (let i = period; i < candles.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period; j < i; j++) {
      hi = Math.max(hi, candles[j].h);
      lo = Math.min(lo, candles[j].l);
    }
    upper[i] = hi;
    lower[i] = lo;
  }
  return { upper, lower };
}

/** Supertrend: an ATR band that flips sides when the close crosses it. `up[i]` means uptrend. */
export function supertrend(
  candles: Candle[],
  period = 10,
  multiplier = 3,
): { line: number[]; up: boolean[] } {
  const a = atr(candles, period);
  const line = Array.from<number>({ length: candles.length }).fill(NaN);
  const up = Array.from<boolean>({ length: candles.length }).fill(false);
  let finalUpper = NaN;
  let finalLower = NaN;
  let trendUp = true;
  for (let i = 0; i < candles.length; i++) {
    if (Number.isNaN(a[i])) continue;
    const mid = (candles[i].h + candles[i].l) / 2;
    const basicUpper = mid + multiplier * a[i];
    const basicLower = mid - multiplier * a[i];
    const prevClose = i > 0 ? candles[i - 1].c : candles[i].c;
    finalUpper =
      Number.isNaN(finalUpper) ||
      basicUpper < finalUpper ||
      prevClose > finalUpper
        ? basicUpper
        : finalUpper;
    finalLower =
      Number.isNaN(finalLower) ||
      basicLower > finalLower ||
      prevClose < finalLower
        ? basicLower
        : finalLower;
    if (trendUp && candles[i].c < finalLower) trendUp = false;
    else if (!trendUp && candles[i].c > finalUpper) trendUp = true;
    up[i] = trendUp;
    line[i] = trendUp ? finalLower : finalUpper;
  }
  return { line, up };
}

export function logReturns(closes: number[]): number[] {
  return closes.map((c, i) => (i === 0 ? 0 : Math.log(c / closes[i - 1])));
}

/** Annualized volatility of log returns over the last `window` bars. */
export function realizedVol(
  closes: number[],
  window: number,
  barsPerYear: number,
): number {
  const r = logReturns(closes).slice(-window);
  if (r.length < 2) return NaN;
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  const v = r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1);
  return Math.sqrt(v * barsPerYear);
}

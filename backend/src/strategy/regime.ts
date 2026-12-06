import {
  BARS_PER_YEAR,
  type Candle,
  type Timeframe,
  TIMEFRAME_MS,
} from '../market/candles.js';
import { adx, atr, ema, realizedVol } from './indicators.js';

/** What the planner sees about the market, computed from closed bars only. */
export type Regime = {
  timeframe: Timeframe;
  price: number;
  change24hPct: number;
  adx: number;
  plusDi: number;
  minusDi: number;
  atr: number;
  atrPct: number;
  volAnnualPct: number;
  /** Slope of EMA(50) over the last 10 bars, % per bar. */
  maSlopePct: number;
  trend: 'up' | 'down' | 'flat';
  label: 'trending' | 'ranging' | 'volatile';
};

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

export const MIN_REGIME_BARS = 60;

export function regimeOf(candles: Candle[], timeframe: Timeframe): Regime {
  if (candles.length < MIN_REGIME_BARS)
    throw new Error('Need at least 60 bars to read the regime');
  const closes = candles.map((c) => c.c);
  const last = candles.length - 1;
  const a = adx(candles, 14);
  const at = atr(candles, 14);
  const e50 = ema(closes, 50);
  const slope = ((e50[last] - e50[last - 10]) / e50[last - 10] / 10) * 100;
  const barsPerDay = Math.round(86_400_000 / TIMEFRAME_MS[timeframe]);
  const dayAgo = closes[Math.max(0, last - barsPerDay)];
  const vol =
    realizedVol(
      closes,
      Math.min(200, closes.length - 1),
      BARS_PER_YEAR[timeframe],
    ) * 100;
  const adxNow = a.adx[last];

  const trend = Math.abs(slope) < 0.02 ? 'flat' : slope > 0 ? 'up' : 'down';
  const label =
    vol > 110
      ? 'volatile'
      : adxNow >= 25 && trend !== 'flat'
        ? 'trending'
        : 'ranging';
  return {
    timeframe,
    price: closes[last],
    change24hPct: round(((closes[last] - dayAgo) / dayAgo) * 100),
    adx: round(adxNow),
    plusDi: round(a.plusDi[last]),
    minusDi: round(a.minusDi[last]),
    atr: round(at[last], 4),
    atrPct: round((at[last] / closes[last]) * 100, 3),
    volAnnualPct: round(vol),
    maSlopePct: round(slope, 4),
    trend,
    label,
  };
}

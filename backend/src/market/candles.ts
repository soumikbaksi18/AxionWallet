/** One OHLCV bar. `t` is the open time in epoch milliseconds. */
export type Candle = {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
};

export const TIMEFRAMES = ['15m', '1h', '4h'] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

export const TIMEFRAME_MS: Record<Timeframe, number> = {
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
};

/** Bars per year, for annualizing volatility and Sharpe. */
export const BARS_PER_YEAR: Record<Timeframe, number> = {
  '15m': 365 * 96,
  '1h': 365 * 24,
  '4h': 365 * 6,
};

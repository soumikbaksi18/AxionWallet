import type { Candle } from '../market/candles.js';
import {
  adx,
  bollinger,
  donchian,
  ema,
  macd,
  rsi,
  supertrend,
} from './indicators.js';

/**
 * Six spot strategies, long or flat (hold WETH or hold USDC). Each returns the position it
 * wants at the close of every bar; the trader acts on the next bar, so no bar uses data
 * from its own future.
 */
export const STRATEGY_IDS = [
  'ema_cross',
  'macd',
  'supertrend',
  'rsi_reversion',
  'bollinger_reversion',
  'donchian_breakout',
] as const;
export type StrategyId = (typeof STRATEGY_IDS)[number];

export type ParamSpec = {
  min: number;
  max: number;
  default: number;
  integer: boolean;
  about: string;
};
export type Params = Record<string, number>;

export const STRATEGIES: Record<
  StrategyId,
  {
    name: string;
    style: 'trend' | 'reversion' | 'breakout';
    about: string;
    params: Record<string, ParamSpec>;
  }
> = {
  ema_cross: {
    name: 'EMA cross',
    style: 'trend',
    about: 'Long while the fast EMA is above the slow EMA.',
    params: {
      fast: {
        min: 5,
        max: 50,
        default: 12,
        integer: true,
        about: 'fast EMA period',
      },
      slow: {
        min: 10,
        max: 200,
        default: 26,
        integer: true,
        about: 'slow EMA period, above fast',
      },
    },
  },
  macd: {
    name: 'MACD',
    style: 'trend',
    about: 'Long while the MACD line is above its signal line and above zero.',
    params: {
      fast: {
        min: 5,
        max: 30,
        default: 12,
        integer: true,
        about: 'fast EMA period',
      },
      slow: {
        min: 15,
        max: 60,
        default: 26,
        integer: true,
        about: 'slow EMA period, above fast',
      },
      signal: {
        min: 3,
        max: 20,
        default: 9,
        integer: true,
        about: 'signal EMA period',
      },
    },
  },
  supertrend: {
    name: 'Supertrend',
    style: 'trend',
    about: 'Long while the close is above the ATR band.',
    params: {
      period: {
        min: 7,
        max: 30,
        default: 10,
        integer: true,
        about: 'ATR period',
      },
      multiplier: {
        min: 1.5,
        max: 5,
        default: 3,
        integer: false,
        about: 'ATR multiple for the band',
      },
    },
  },
  rsi_reversion: {
    name: 'RSI reversion',
    style: 'reversion',
    about: 'Buy when RSI is oversold, sell when it is overbought.',
    params: {
      period: {
        min: 7,
        max: 28,
        default: 14,
        integer: true,
        about: 'RSI period',
      },
      oversold: {
        min: 15,
        max: 40,
        default: 30,
        integer: true,
        about: 'buy below this RSI',
      },
      overbought: {
        min: 55,
        max: 85,
        default: 65,
        integer: true,
        about: 'sell above this RSI',
      },
    },
  },
  bollinger_reversion: {
    name: 'Bollinger reversion',
    style: 'reversion',
    about: 'Buy a close below the lower band, sell back at the middle band.',
    params: {
      period: {
        min: 10,
        max: 60,
        default: 20,
        integer: true,
        about: 'band period',
      },
      k: {
        min: 1.5,
        max: 3.5,
        default: 2,
        integer: false,
        about: 'band width in standard deviations',
      },
    },
  },
  donchian_breakout: {
    name: 'Donchian breakout',
    style: 'breakout',
    about:
      'Buy a close above the prior high when ADX shows a trend; sell below the half-period low.',
    params: {
      period: {
        min: 10,
        max: 80,
        default: 20,
        integer: true,
        about: 'channel length',
      },
      adxMin: {
        min: 15,
        max: 40,
        default: 20,
        integer: true,
        about: 'minimum ADX to enter',
      },
    },
  },
};

export function defaultParams(id: StrategyId): Params {
  return Object.fromEntries(
    Object.entries(STRATEGIES[id].params).map(([k, s]) => [k, s.default]),
  );
}

/**
 * Brings any parameter set inside the strategy's ranges, fills missing ones with defaults,
 * drops unknown ones, and keeps ordered pairs ordered. Reports every change it made.
 */
export function clampParams(
  id: StrategyId,
  input: Record<string, unknown>,
): { params: Params; changes: string[] } {
  const spec = STRATEGIES[id].params;
  const params: Params = {};
  const changes: string[] = [];
  for (const [k, s] of Object.entries(spec)) {
    const raw = input[k];
    let v = typeof raw === 'number' && Number.isFinite(raw) ? raw : s.default;
    if (v !== raw)
      changes.push(`${k}: missing or not a number, used ${s.default}`);
    const clamped = Math.min(
      s.max,
      Math.max(s.min, s.integer ? Math.round(v) : v),
    );
    if (clamped !== v) changes.push(`${k}: ${v} → ${clamped}`);
    v = clamped;
    params[k] = v;
  }
  for (const k of Object.keys(input))
    if (!(k in spec)) changes.push(`${k}: not a parameter of ${id}, dropped`);
  const order = (lo: string, hi: string, gap: number) => {
    if (
      params[lo] !== undefined &&
      params[hi] !== undefined &&
      params[hi] < params[lo] + gap
    ) {
      const fixed = Math.min(spec[hi].max, params[lo] + gap);
      changes.push(`${hi}: must exceed ${lo}, ${params[hi]} → ${fixed}`);
      params[hi] = fixed;
      if (params[hi] < params[lo] + gap) params[lo] = params[hi] - gap;
    }
  };
  if (id === 'ema_cross' || id === 'macd') order('fast', 'slow', 5);
  if (id === 'rsi_reversion') order('oversold', 'overbought', 20);
  return { params, changes };
}

type Pos = 0 | 1;

/** Desired position at the close of each bar. */
export function positions(
  id: StrategyId,
  candles: Candle[],
  params: Params,
): Pos[] {
  const closes = candles.map((c) => c.c);
  const n = candles.length;
  const out = Array.from<Pos>({ length: n }).fill(0);
  switch (id) {
    case 'ema_cross': {
      const f = ema(closes, params.fast);
      const s = ema(closes, params.slow);
      for (let i = 0; i < n; i++) out[i] = f[i] > s[i] ? 1 : 0;
      return out;
    }
    case 'macd': {
      const m = macd(closes, params.fast, params.slow, params.signal);
      for (let i = 0; i < n; i++)
        out[i] = m.macd[i] > m.signal[i] && m.macd[i] > 0 ? 1 : 0;
      return out;
    }
    case 'supertrend': {
      const st = supertrend(candles, params.period, params.multiplier);
      for (let i = 0; i < n; i++)
        out[i] = !Number.isNaN(st.line[i]) && st.up[i] ? 1 : 0;
      return out;
    }
    case 'rsi_reversion': {
      const r = rsi(closes, params.period);
      let p: Pos = 0;
      for (let i = 0; i < n; i++) {
        if (p === 0 && r[i] < params.oversold) p = 1;
        else if (p === 1 && r[i] > params.overbought) p = 0;
        out[i] = p;
      }
      return out;
    }
    case 'bollinger_reversion': {
      const b = bollinger(closes, params.period, params.k);
      let p: Pos = 0;
      for (let i = 0; i < n; i++) {
        if (p === 0 && closes[i] < b.lower[i]) p = 1;
        else if (p === 1 && closes[i] >= b.mid[i]) p = 0;
        out[i] = p;
      }
      return out;
    }
    case 'donchian_breakout': {
      const entry = donchian(candles, params.period);
      const exit = donchian(
        candles,
        Math.max(2, Math.round(params.period / 2)),
      );
      const a = adx(candles, 14).adx;
      let p: Pos = 0;
      for (let i = 0; i < n; i++) {
        if (p === 0 && closes[i] > entry.upper[i] && a[i] >= params.adxMin)
          p = 1;
        else if (p === 1 && closes[i] < exit.lower[i]) p = 0;
        out[i] = p;
      }
      return out;
    }
  }
}

const f2 = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : 'n/a');

/** Plain-language reason for the signal at bar i: the trade's rationale, hashed on-chain. */
export function explainSignal(
  id: StrategyId,
  candles: Candle[],
  params: Params,
  i = candles.length - 1,
): string {
  const closes = candles.map((c) => c.c);
  const close = f2(closes[i]);
  switch (id) {
    case 'ema_cross': {
      const f = ema(closes, params.fast)[i];
      const s = ema(closes, params.slow)[i];
      return `EMA(${params.fast}) ${f2(f)} ${f > s ? 'above' : 'below'} EMA(${params.slow}) ${f2(s)}, close ${close}`;
    }
    case 'macd': {
      const m = macd(closes, params.fast, params.slow, params.signal);
      return `MACD ${f2(m.macd[i])} vs signal ${f2(m.signal[i])}, close ${close}`;
    }
    case 'supertrend': {
      const st = supertrend(candles, params.period, params.multiplier);
      return `Supertrend(${params.period}, ${params.multiplier}) ${st.up[i] ? 'up' : 'down'} at ${f2(st.line[i])}, close ${close}`;
    }
    case 'rsi_reversion':
      return `RSI(${params.period}) ${f2(rsi(closes, params.period)[i])} (buy < ${params.oversold}, sell > ${params.overbought}), close ${close}`;
    case 'bollinger_reversion': {
      const b = bollinger(closes, params.period, params.k);
      return `Close ${close} vs bands ${f2(b.lower[i])} / ${f2(b.mid[i])} / ${f2(b.upper[i])}`;
    }
    case 'donchian_breakout': {
      const d = donchian(candles, params.period);
      return `Close ${close} vs ${params.period}-bar channel ${f2(d.lower[i])}–${f2(d.upper[i])}, ADX ${f2(adx(candles, 14).adx[i])}`;
    }
  }
}

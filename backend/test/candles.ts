import type { Candle } from '../src/market/candles.js';

/** Deterministic pseudo-random numbers (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hourly bars following `drift` per bar plus noise. */
export function series(
  n: number,
  opts: {
    start?: number;
    drift?: number;
    noise?: number;
    seed?: number;
    t0?: number;
  } = {},
): Candle[] {
  const rand = rng(opts.seed ?? 1);
  const out: Candle[] = [];
  let price = opts.start ?? 2000;
  const t0 = opts.t0 ?? Date.UTC(2026, 0, 1);
  for (let i = 0; i < n; i++) {
    const o = price;
    const c =
      o * (1 + (opts.drift ?? 0) + (rand() - 0.5) * (opts.noise ?? 0.01));
    const h = Math.max(o, c) * (1 + rand() * (opts.noise ?? 0.01) * 0.5);
    const l = Math.min(o, c) * (1 - rand() * (opts.noise ?? 0.01) * 0.5);
    out.push({ t: t0 + i * 3_600_000, o, h, l, c, v: 100 + rand() * 50 });
    price = c;
  }
  return out;
}

/** A sine-wave range around `start`. */
export function range(
  n: number,
  amplitude = 0.05,
  period = 48,
  start = 2000,
): Candle[] {
  const t0 = Date.UTC(2026, 0, 1);
  return Array.from({ length: n }, (_, i) => {
    const o = start * (1 + amplitude * Math.sin((2 * Math.PI * i) / period));
    const c =
      start * (1 + amplitude * Math.sin((2 * Math.PI * (i + 1)) / period));
    return {
      t: t0 + i * 3_600_000,
      o,
      h: Math.max(o, c) * 1.001,
      l: Math.min(o, c) * 0.999,
      c,
      v: 100,
    };
  });
}

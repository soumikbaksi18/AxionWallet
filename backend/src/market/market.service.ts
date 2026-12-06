import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { type Candle, type Timeframe, TIMEFRAME_MS } from './candles.js';

type Kline = [
  number,
  string,
  string,
  string,
  string,
  string,
  number,
  ...unknown[],
];

/**
 * Closed candles and the last price for the traded pair, from Binance's public market-data
 * API (no key). Signals use candles; on-chain minAmountOut uses the oracle, not this.
 */
@Injectable()
export class MarketService {
  private readonly logger = new Logger(MarketService.name);
  private readonly cache = new Map<
    string,
    { until: number; candles: Candle[] }
  >();
  private lastPrice?: { at: number; price: number };

  constructor(private readonly config: ConfigService<Env, true>) {}

  get symbol(): string {
    return this.config.get('MARKET_SYMBOL', { infer: true });
  }

  /** The last `bars` closed candles. Cached until the next bar closes. */
  async candles(
    timeframe: Timeframe,
    bars: number,
    now = Date.now(),
  ): Promise<Candle[]> {
    const key = `${timeframe}:${bars}`;
    const hit = this.cache.get(key);
    if (hit && hit.until > now) return hit.candles;

    const step = TIMEFRAME_MS[timeframe];
    const out: Candle[] = [];
    let endTime = Math.floor(now / step) * step - 1; // end of the last closed bar
    while (out.length < bars) {
      const limit = Math.min(1000, bars - out.length);
      const rows = await this.get<Kline[]>(
        `/api/v3/klines?symbol=${this.symbol}&interval=${timeframe}&limit=${limit}&endTime=${endTime}`,
      );
      if (rows.length === 0) break;
      const page = rows
        .filter((r) => r[6] < now)
        .map((r) => ({
          t: r[0],
          o: +r[1],
          h: +r[2],
          l: +r[3],
          c: +r[4],
          v: +r[5],
        }));
      out.unshift(...page);
      endTime = rows[0][0] - 1;
      if (rows.length < limit) break;
    }
    const candles = out.slice(-bars);
    // Keep the bars until the next close, but only once the exchange has published the bar
    // that just closed; until then ask again in a few seconds.
    const lastClosedOpen = Math.floor(now / step) * step - step;
    const complete = candles.at(-1)?.t === lastClosedOpen;
    this.cache.set(key, {
      until: complete ? lastClosedOpen + 2 * step + 2_000 : now + 5_000,
      candles,
    });
    return candles;
  }

  /** Last traded price, cached for 3 seconds. */
  async price(now = Date.now()): Promise<number> {
    if (this.lastPrice && now - this.lastPrice.at < 3_000)
      return this.lastPrice.price;
    const { price } = await this.get<{ price: string }>(
      `/api/v3/ticker/price?symbol=${this.symbol}`,
    );
    const p = Number(price);
    if (!Number.isFinite(p) || p <= 0)
      throw new ServiceUnavailableException('Market price unavailable');
    this.lastPrice = { at: now, price: p };
    return p;
  }

  private async get<T>(path: string): Promise<T> {
    const url = `${this.config.get('MARKET_API_URL', { infer: true })}${path}`;
    let res: Response;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    } catch (error) {
      this.logger.warn(
        `Market data request failed: ${(error as Error).message}`,
      );
      throw new ServiceUnavailableException('Market data unavailable');
    }
    if (!res.ok) {
      this.logger.warn(`Market data answered ${res.status} for ${path}`);
      throw new ServiceUnavailableException('Market data unavailable');
    }
    return (await res.json()) as T;
  }
}
